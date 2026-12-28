//! The changes of all signals in memory, for formats that are read once from start to end.
//!
//! Each signal has a chain of chunks with its records. A record starts with a number in the
//! encoding of `push_varint`: from its lowest bit on what the value is, then the distance to the
//! change before, as an index into the table of times. So a change of one bit usually takes one
//! byte. Chunks grow with their signal and lie in blocks, so nothing is ever copied to grow.
//!
//! This is one module of more than 400 lines because `Store` writes the records and `Cursor` reads
//! them: apart, each would need all the details of the other.

use crate::bits;
use crate::changes::Value;
use crate::hierarchy::Shape;
use crate::host;

const BLOCK_BITS: u32 = 20;
const BLOCK_BYTES: usize = 1 << BLOCK_BITS;
type Block = Box<[u8; BLOCK_BYTES]>;

/// Each chunk starts with the address of the next one, after the last one that of the first, and
/// how many of its bytes are in use (two bytes, written when it is full).
const CHUNK_HEADER: u32 = 6;
const FIRST_CHUNK: u32 = 24;
const MAX_CHUNK: u32 = (1 << 16) - 8;
/// Longer values are kept outside of the chunks.
const MAX_VALUE_IN_CHUNK: usize = 1 << 14;

const TIME_BLOCK_BITS: u32 = 16;
const NONE: u32 = u32::MAX;

/// Lowest bits of a record of a signal that is not a single bit. All bytes of the value.
const FULL: u32 = 0;
/// The length, then as many bytes: a string, or a vector without its leading zero bytes.
const SHORT: u32 = 1;
/// A vector with other states: one index into `STATES` per half byte.
const NIBBLES: u32 = 2;
/// Twice the index into `Store::large`, plus one if the value is of the kind `NIBBLES`.
const LARGE: u32 = 3;

/// The characters of the contract. The index of `0` and `1` is their value.
const STATES: [u8; 9] = *b"01xzhuwl-";

/// Addresses are offsets into the blocks, one block after the other.
struct Stream {
    /// Bits, or one of the numbers for other shapes: a `Shape` takes twice the memory.
    width: u32,
    last_chunk: u32,
    /// Where the next record goes.
    tail: u32,
    /// The end of the last chunk.
    end: u32,
    last_time_index: u32,
    change_count: u32,
}

const REAL: u32 = u32::MAX;
const STRING: u32 = u32::MAX - 1;
const EVENT: u32 = u32::MAX - 2;

impl Stream {
    fn shape(&self) -> Shape {
        match self.width {
            REAL => Shape::Real,
            STRING => Shape::String,
            EVENT => Shape::Event,
            width => Shape::Bits(width),
        }
    }
}

pub struct Store {
    streams: Vec<Stream>,
    blocks: Vec<Block>,
    /// The part of the last block that is free starts here.
    free: u32,
    large: Vec<Vec<u8>>,
    /// All but the last are full.
    times: Vec<Vec<u64>>,
}

impl Store {
    pub fn new() -> Self {
        Self {
            streams: Vec::new(),
            blocks: Vec::new(),
            free: 0,
            large: Vec::new(),
            times: Vec::new(),
        }
    }

    /// The number of the new signal. They count from 0.
    pub fn add_signal(&mut self, shape: Shape) -> u32 {
        let width = match shape {
            Shape::Bits(width) => width.min(EVENT - 1),
            Shape::Real => REAL,
            Shape::String => STRING,
            Shape::Event => EVENT,
        };
        self.streams.push(Stream {
            width,
            last_chunk: NONE,
            tail: 0,
            end: 0,
            last_time_index: 0,
            change_count: 0,
        });
        self.streams.len() as u32 - 1
    }

    /// Makes a signal of real numbers one of strings; the values that it has become text.
    pub fn make_string(&mut self, signal: u32) -> Result<(), String> {
        let mut reals = Vec::new();
        let mut cursor = self.changes(signal);
        while let Some(index) = cursor.advance() {
            if let Value::Real(real) = cursor.value() {
                reals.push((index, real.to_string()));
            }
        }
        let string = self.add_signal(Shape::String);
        for (index, text) in reals {
            self.append(string, index, Value::String(text.as_bytes()))?;
        }
        // The new signal, which is the last one, takes the place of the old one.
        self.streams.swap_remove(signal as usize);
        Ok(())
    }

