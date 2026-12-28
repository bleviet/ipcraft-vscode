//! The host (`WaveformReader.ts`): the file, decompression, and where the results go. Pointers
//! that cross are valid only during the call, so nothing stays in memory for the host.

use std::io::{Read, Result as IoResult, Seek, SeekFrom};

#[cfg(test)]
pub use stand_in::{take_results, with_file, SentSignal};

/// Kinds of `WaveSignalData`; `SIGNAL_KINDS` in `WaveformReader.ts` lists them in this order.
#[derive(Clone, Copy, Debug, PartialEq)]
#[repr(u32)]
pub enum Kind {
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

/// `COMPRESSIONS` in `WaveformReader.ts` lists them in this order.
#[derive(Clone, Copy)]
#[repr(u32)]
pub enum Compression {
    Zlib,
    Gzip,
}

#[cfg(not(test))]
mod imports {
    #[link(wasm_import_module = "host")]
    extern "C" {
        /// Reads up to `length` bytes of the file at `offset`; returns the bytes read, 0 at the
        /// end.
        pub fn read(offset: f64, buffer: *mut u8, length: usize) -> usize;
        /// Returns the bytes written, or a negative number for damaged data and for data that is
        /// longer than `output_length`.
        pub fn decompress(
            compression: u32,
            input: *const u8,
            input_length: usize,
            output: *mut u8,
            output_length: usize,
        ) -> f64;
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
#[cfg(test)]
use stand_in as imports;

/// The current call failed; `message` is for the user.
pub fn failed(message: &str) {
    unsafe { imports::failed(message.as_ptr(), message.len()) }
}

/// Hands over the JSON of `hierarchy::Overview`.
pub fn opened(json: &[u8]) {
    unsafe { imports::opened(json.as_ptr(), json.len()) }
}

/// Signal id number `index` of the current `load` call.
pub fn requested_id(index: u32) -> u32 {
    unsafe { imports::requested_id(index) }
}

/// Hands over the changes of a signal. Readers use `changes::Changes`, which settles them.
pub fn signal(id: u32, kind: Kind, width: u32, times: &[f64], values: &[u8]) {
    unsafe {
        imports::signal(
            id,
            kind as u32,
            width,
            times.as_ptr(),
            times.len(),
            values.as_ptr(),
            values.len(),
        )
    }
}

/// The compressed data of a file. `length` is the size that the file gives for the result; other
/// sizes are an error.
pub fn decompress(
    compression: Compression,
    input: &[u8],
    length: usize,
) -> Result<Vec<u8>, String> {
    // Deflate packs at most 1032 bytes into one, so a greater length is not worth the memory.
    if length / 1032 > input.len() {
        return Err("The file is damaged: compressed data has a wrong length.".into());
    }
    if length == 0 {
        return Ok(Vec::new());
    }
    let mut output = zeroed(length)?;
    let written = unsafe {
        imports::decompress(
            compression as u32,
            input.as_ptr(),
            input.len(),
            output.as_mut_ptr(),
            length,
        )
    };
    if written != length as f64 {
        return Err("The file is damaged: compressed data cannot be read.".into());
    }
    Ok(output)
}

pub fn out_of_memory() -> String {
    "The file is too large: the waveform reader has no more memory.".into()
}

/// A buffer for `length` bytes, or a message for the user when the memory is not there.
pub fn zeroed(length: usize) -> Result<Vec<u8>, String> {
    let mut buffer = Vec::new();
    buffer.try_reserve_exact(length).map_err(|_| out_of_memory())?;
    buffer.resize(length, 0);
    Ok(buffer)
}

/// The opened file. Each `read` is a call of the host: wrap it in a `BufReader` for small reads.
pub struct HostFile {
    position: u64,
    size: u64,
}

impl HostFile {
    pub fn new(size: u64) -> Self {
        Self { position: 0, size }
    }

    pub fn size(&self) -> u64 {
        self.size
    }

    /// `length` bytes from `offset`, both as found in the file. Leaves the position behind them.
    pub fn read_block(&mut self, offset: u64, length: u64) -> Result<Vec<u8>, String> {
        let cut = || format!("The file ends inside the data at byte {offset}.");
        if offset.checked_add(length).is_none_or(|end| end > self.size) {
            return Err(cut());
        }
        let mut block = zeroed(usize::try_from(length).map_err(|_| out_of_memory())?)?;
        self.position = offset;
        self.read_exact(&mut block).map_err(|_| cut())?;
        Ok(block)
    }
}

impl Read for HostFile {
    fn read(&mut self, buffer: &mut [u8]) -> IoResult<usize> {
        let count =
            unsafe { imports::read(self.position as f64, buffer.as_mut_ptr(), buffer.len()) };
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

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reads_blocks_inside_the_file_only() {
        let mut file = with_file(b"0123456789");
        assert_eq!(file.read_block(3, 4).unwrap(), b"3456");
        assert_eq!(file.stream_position().unwrap(), 7);
        assert_eq!(file.read_block(10, 0).unwrap(), b"");
        assert!(file.read_block(3, 8).is_err());
        assert!(file.read_block(u64::MAX, 2).is_err());
        assert!(decompress(Compression::Zlib, &[0; 10], 1 << 40).unwrap_err().contains("length"));
    }
}

/// Takes the place of the host in `cargo test`: the file is in memory, and results are kept.
#[cfg(test)]
mod stand_in {
    use super::{HostFile, Kind};
    use std::cell::RefCell;
    use std::slice;

    #[derive(Clone, Debug, PartialEq)]
    pub struct SentSignal {
        pub id: u32,
        pub kind: Kind,
        pub width: u32,
        pub times: Vec<f64>,
        pub values: Vec<u8>,
    }

    thread_local! {
        static FILE: RefCell<Vec<u8>> = const { RefCell::new(Vec::new()) };
        static RESULTS: RefCell<Vec<SentSignal>> = const { RefCell::new(Vec::new()) };
    }

    /// A file with this content, one at a time for each test.
    pub fn with_file(content: &[u8]) -> HostFile {
        FILE.set(content.to_vec());
        HostFile::new(content.len() as u64)
    }

    /// The signals sent since the last call.
    pub fn take_results() -> Vec<SentSignal> {
        RESULTS.take()
    }

    pub unsafe fn read(offset: f64, buffer: *mut u8, length: usize) -> usize {
        FILE.with_borrow(|file| {
            let rest = file.get(offset as usize..).unwrap_or_default();
            let count = rest.len().min(length);
            unsafe { slice::from_raw_parts_mut(buffer, count) }.copy_from_slice(&rest[..count]);
            count
        })
    }

    /// Rust has no zlib of its own.
    pub unsafe fn decompress(_: u32, _: *const u8, _: usize, _: *mut u8, _: usize) -> f64 {
        -1.0
    }

    pub unsafe fn failed(message: *const u8, length: usize) {
        let message = unsafe { slice::from_raw_parts(message, length) };
        panic!("{}", String::from_utf8_lossy(message));
    }

    pub unsafe fn opened(_: *const u8, _: usize) {}

    pub unsafe fn requested_id(index: u32) -> u32 {
        index
    }

    pub unsafe fn signal(
        id: u32,
        kind: u32,
        width: u32,
        times: *const f64,
        change_count: usize,
        values: *const u8,
        value_bytes: usize,
    ) {
        let kinds = [Kind::Binary, Kind::Logic, Kind::Real, Kind::String, Kind::Event];
        let (times, values) = unsafe {
            (slice::from_raw_parts(times, change_count), slice::from_raw_parts(values, value_bytes))
        };
        RESULTS.with_borrow_mut(|results| {
            results.push(SentSignal {
                id,
                kind: kinds[kind as usize],
                width,
                times: times.to_vec(),
                values: values.to_vec(),
            })
        });
    }
}
