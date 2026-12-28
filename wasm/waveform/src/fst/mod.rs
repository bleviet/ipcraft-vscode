//! Reads FST files (Fast Signal Trace), the format of GTKWave, also written by GHDL, Icarus
//! Verilog and Verilator.
//!
//! The file is a list of blocks: a byte with the kind, the length in 8 bytes, which counts itself,
//! and the data. Numbers with a fixed size are big-endian. The others are varints: seven bits per
//! byte, the lowest first, and the highest bit says that more follow.
//!
//! | Kind | Data |
//! |---|---|
//! | 0 | Header, always the first one: see `Header` in `file.rs` |
//! | 1, 5, 8 | Changes of all signals for a stretch of time: see `changes.rs`, `values.rs` |
//! | 3 | Widths of the signals: size, count, and a varint for each signal, packed with zlib |
//! | 4, 6, 7 | Names: size, and entries packed with gzip, LZ4, or LZ4 twice: see `hierarchy.rs` |
//! | 2 | Times of `$dumpoff` and `$dumpon`. Not used: the changes to and from `x` are written too |
//! | 254 | The whole file, packed with gzip: its size, then the packed file |
//! | 255 | A block that the writer has not finished |
//!
//! While the simulation runs, its simulator writes only the header, without most of its counts, and
//! the blocks with changes. All others come at the end, with the names as the last one. So a file
//! without names is not finished, or it is cut.
//!
//! The names and the list of blocks are read when the file opens, and changes when signals are
//! loaded, only those of the signals asked for. The time zero of the header is ignored.

mod bytes;
mod changes;
mod file;
mod hierarchy;
mod unpack;
mod values;

use crate::changes::{Changes, Value};
use crate::hierarchy::{Overview, Part, Parts, Shape, Signal, Timescale};
use crate::host::HostFile;
use crate::parts;
use crate::store::Store;
use changes::{ChangeBlock, Chains};
use file::{Blocks, Source};
use hierarchy::{read_encodings, read_hierarchy, Encoding};
use values::Decoder;

fn unfinished() -> String {
    "The simulation has not finished writing this file: the names of the signals are missing. \
     The simulator adds them when it ends."
        .into()
}

fn cut_off() -> String {
    "The file is incomplete: its end is missing.".into()
}

fn damaged(what: &str) -> String {
    format!("The file is damaged: {what}.")
}

pub struct FstReader {
    source: Source,
    /// Of the stored signals, by their numbers in `Parts`.
    encodings: Vec<Encoding>,
    is_big_endian: bool,
    /// In the order of time.
    blocks: Vec<ChangeBlock>,
    /// Of the blocks. Read by the first `load`, and every other one needs them too.
    times: Vec<Vec<u64>>,
}

/// A stored signal to load.
struct Request {
    signal: usize,
    shape: Shape,
    output: Output,
}

/// What `load` needs from the file, for each request in the same order.
struct Loaded {
    first_values: Vec<Vec<u8>>,
    /// For each block.
    chains: Vec<Chains>,
}

enum Output {
    /// It is the signal with this id.
    Signal(u32),
    /// It is a part of a vector and goes to the store under this number.
    Part(u32),
}

impl FstReader {
    pub fn open(file: HostFile) -> Result<(Overview, Self), String> {
        let mut source = Source::open(file)?;
        let found = Blocks::find(&mut source)?;
        let encodings = read_encodings(&mut source, &found)?;
        let hierarchy = read_hierarchy(&mut source, &found, &encodings)?;
        let mut blocks: Vec<ChangeBlock> = Vec::new();
        let mut last_time = 0;
        for &(kind, place) in &found.changes {
            let block = ChangeBlock::read(&mut source, kind, place)?;
            if block.start_time < last_time || block.end_time < block.start_time {
                return Err(damaged("its times go back"));
            }
            // Loading takes memory for this count.
            if block.signal_count > encodings.len() {
                return Err(damaged("a block has too many signals"));
            }
            last_time = block.end_time;
            blocks.push(block);
        }
        let overview = Overview {
            hierarchy,
            timescale: timescale(found.header.exponent)?,
            is_timescale_assumed: false,
            // Time may go on after the last change.
            end_time: found.header.end_time.max(last_time),
        };
        let is_big_endian = found.header.is_big_endian;
        Ok((overview, Self { source, encodings, is_big_endian, blocks, times: Vec::new() }))
    }