    pub fn shape(&self, signal: u32) -> Shape {
        self.streams[signal as usize].shape()
    }

    /// The index of this time, for `append`. `time` must not be less than the last one, whose
    /// index is returned when they are equal.
    pub fn add_time(&mut self, time: u64) -> Result<u32, String> {
        if self.last_time() != Some(time) {
            if self.times.last().is_none_or(|block| block.len() == 1 << TIME_BLOCK_BITS) {
                let mut block = Vec::new();
                block.try_reserve_exact(1 << TIME_BLOCK_BITS).map_err(|_| host::out_of_memory())?;
                self.times.push(block);
            }
            self.times.last_mut().unwrap().push(time);
        }
        let last = self.times.last().unwrap().len() - 1;
        Ok(((self.times.len() - 1) << TIME_BLOCK_BITS | last) as u32)
    }

    pub fn last_time(&self) -> Option<u64> {
        self.times.last().and_then(|block| block.last().copied())
    }

    pub fn time(&self, index: u32) -> u64 {
        self.times[(index >> TIME_BLOCK_BITS) as usize]
            [(index & ((1 << TIME_BLOCK_BITS) - 1)) as usize]
    }

    pub fn change_count(&self, signal: u32) -> u32 {
        self.streams[signal as usize].change_count
    }

    /// Adds a change of a signal of one bit. `state` is a character of the contract. The time
    /// indices of a signal must not decrease.
    #[inline(always)]
    pub fn append_bit(&mut self, signal: u32, time_index: u32, state: u8) -> Result<(), String> {
        let stream = &mut self.streams[signal as usize];
        let record = bit_record(time_index - stream.last_time_index, state);
        // Nearly all records have one or two bytes.
        if record < 1 << 14 && stream.end - stream.tail >= 2 {
            let (block, at) = locate(stream.tail);
            let place = &mut self.blocks[block][at..at + 2];
            let is_long = record > 127;
            place[0] = record as u8 | (is_long as u8) << 7;
            place[1] = (record >> 7) as u8;
            stream.tail += 1 + is_long as u32;
            stream.last_time_index = time_index;
            stream.change_count += 1;
            return Ok(());
        }
        self.append_long_bit(signal, time_index, record)
    }

    /// Adds a change of any signal; the value must fit its shape. For a vector of two states use
    /// `Value::Binary`, as `Value::Logic` takes four times the memory. The time indices of a
    /// signal must not decrease.
    pub fn append(&mut self, signal: u32, time_index: u32, value: Value) -> Result<(), String> {
        let shape = self.streams[signal as usize].shape();
        match (shape, value) {
            (Shape::Bits(1), Value::Binary(bytes)) => {
                self.append_bit(signal, time_index, b'0' | bytes.last().copied().unwrap_or(0))
            }
            (Shape::Bits(1), Value::Logic(state)) => self.append_bit(signal, time_index, state[0]),
            (Shape::Bits(width), Value::Binary(bytes)) => {
                let zeros = bytes.iter().take_while(|&&byte| byte == 0).count();
                let full_length = bits::packed_length(width as usize);
                self.append_bytes(signal, time_index, &bytes[zeros..], full_length)
            }
            (Shape::Bits(_), Value::Logic(chars)) => {
                self.append_nibbles(signal, time_index, chars)
            }
            (Shape::Real, Value::Real(real)) => {
                self.append_bytes(signal, time_index, &real.to_le_bytes(), 8)
            }
            (Shape::String, Value::String(text)) => {
                self.append_bytes(signal, time_index, text, usize::MAX)
            }
            (Shape::Event, _) => self.append_bytes(signal, time_index, &[], 0),
            (shape, value) => panic!("a signal of {shape:?} has the value {value:?}"),
        }
    }

