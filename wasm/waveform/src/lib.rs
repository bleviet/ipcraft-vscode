//! Reads VCD, GHW and FST files for the waveform viewer (`WaveformReader.ts`).
//!
//! The host calls `open` once and `load` for signals. Everything else crosses through the
//! imports below: the file is read in chunks, and results are handed over as pointers that are
//! valid only during the call, so nothing stays in memory for the host.

use std::cell::RefCell;
use std::collections::HashMap;
use std::io::{BufReader, Read, Result as IoResult, Seek, SeekFrom};

use serde_json::{json, Value};
use wellen::{
    viewers, Hierarchy, LoadOptions, ScopeRef, Signal, SignalEncoding, SignalRef, SignalSource,
    SignalValueRef, States, Time, TimeTable, Timescale, VarIndex, VarRef,
};

const READ_CHUNK_BYTES: usize = 1 << 20;
/// Times are JavaScript numbers on the host side.
const MAX_EXACT_TIME: Time = 1 << 53;

/// Value kinds of `host::signal`; `SIGNAL_KINDS` in `WaveformReader.ts` lists them in this order.
#[repr(u32)]
enum Kind {
    /// Big-endian bytes.
    Binary,
    /// One ASCII character per bit, MSB first.
    Logic,
    /// Little-endian 64-bit floats.
    Real,
    /// A JSON array.
    String,
    /// No values.
    Event,
}

mod host {
    #[link(wasm_import_module = "host")]
    extern "C" {
        /// Reads up to `length` bytes of the file at `offset`; returns the bytes read, 0 at the end.
        pub fn read(offset: f64, buffer: *mut u8, length: usize) -> usize;
        /// The current call failed with this UTF-8 message.
        pub fn failed(message: *const u8, length: usize);
        /// The opened file as JSON: `timescale`, `endTime` and `hierarchy` of the contract.
        pub fn opened(json: *const u8, length: usize);
        /// Signal id number `index` of the current `load` call.
        pub fn requested_id(index: u32) -> u32;
        pub fn signal(
            id: u32,
            kind: u32,
            width: u32,
            times: *const f64,
            change_count: usize,
            values: *const u8,
            value_bytes: usize,
        );
    }
}

fn report_failure(message: &str) {
    unsafe { host::failed(message.as_ptr(), message.len()) }
}

struct HostFile {
    position: u64,
    size: u64,
}

impl Read for HostFile {
    fn read(&mut self, buffer: &mut [u8]) -> IoResult<usize> {
        let count =
            unsafe { host::read(self.position as f64, buffer.as_mut_ptr(), buffer.len()) };
        self.position += count as u64;
        Ok(count)
    }
}

impl Seek for HostFile {
    fn seek(&mut self, target: SeekFrom) -> IoResult<u64> {
        let position = match target {
            SeekFrom::Start(offset) => Some(offset),
            SeekFrom::Current(offset) => self.position.checked_add_signed(offset),
            SeekFrom::End(offset) => self.size.checked_add_signed(offset),
        };
        self.position = position.ok_or(std::io::ErrorKind::InvalidInput)?;
        Ok(self.position)
    }
}

struct Waveform {
    hierarchy: Hierarchy,
    source: SignalSource,
    times: TimeTable,
}

thread_local! {
    static WAVEFORM: RefCell<Option<Waveform>> = const { RefCell::new(None) };
}

/// Reads the file; ends with one call of `host::opened` or `host::failed`.
#[no_mangle]
pub extern "C" fn open(file_size: f64) {
    std::panic::set_hook(Box::new(|info| {
        let message = info.payload_as_str().unwrap_or("unknown error");
        let location = info.location().map(|at| format!(" ({}:{})", at.file(), at.line()));
        report_failure(&format!("{message}{}", location.unwrap_or_default()));
    }));
    match read_waveform(file_size as u64) {
        Ok(waveform) => {
            let json = describe(&waveform).to_string();
            WAVEFORM.with(|slot| *slot.borrow_mut() = Some(waveform));
            unsafe { host::opened(json.as_ptr(), json.len()) }
        }
        Err(message) => report_failure(&message),
    }
}