    /// Reads the chains of all signals first, block by block, and then unpacks one signal after
    /// the other, because unpacked they may take much memory.
    pub fn load(&mut self, signals: &[(u32, &Signal)]) -> Result<(), String> {
        for block in &self.blocks[self.times.len()..] {
            self.times.push(block.read_times(&mut self.source)?);
        }
        let mut store = Store::new();
        let mut requests = Vec::new();
        let mut vectors = Vec::new();
        for &(id, signal) in signals {
            match &signal.parts {
                &Parts::One(number) => requests.push(Request {
                    signal: number as usize,
                    shape: signal.shape,
                    output: Output::Signal(id),
                }),
                Parts::List(list) => {
                    let parts = list.iter().map(|&Part { signal, width }| {
                        let shape = Shape::Bits(width);
                        let part = Part { signal: store.add_signal(shape), width };
                        let output = Output::Part(part.signal);
                        requests.push(Request { signal: signal as usize, shape, output });
                        part
                    });
                    let parts = Parts::List(parts.collect());
                    vectors.push((id, Signal { shape: signal.shape, parts }));
                }
                Parts::Run { .. } => unreachable!("FST has no signals for the bits of a vector"),
            }
        }
        requests.sort_unstable_by_key(|request| request.signal);
        let loaded = self.read(&requests)?;

        let start_time = self.blocks.first().map_or(0, |block| block.start_time);
        let mut start_index = 0;
        // As indices of the store, like `self.times`.
        let mut time_indices = Vec::new();
        if !vectors.is_empty() {
            start_index = store.add_time(start_time)?;
            for times in &self.times {
                let indices = times.iter().map(|&time| store.add_time(time));
                time_indices.push(indices.collect::<Result<Vec<_>, _>>()?);
            }
        }
        for (position, request) in requests.iter().enumerate() {
            match request.output {
                Output::Signal(id) => {
                    let mut changes = Changes::new(request.shape, 0);
                    let add = |time, value: Value| changes.push(time, value);
                    self.decode(request, position, &loaded, start_time, &self.times, add)?;
                    changes.send(id)?;
                }
                Output::Part(number) => {
                    let add = |index, value: Value| store.append(number, index, value);
                    self.decode(request, position, &loaded, start_index, &time_indices, add)?;
                }
            }
        }
        for (id, vector) in &vectors {
            parts::send(&store, *id, vector)?;
        }
        Ok(())
    }

    /// `requests` are in the order of their signals.
    fn read(&mut self, requests: &[Request]) -> Result<Loaded, String> {
        let signals: Vec<usize> = requests.iter().map(|request| request.signal).collect();
        let source = &mut self.source;
        let first_values = match self.blocks.first() {
            Some(block) => block.read_first_values(source, &self.encodings, &signals)?,
            None => vec![Vec::new(); signals.len()],
        };
        let chains = self.blocks.iter().map(|block| block.read_chains(source, &signals));
        Ok(Loaded { first_values, chains: chains.collect::<Result<_, _>>()? })
    }

    /// Calls `add` with the changes of a request. `T` is a time in some form: `start` of the first
    /// block, and `times` for each block.
    fn decode<T: Copy>(
        &self,
        request: &Request,
        position: usize,
        loaded: &Loaded,
        start: T,
        times: &[Vec<T>],
        mut add: impl FnMut(T, Value) -> Result<(), String>,
    ) -> Result<(), String> {
        let encoding = self.encodings[request.signal];
        let mut decoder = Decoder::new(encoding, request.shape, self.is_big_endian);
        // If the changes start at the same time, those without one have no value at all.
        let first_time = self.times.first().and_then(|times| times.first());
        let is_before = first_time.is_some_and(|&time| time > self.blocks[0].start_time);
        if let Some(value) = decoder.first_value(&loaded.first_values[position], is_before)? {
            add(start, value)?;
        }
        for ((block, chains), times) in self.blocks.iter().zip(&loaded.chains).zip(times) {
            if let Some(chain) = chains.get(position) {
                let chain = block.unpack(chain)?;
                decoder.changes(&chain, |index, value| {
                    add(*times.get(index).ok_or_else(|| damaged("a change has no time"))?, value)
                })?;
            }
        }
        Ok(())
    }
}

/// With a factor of 1, 10 or 100 and a unit such as ns.
fn timescale(exponent: i8) -> Result<Timescale, String> {
    let unit = match exponent {
        -21..=0 => exponent.div_euclid(3) * 3,
        1..=9 => 0,
        _ => return Err(damaged("its time unit is wrong")),
    };
    Ok(Timescale { factor: 10u32.pow((exponent - unit) as u32), exponent: unit.into() })
}