    /// The changes of a signal in the order in which they were added.
    pub fn changes(&self, signal: u32) -> Cursor<'_> {
        let stream = &self.streams[signal as usize];
        Cursor {
            store: self,
            stream,
            block: &[],
            position: 0,
            end: 0,
            chunk: NONE,
            time_index: 0,
            value: Stored::Bytes(&[]),
            chars: Vec::new(),
        }
    }

    #[cold]
    fn append_long_bit(&mut self, signal: u32, time_index: u32, record: u64) -> Result<(), String> {
        let mut head = Head::default();
        head.push_varint(record);
        self.append_record(signal, time_index, &head, 0).map(|_| ())
    }

    /// A value of `full_length` bytes, of which `bytes` are the last ones, the others 0.
    fn append_bytes(
        &mut self,
        signal: u32,
        time_index: u32,
        bytes: &[u8],
        full_length: usize,
    ) -> Result<(), String> {
        if bytes.len() > MAX_VALUE_IN_CHUNK {
            return self.append_large(signal, time_index, bytes.to_vec(), false);
        }
        // Without at least two bytes less, the length is not worth it.
        let is_short = full_length - bytes.len() > 1;
        let mut head = self.head(signal, time_index, if is_short { SHORT } else { FULL });
        let length = if is_short { bytes.len() } else { full_length };
        if is_short {
            head.push_varint(length as u64);
        }
        let place = self.append_record(signal, time_index, &head, length)?;
        // The rest is 0 already: blocks start with zeros, and no place is used twice.
        place[length - bytes.len()..].copy_from_slice(bytes);
        Ok(())
    }

    fn append_nibbles(&mut self, signal: u32, time_index: u32, chars: &[u8]) -> Result<(), String> {
        let length = chars.len().div_ceil(2);
        if length > MAX_VALUE_IN_CHUNK {
            let mut nibbles = host::zeroed(length)?;
            pack_states(chars, &mut nibbles);
            return self.append_large(signal, time_index, nibbles, true);
        }
        let head = self.head(signal, time_index, NIBBLES);
        pack_states(chars, self.append_record(signal, time_index, &head, length)?);
        Ok(())
    }

    fn append_large(
        &mut self,
        signal: u32,
        time_index: u32,
        value: Vec<u8>,
        has_nibbles: bool,
    ) -> Result<(), String> {
        let mut head = self.head(signal, time_index, LARGE);
        head.push_varint((self.large.len() as u64) << 1 | has_nibbles as u64);
        self.large.push(value);
        self.append_record(signal, time_index, &head, 0).map(|_| ())
    }

    fn head(&self, signal: u32, time_index: u32, kind: u32) -> Head {
        let distance = time_index - self.streams[signal as usize].last_time_index;
        let mut head = Head::default();
        head.push_varint((distance as u64) << 2 | kind as u64);
        head
    }

    /// Writes the head of a record and returns the place for the `length` bytes after it.
    fn append_record(
        &mut self,
        signal: u32,
        time_index: u32,
        head: &Head,
        length: usize,
    ) -> Result<&mut [u8], String> {
        let size = (head.length + length) as u32;
        if self.streams[signal as usize].end - self.streams[signal as usize].tail < size {
            self.add_chunk(signal, size)?;
        }
        let stream = &mut self.streams[signal as usize];
        let (block, at) = locate(stream.tail);
        stream.tail += size;
        stream.last_time_index = time_index;
        stream.change_count += 1;
        let (start, place) = self.blocks[block][at..at + size as usize].split_at_mut(head.length);
        start.copy_from_slice(&head.bytes[..head.length]);
        Ok(place)
    }

    /// Adds a chunk with room for a record of `size` bytes, an eighth larger than the last one.
    fn add_chunk(&mut self, signal: u32, size: u32) -> Result<(), String> {
        let Stream { last_chunk, tail, end, .. } = self.streams[signal as usize];
        let wanted = if last_chunk == NONE {
            FIRST_CHUNK
        } else {
            let last_size = end - last_chunk;
            (last_size + last_size / 8).min(MAX_CHUNK)
        };
        let length = wanted.max(CHUNK_HEADER + size).next_multiple_of(8);
        // 0 also when the last block is full, or there is none.
        let used = self.free as usize & (BLOCK_BYTES - 1);
        if used == 0 || used + length as usize > BLOCK_BYTES {
            // Addresses have 32 bits, and the last block would reach `NONE`.
            if self.blocks.len() + 1 >= 1 << (32 - BLOCK_BITS) {
                return Err(host::out_of_memory());
            }
            self.blocks.try_reserve(1).map_err(|_| host::out_of_memory())?;
            let block = host::zeroed(BLOCK_BYTES)?.into_boxed_slice();
            self.free = (self.blocks.len() << BLOCK_BITS) as u32;
            self.blocks.push(block.try_into().unwrap());
        }
        let chunk = self.free;
        self.free += length;
        if last_chunk == NONE {
            self.write(chunk, &chunk.to_le_bytes());
        } else {
            let first_chunk: [u8; 4] = self.read(last_chunk);
            self.write(chunk, &first_chunk);
            self.write(last_chunk, &chunk.to_le_bytes());
            self.write(last_chunk + 4, &((tail - last_chunk) as u16).to_le_bytes());
        }
        let stream = &mut self.streams[signal as usize];
        stream.last_chunk = chunk;
        stream.tail = chunk + CHUNK_HEADER;
        stream.end = chunk + length;
        Ok(())
    }

    fn write(&mut self, address: u32, bytes: &[u8]) {
        let (block, at) = locate(address);
        self.blocks[block][at..at + bytes.len()].copy_from_slice(bytes);
    }

    fn read<const N: usize>(&self, address: u32) -> [u8; N] {
        let (block, at) = locate(address);
        self.blocks[block][at..at + N].try_into().unwrap()
    }
}

