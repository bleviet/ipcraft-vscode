//! Reads VCD, GHW and FST files for the waveform viewer (`WaveformReader.ts`).
//!
//! The host calls `open` once and `load` for signals. Everything else crosses in `host`.

use std::cell::RefCell;
use std::io::{BufReader, Read, Seek};

use hierarchy::{Overview, Signal};
use host::HostFile;

mod bits;
mod changes;
mod fst;
mod ghw;
mod hierarchy;
mod host;
mod json;
mod names;
mod parts;
mod store;
mod vcd;

/// Times are JavaScript numbers on the host side.
const MAX_EXACT_TIME: u64 = 1 << 53;

enum Format {
    Vcd,
    Ghw,
    Fst,
}

/// One variant per format. A reader module has a type with
/// `open(HostFile) -> Result<(Overview, Self), String>` and
/// `load(&mut self, &[(u32, &Signal)]) -> Result<(), String>`, which hands over the changes of
/// each signal with its id.
enum Reader {
    Vcd(vcd::VcdReader),
    Ghw(ghw::GhwReader),
    Fst(fst::FstReader),
}

struct Waveform {
    reader: Reader,
    /// By signal id.
    signals: Vec<Signal>,
}

thread_local! {
    static WAVEFORM: RefCell<Option<Waveform>> = const { RefCell::new(None) };
}

/// Reads the file; ends with one call of `host::opened` or `host::failed`.
// In `cargo test` the name would replace `open` of the C library.
#[cfg_attr(target_arch = "wasm32", no_mangle)]
pub extern "C" fn open(file_size: f64) {
    std::panic::set_hook(Box::new(|info| {
        let message = info.payload_as_str().unwrap_or("unknown error");
        let location = info.location().map(|at| format!(" ({}:{})", at.file(), at.line()));
        host::failed(&format!("{message}{}", location.unwrap_or_default()));
    }));
    match open_file(HostFile::new(file_size as u64)) {
        Ok((overview, reader)) => {
            let (json, signals) = overview.describe();
            WAVEFORM.set(Some(Waveform { reader, signals }));
            host::opened(&json);
        }
        Err(message) => host::failed(&message),
    }
}

/// Calls `host::signal` once for each distinct signal of the request, or `host::failed`.
#[cfg_attr(target_arch = "wasm32", no_mangle)]
pub extern "C" fn load(count: u32) {
    let mut ids: Vec<u32> = (0..count).map(host::requested_id).collect();
    ids.sort_unstable();
    ids.dedup();
    let result = WAVEFORM.with_borrow_mut(|slot| {
        let Waveform { reader, signals } = slot.as_mut().expect("no waveform is open");
        let requested = ids
            .into_iter()
            .map(|id| match signals.get(id as usize) {
                Some(signal) => Ok((id, signal)),
                None => Err(format!("The file has no signal {id}.")),
            })
            .collect::<Result<Vec<_>, _>>()?;
        match reader {
            Reader::Vcd(reader) => reader.load(&requested),
            Reader::Ghw(reader) => reader.load(&requested),
            Reader::Fst(reader) => reader.load(&requested),
        }
    });
    if let Err(message) = result {
        host::failed(&message);
    }
}

fn open_file(mut file: HostFile) -> Result<(Overview, Reader), String> {
    let (overview, reader) = match detect_format(&mut file)? {
        Format::Vcd => {
            let (overview, reader) = vcd::VcdReader::open(file)?;
            (overview, Reader::Vcd(reader))
        }
        Format::Ghw => {
            let (overview, reader) = ghw::GhwReader::open(file)?;
            (overview, Reader::Ghw(reader))
        }
        Format::Fst => {
            let (overview, reader) = fst::FstReader::open(file)?;
            (overview, Reader::Fst(reader))
        }
    };
    if overview.end_time > MAX_EXACT_TIME {
        let message = "The file has times above 2^53 time steps, which cannot be shown exactly.";
        return Err(message.into());
    }
    Ok((overview, reader))
}

/// Leaves the file at its start.
fn detect_format(file: &mut HostFile) -> Result<Format, String> {
    let mut start = Vec::new();
    let mut input = BufReader::new(&mut *file);
    input.by_ref().take(9).read_to_end(&mut start).map_err(|error| error.to_string())?;
    let format = match start[..] {
        [b'G', b'H', b'D', b'L', b'w', b'a', b'v', b'e', b'\n'] => Some(Format::Ghw),
        // The header block, whose length is always 329, or a block with the whole file packed.
        [0, 0, 0, 0, 0, 0, 0, 1, 73] | [254, ..] => Some(Format::Fst),
        _ => {
            // A VCD file starts with a command, perhaps after empty lines.
            let mut text = start.into_iter().map(Ok).chain(input.bytes());
            let first = text.find(|byte| !matches!(byte, Ok(b' ' | b'\t'..=b'\r')));
            matches!(first, Some(Ok(b'$'))).then_some(Format::Vcd)
        }
    };
    file.rewind().map_err(|error| error.to_string())?;
    format.ok_or_else(|| "This is an unknown file format, not VCD, GHW or FST.".into())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn detects_formats() {
        let detect = |content: &[u8]| {
            let mut file = host::with_file(content);
            let format = detect_format(&mut file);
            assert_eq!(file.stream_position().unwrap(), 0);
            format
        };
        assert!(matches!(detect(b"GHDLwave\n\x10\0"), Ok(Format::Ghw)));
        assert!(matches!(detect(&[0, 0, 0, 0, 0, 0, 0, 1, 73, 5]), Ok(Format::Fst)));
        assert!(matches!(detect(&[254, 0]), Ok(Format::Fst)));
        assert!(matches!(detect(b"$date"), Ok(Format::Vcd)));
        assert!(matches!(detect(&[&[b'\n'; 9000], &b" $"[..]].concat()), Ok(Format::Vcd)));
        assert!(detect(b"").is_err());
        assert!(detect(b"\n\n").is_err());
        assert!(detect(b"entity tb is").is_err());
    }
}