/// Calls `host::signal` once for each distinct signal of the request, or `host::failed`.
#[no_mangle]
pub extern "C" fn load(count: u32) {
    WAVEFORM.with(|slot| {
        let mut slot = slot.borrow_mut();
        let waveform = slot.as_mut().expect("no waveform is open");
        let mut ids = Vec::with_capacity(count as usize);
        for index in 0..count {
            let id = unsafe { host::requested_id(index) };
            match SignalRef::from_index(id as usize)
                .filter(|&signal| waveform.hierarchy.get_signal_tpe(signal).is_some())
            {
                Some(signal) => ids.push(signal),
                None => return report_failure(&format!("The file has no signal {id}.")),
            }
        }
        // Not kept: each signal is freed after the host copied it.
        for signal in waveform.source.load_signals(&ids, &waveform.hierarchy, false) {
            let encoding = waveform.hierarchy.get_signal_tpe(signal.signal_ref()).unwrap();
            send_signal(&signal, encoding, &waveform.times);
        }
    });
}

fn read_waveform(file_size: u64) -> Result<Waveform, String> {
    let file = HostFile { position: 0, size: file_size };
    let input = BufReader::with_capacity(READ_CHUNK_BYTES, file);
    let options = LoadOptions { multi_thread: false, ..LoadOptions::default() };
    let header = viewers::read_header(input, &options).map_err(|error| error.to_string())?;
    let body = viewers::read_body(header.body, &header.hierarchy, None)
        .map_err(|error| error.to_string())?;
    if body.time_table.last().is_some_and(|&end| end > MAX_EXACT_TIME) {
        return Err("The file has times above 2^53 time steps, which cannot be shown exactly.".into());
    }
    Ok(Waveform { hierarchy: header.hierarchy, source: body.source, times: body.time_table })
}

fn describe(waveform: &Waveform) -> Value {
    json!({
        "timescale": describe_timescale(waveform.hierarchy.timescale()),
        "endTime": waveform.times.last().copied().unwrap_or(0),
        "hierarchy": describe_hierarchy(&waveform.hierarchy),
    })
}

fn describe_timescale(timescale: Option<Timescale>) -> Value {
    match timescale.and_then(|scale| Some((scale.factor, scale.unit.to_exponent()?))) {
        Some((factor, exponent)) => json!({ "factor": factor, "exponent": exponent }),
        None => json!({ "factor": 1, "exponent": -9 }),
    }
}

type EnumType<'a> = (&'a str, Vec<(&'a str, &'a str)>);

#[derive(Default)]
struct HierarchyLists<'a> {
    scopes: Vec<Value>,
    vars: Vec<Value>,
    enums: Vec<Value>,
    enum_ids: HashMap<EnumType<'a>, usize>,
}

fn describe_hierarchy(hierarchy: &Hierarchy) -> Value {
    let mut lists = HierarchyLists::default();
    for var in hierarchy.vars() {
        lists.add_var(hierarchy, var, -1);
    }
    // Depth first in file order: a parent precedes its children.
    let mut open: Vec<(ScopeRef, i64)> = hierarchy.scopes().map(|scope| (scope, -1)).collect();
    open.reverse();
    while let Some((scope, parent)) = open.pop() {
        let scope = &hierarchy[scope];
        let index = lists.scopes.len() as i64;
        lists.scopes.push(json!({ "name": scope.name(hierarchy), "parent": parent }));
        for var in scope.vars(hierarchy) {
            lists.add_var(hierarchy, var, index);
        }
        let first_child = open.len();
        open.extend(scope.scopes(hierarchy).map(|child| (child, index)));
        open[first_child..].reverse();
    }
    json!({ "scopes": lists.scopes, "vars": lists.vars, "enums": lists.enums })
}