/// The start of a record: at most two numbers of five bytes.
#[derive(Default)]
struct Head {
    bytes: [u8; 10],
    length: usize,
}

impl Head {
    /// Seven bits per byte, the lowest first; the highest bit says that more follow.
    fn push_varint(&mut self, mut number: u64) {
        while number > 127 {
            self.push(number as u8 | 128);
            number >>= 7;
        }
        self.push(number as u8);
    }

    fn push(&mut self, byte: u8) {
        self.bytes[self.length] = byte;
        self.length += 1;
    }
}

fn locate(address: u32) -> (usize, usize) {
    ((address >> BLOCK_BITS) as usize, address as usize & (BLOCK_BYTES - 1))
}

/// The record of a signal of one bit; its lowest bit says whether there are more than two states.
#[inline]
fn bit_record(distance: u32, state: u8) -> u64 {
    if state & !1 == b'0' {
        (distance as u64) << 2 | (state as u64 & 1) << 1
    } else {
        (distance as u64) << 5 | (state_index(state) as u64) << 1 | 1
    }
}

/// By character; `NO_STATE` for those that are not in `STATES`.
const STATE_INDICES: [u8; 256] = {
    let mut indices = [NO_STATE; 256];
    let mut index = 0;
    while index < STATES.len() {
        indices[STATES[index] as usize] = index as u8;
        index += 1;
    }
    indices
};
const NO_STATE: u8 = u8::MAX;

#[inline]
fn state_index(state: u8) -> u8 {
    let index = STATE_INDICES[state as usize];
    assert!(index != NO_STATE, "an unknown state");
    index
}

/// Two characters per byte, the first one in the high half.
fn pack_states(chars: &[u8], out: &mut [u8]) {
    for (byte, pair) in out.iter_mut().zip(chars.chunks(2)) {
        *byte = state_index(pair[0]) << 4 | pair.get(1).map_or(0, |&state| state_index(state));
    }
}

#[derive(Clone, Copy)]
enum Stored<'a> {
    /// Index into `STATES`.
    State(u8),
    Bytes(&'a [u8]),
    Nibbles(&'a [u8]),
}

/// Goes through the changes of a signal: `advance` to the next one, then `value`.
pub struct Cursor<'a> {
    store: &'a Store,
    stream: &'a Stream,
    /// The block with the current chunk.
    block: &'a [u8],
    /// Of the next record in `block`.
    position: usize,
    /// Of the records of the chunk.
    end: usize,
    chunk: u32,
    time_index: u32,
    value: Stored<'a>,
    chars: Vec<u8>,
}

impl<'a> Cursor<'a> {
    /// Goes to the next change; returns its time index, or `None` at the end.
    #[inline]
    pub fn advance(&mut self) -> Option<u32> {
        if self.position == self.end && !self.next_chunk() {
            return None;
        }
        let head = self.read_varint();
        if self.stream.width == 1 {
            let is_other = head & 1 == 1;
            self.time_index += (head >> if is_other { 5 } else { 2 }) as u32;
            self.value = Stored::State((head >> 1) as u8 & if is_other { 15 } else { 1 });
        } else {
            self.time_index += (head >> 2) as u32;
            self.value = self.read_value(head as u32 & 3);
        }
        Some(self.time_index)
    }

    /// The value of the current change.
    #[inline]
    pub fn value(&mut self) -> Value<'_> {
        match (self.value, self.stream.shape()) {
            (Stored::State(state @ 0..=1), _) => Value::Binary(&[[0], [1]][state as usize]),
            (Stored::State(state), _) => Value::Logic(&STATES[state as usize..][..1]),
            (Stored::Bytes(bytes), Shape::Bits(_)) => Value::Binary(bytes),
            (Stored::Bytes(bytes), Shape::Real) => {
                Value::Real(f64::from_le_bytes(bytes.try_into().unwrap()))
            }
            (Stored::Bytes(bytes), Shape::String) => Value::String(bytes),
            (Stored::Bytes(_), Shape::Event) => Value::Event,
            (Stored::Nibbles(nibbles), Shape::Bits(width)) => {
                self.chars.clear();
                for &pair in nibbles {
                    let states = [pair >> 4, pair & 15].map(|state| STATES[state as usize]);
                    self.chars.extend(states);
                }
                self.chars.truncate(width as usize);
                Value::Logic(&self.chars)
            }
            (Stored::Nibbles(_), _) => unreachable!(),
        }
    }

    fn next_chunk(&mut self) -> bool {
        let last_chunk = self.stream.last_chunk;
        if self.chunk == last_chunk {
            return false;
        }
        let before = if self.chunk == NONE { last_chunk } else { self.chunk };
        self.chunk = u32::from_le_bytes(self.store.read(before));
        let used = if self.chunk == last_chunk {
            self.stream.tail - last_chunk
        } else {
            u16::from_le_bytes(self.store.read(self.chunk + 4)).into()
        };
        let (block, at) = locate(self.chunk);
        self.block = &self.store.blocks[block][..];
        self.position = at + CHUNK_HEADER as usize;
        self.end = at + used as usize;
        true
    }

    fn read_value(&mut self, kind: u32) -> Stored<'a> {
        let length = match (kind, self.stream.shape()) {
            (LARGE, _) => {
                let index = self.read_varint();
                let value = &self.store.large[index as usize >> 1];
                return if index & 1 == 1 { Stored::Nibbles(value) } else { Stored::Bytes(value) };
            }
            (SHORT, _) => self.read_varint() as usize,
            (NIBBLES, Shape::Bits(width)) => width.div_ceil(2) as usize,
            (_, Shape::Bits(width)) => bits::packed_length(width as usize),
            (_, Shape::Real) => 8,
            _ => 0,
        };
        let bytes = &self.block[self.position..][..length];
        self.position += length;
        if kind == NIBBLES { Stored::Nibbles(bytes) } else { Stored::Bytes(bytes) }
    }

    #[inline]
    fn read_varint(&mut self) -> u64 {
        let mut number = 0;
        let mut shift = 0;
        loop {
            let byte = self.block[self.position];
            self.position += 1;
            number |= (byte as u64 & 127) << shift;
            if byte < 128 {
                return number;
            }
            shift += 7;
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn read(store: &Store, signal: u32) -> Vec<(u32, String)> {
        let mut cursor = store.changes(signal);
        let mut changes = Vec::new();
        while let Some(index) = cursor.advance() {
            changes.push((index, format!("{:?}", cursor.value())));
        }
        changes
    }

    #[test]
    fn gives_back_bits_with_any_distance() {
        let mut store = Store::new();
        let signals = [store.add_signal(Shape::Bits(1)), store.add_signal(Shape::Bits(1))];
        let mut expected = Vec::new();
        let mut index = 0;
        for step in 0..100_000 {
            let state = STATES[if step % 10 == 0 { step / 10 % 9 } else { step % 2 }];
            index += [0, 1, 31, 32, 5000][step % 5] as u32;
            store.append_bit(signals[0], index, state).unwrap();
            store.append(signals[1], index, Value::Logic(&[state])).unwrap();
            let value = match state {
                b'0' | b'1' => Value::Binary(&[state & 1]),
                _ => Value::Logic(&[state]),
            };
            expected.push((index, format!("{value:?}")));
        }
        assert_eq!(read(&store, signals[0]), expected);
        assert_eq!(read(&store, signals[1]), expected);
        assert_eq!(store.change_count(0), 100_000);
        let far = store.add_signal(Shape::Bits(1));
        store.append_bit(far, u32::MAX, b'-').unwrap();
        assert_eq!(read(&store, far), [(u32::MAX, "Logic([45])".into())]);
    }

    #[test]
    fn gives_back_values_of_all_sizes_and_kinds() {
        let mut store = Store::new();
        let widths = [2, 9, 64, 2048, 200_000];
        let vectors = widths.map(|width| store.add_signal(Shape::Bits(width)));
        let text = store.add_signal(Shape::String);
        let real = store.add_signal(Shape::Real);
        let event = store.add_signal(Shape::Event);
        let silent = store.add_signal(Shape::Bits(1));
        let mut expected = vec![Vec::new(); 8];
        for index in 0..300 {
            for (&vector, width) in vectors.iter().zip(widths) {
                let width = width as usize;
                let is_binary = index % 3 != 0;
                let value: Vec<u8> = if is_binary {
                    let length = bits::packed_length(width);
                    (0..length).map(|at| if at + index % 20 < length { 0 } else { 1 }).collect()
                } else {
                    (0..width).map(|at| STATES[(at + index) % 9]).collect()
                };
                let value = if is_binary { Value::Binary(&value) } else { Value::Logic(&value) };
                store.append(vector, index as u32, value).unwrap();
                expected[vector as usize].push((index as u32, value_text(value)));
            }
            let long = "é".repeat(index * 40);
            let others = [
                (text, Value::String(long.as_bytes())),
                (real, Value::Real(index as f64 / 3.0)),
                (event, Value::Event),
            ];
            for (signal, value) in others {
                store.append(signal, index as u32, value).unwrap();
                expected[signal as usize].push((index as u32, value_text(value)));
            }
        }
        for (signal, expected) in expected.iter().enumerate() {
            let mut cursor = store.changes(signal as u32);
            for (index, value) in expected {
                assert_eq!(cursor.advance(), Some(*index));
                assert_eq!(&value_text(cursor.value()), value);
            }
            assert_eq!(cursor.advance(), None);
            assert_eq!(cursor.advance(), None);
        }
        assert_eq!(read(&store, silent), []);
    }

    /// Without leading zero bytes, which the store may leave out.
    fn value_text(value: Value) -> String {
        match value {
            Value::Binary(bytes) => {
                let zeros = bytes.iter().take_while(|&&byte| byte == 0).count();
                format!("{:?}", &bytes[zeros..])
            }
            value => format!("{value:?}"),
        }
    }

    #[test]
    fn keeps_values_short_and_numbers_times() {
        let mut store = Store::new();
        let signal = store.add_signal(Shape::Bits(2048));
        for index in 0..1000 {
            store.append(signal, index, Value::Binary(&[0; 256])).unwrap();
        }
        assert!(store.free < 3000, "{}", store.free);
        assert_eq!(store.last_time(), None);
        for index in 0..70_000 {
            assert_eq!(store.add_time(index as u64 * 2), Ok(index));
        }
        assert_eq!(store.add_time(139_998), Ok(69_999));
        assert_eq!((store.time(65_536), store.last_time()), (131_072, Some(139_998)));
    }
}