impl<'a> HierarchyLists<'a> {
    fn add_var(&mut self, hierarchy: &'a Hierarchy, var: VarRef, scope: i64) {
        let var = &hierarchy[var];
        let mut entry = json!({
            "name": var.name(hierarchy),
            "scope": scope,
            "signalId": var.signal_ref().index(),
            "width": var.length(hierarchy).unwrap_or(0),
        });
        if let Some(range) = var.index() {
            entry["range"] = range_text(range).into();
        }
        if let Some(enum_type) = var.enum_type(hierarchy) {
            entry["enumId"] = self.enum_id(enum_type).into();
        }
        self.vars.push(entry);
    }

    fn enum_id(&mut self, enum_type: EnumType<'a>) -> usize {
        if let Some(&id) = self.enum_ids.get(&enum_type) {
            return id;
        }
        let id = self.enums.len();
        let labels: serde_json::Map<_, _> =
            enum_type.1.iter().map(|&(bits, literal)| (bits.into(), literal.into())).collect();
        self.enums.push(json!({ "name": enum_type.0, "labels": labels }));
        self.enum_ids.insert(enum_type, id);
        id
    }
}

fn range_text(range: VarIndex) -> String {
    if range.msb() == range.lsb() {
        format!("[{}]", range.msb())
    } else {
        format!("[{}:{}]", range.msb(), range.lsb())
    }
}

type Change<'a> = (Time, SignalValueRef<'a>);

/// The changes the contract asks for: the last value of each time, unless it equals the one
/// before it. Events have no value and count once per time.
fn settled_changes<'a>(signal: &'a Signal, times: &[Time]) -> Vec<Change<'a>> {
    let mut changes: Vec<Change> = Vec::with_capacity(signal.time_indices().len());
    for (index, value) in signal.iter_changes() {
        let time = times[index as usize];
        if changes.last().is_some_and(|last| last.0 == time) {
            changes.pop();
        }
        if value.is_event() || changes.last().is_none_or(|last| last.1 != value) {
            changes.push((time, value));
        }
    }
    changes
}

fn send_signal(signal: &Signal, encoding: SignalEncoding, times: &[Time]) {
    let changes = settled_changes(signal, times);
    let change_times: Vec<f64> = changes.iter().map(|&(time, _)| time as f64).collect();
    let (kind, width, values) = match encoding {
        SignalEncoding::BitVector(0) => (Kind::Event, 0, Vec::new()),
        SignalEncoding::BitVector(width) => {
            let (kind, values) = bit_values(&changes, width as usize);
            (kind, width, values)
        }
        SignalEncoding::Real => (Kind::Real, 0, real_values(&changes)),
        SignalEncoding::String => (Kind::String, 0, string_values(&changes)),
    };
    unsafe {
        host::signal(
            signal.signal_ref().index() as u32,
            kind as u32,
            width,
            change_times.as_ptr(),
            change_times.len(),
            values.as_ptr(),
            values.len(),
        )
    }
}

fn bit_values(changes: &[Change], width: usize) -> (Kind, Vec<u8>) {
    let two_state = changes.iter().all(|(_, value)| value.states() == Some(States::Two));
    let value_bytes = if two_state { States::Two.bytes_required(width as u32) } else { width };
    let mut values = Vec::with_capacity(changes.len() * value_bytes);
    for (_, value) in changes {
        let SignalValueRef::BitVec(bits) = value else {
            panic!("a vector signal has a value of another type");
        };
        if two_state {
            bits.append_to_vec(&mut values);
        } else {
            values.extend(bits.iter_msb_to_lsb().map(|bit| bit.as_ascii() as u8));
        }
    }
    (if two_state { Kind::Binary } else { Kind::Logic }, values)
}

fn real_values(changes: &[Change]) -> Vec<u8> {
    let mut values = Vec::with_capacity(changes.len() * 8);
    for (_, value) in changes {
        let SignalValueRef::Real(real) = value else {
            panic!("a real signal has a value of another type");
        };
        values.extend(real.to_le_bytes());
    }
    values
}

fn string_values(changes: &[Change]) -> Vec<u8> {
    let strings: Vec<String> = changes.iter().map(|(_, value)| value.to_string()).collect();
    serde_json::to_vec(&strings).expect("strings always serialize")
}
