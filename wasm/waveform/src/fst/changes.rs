//! A block with the changes of a stretch of time.
//!
//! | Bytes | What |
//! |---|---|
//! | 8, 8, 8 | First and last time, memory that a reader needs for all of it |
//! | varints | Size of the first values, their packed size, count of the signals in them |
//! | | First values: one character per bit, 8 bytes per real, one signal after the other |
//! | varint | Count of the signals |
//! | 1 | How the chains are packed: `4` LZ4, `F` FastLZ, others zlib |
//! | | Chains: the changes of one signal each, see `values.rs` |
//! | | Index: where the chain of each signal is |
//! | 8 | Size of the index |
//! | | Times: distances to the time before, as varints |
//! | 8, 8, 8 | Size of the times, their packed size, their count |
//!
//! The index has a varint for each signal in order. If its lowest bit is 1, the others are the
//! distance of the chain to the one before, where the byte with the packing has the position 0.
//! If it is 0, the others are a count of signals without changes. Signals with the same changes
//! share a chain; the later ones refer to the first one by its number, counted from 1:
//! - In blocks of the kind 5 as a varint after a varint 0.
//! - In blocks of the kind 8 the varints with a lowest bit of 1 are signed. A negative one is
//!   the number, and 0 repeats the last such number.

use std::borrow::Cow;
use std::ops::Range;

use super::bytes::Bytes;
use super::damaged;
use super::file::{to_length, Place, Source, Zipped};
use super::hierarchy::Encoding;
use super::unpack::{fastlz, lz4};
use crate::host::{self, Compression};

/// Chains that are at most this far apart are read together.
const MAX_GAP: u64 = 1 << 14;
/// Not more than this is read together, unless a single chain is longer.
const MAX_READ: u64 = 1 << 22;

#[derive(Clone, Copy)]
enum Packing {
    Lz4,
    FastLz,
    Zlib,
}

pub struct ChangeBlock {
    pub start_time: u64,
    pub end_time: u64,
    first_values: Zipped,
    /// Signals with a first value. Those declared later have none.
    first_value_count: usize,
    pub signal_count: usize,
    packing: Packing,
    /// Starts with the byte that gives the packing.
    chains: Place,
    index: Place,
    has_signed_index: bool,
    times: Zipped,
    time_count: u64,
}

fn wrong() -> String {
    damaged("a block with changes is wrong")
}

impl ChangeBlock {
    /// Reads where the parts of the block are.
    pub fn read(source: &mut Source, kind: u8, block: Place) -> Result<Self, String> {
        // Three numbers of 8 bytes, then three varints.
        let start = source.read_up_to(block.offset, 54.min(block.length))?;
        let mut bytes = Bytes::new(&start);
        let mut number = || bytes.u64().ok_or_else(wrong);
        let (start_time, end_time, _memory) = (number()?, number()?, number()?);
        let mut number = || bytes.varint().ok_or_else(wrong);
        let (unpacked, packed, first_value_count) = (number()?, number()?, number()?);
        let used = (start.len() - bytes.rest().len()) as u64;
        let rest = block.skip(used).ok_or_else(wrong)?;
        let after = rest.skip(packed).ok_or_else(wrong)?;
        let first_values = Zipped { place: Place { length: packed, ..rest }, unpacked };

        let start = source.read_up_to(after.offset, 11.min(after.length))?;
        let mut bytes = Bytes::new(&start);
        let signal_count = bytes.varint().ok_or_else(wrong)?;
        let used = (start.len() - bytes.rest().len()) as u64;
        let packing = match bytes.byte().ok_or_else(wrong)? {
            b'4' => Packing::Lz4,
            b'F' => Packing::FastLz,
            _ => Packing::Zlib,
        };
        let rest = after.skip(used).ok_or_else(wrong)?;

        let (rest, end) = rest.split_end(24).ok_or_else(wrong)?;
        let [unpacked, packed, time_count] = read_numbers(source, end)?;
        let (rest, place) = rest.split_end(packed).ok_or_else(wrong)?;
        let (rest, end) = rest.split_end(8).ok_or_else(wrong)?;
        let [index_length] = read_numbers(source, end)?;
        let (chains, index) = rest.split_end(index_length).ok_or_else(wrong)?;
        Ok(Self {
            start_time,
            end_time,
            first_values,
            first_value_count: to_length(first_value_count),
            signal_count: to_length(signal_count),
            packing,
            chains,
            index,
            has_signed_index: kind == 8,
            times: Zipped { place, unpacked },
            time_count,
        })
    }

    /// The first value of each signal as it is in the file, empty if there is none. The signals
    /// must be sorted.
    pub fn read_first_values(
        &self,
        source: &mut Source,
        encodings: &[Encoding],
        signals: &[usize],
    ) -> Result<Vec<Vec<u8>>, String> {
        let data = self.first_values.read(source)?;
        let mut offset: usize = 0;
        let mut next = 0;
        let mut value = |&signal: &usize| {
            if signal >= self.first_value_count {
                return Some(Vec::new());
            }
            for encoding in &encodings[next..signal] {
                offset = offset.saturating_add(encoding.first_value_length());
            }
            next = signal;
            data.get(offset..)?.get(..encodings[signal].first_value_length()).map(<[u8]>::to_vec)
        };
        signals.iter().map(|signal| value(signal).ok_or_else(wrong)).collect()
    }

    /// The times that the changes refer to.
    pub fn read_times(&self, source: &mut Source) -> Result<Vec<u64>, String> {
        let data = self.times.read(source)?;
        // Each time has at least one byte.
        if self.time_count > data.len() as u64 {
            return Err(wrong());
        }
        let mut times = Vec::new();
        times.try_reserve_exact(self.time_count as usize).map_err(|_| host::out_of_memory())?;
        let mut data = Bytes::new(&data);
        let mut time: u64 = 0;
        for _ in 0..self.time_count {
            let next = data.varint().and_then(|distance| time.checked_add(distance));
            time = next.ok_or_else(wrong)?;
            times.push(time);
        }
        let is_inside = |time: Option<&u64>| {
            time.is_none_or(|time| (self.start_time..=self.end_time).contains(time))
        };
        if is_inside(times.first()) && is_inside(times.last()) {
            return Ok(times);
        }
        // `fstapi` stores one time twice when it flushes a block in which nothing has changed.
        // The sum of the distances is wrong then, and which one is too much cannot be told.
        Err("The times in the file are wrong. This can happen when a simulator flushes an FST file \
             while no signal changes. Simulate again without flushing the file."
            .into())
    }

    /// The chains of these signals, still packed.
    pub fn read_chains(&self, source: &mut Source, signals: &[usize]) -> Result<Chains, String> {
        let index = {
            let data = source.read(self.index)?;
            Index::parse(&data, self.has_signed_index, self.signal_count, self.chains.length)
                .ok_or_else(wrong)?
        };
        let mut wanted: Vec<Place> =
            signals.iter().filter_map(|&signal| index.chain(signal)).collect();
        wanted.sort_unstable_by_key(|chain| chain.offset);
        wanted.dedup();
        let mut data = Vec::new();
        let mut starts = Vec::new();
        let mut rest = &wanted[..];
        while let Some(&first) = rest.first() {
            // Chains that are close to each other are read together.
            let mut all = first;
            let mut count = 1;
            while let Some(chain) = rest.get(count).filter(|chain| {
                chain.offset <= all.end() + MAX_GAP && chain.end() - all.offset <= MAX_READ
            }) {
                all.length = chain.end() - all.offset;
                count += 1;
            }
            let (group, others) = rest.split_at(count);
            rest = others;
            let bytes = source.read(Place { offset: self.chains.offset + all.offset, ..all })?;
            for chain in group {
                starts.push(data.len());
                let start = (chain.offset - all.offset) as usize;
                data.extend_from_slice(&bytes[start..start + chain.length as usize]);
            }
        }
        let place = |signal: &usize| {
            let chain = index.chain(*signal)?;
            let at = wanted.binary_search_by_key(&chain.offset, |chain| chain.offset).unwrap();
            Some(starts[at]..starts[at] + chain.length as usize)
        };
        Ok(Chains { places: signals.iter().map(place).collect(), data })
    }

    /// A chain starts with its unpacked size, which is 0 if it is not packed.
    pub fn unpack<'a>(&self, chain: &'a [u8]) -> Result<Cow<'a, [u8]>, String> {
        let mut data = Bytes::new(chain);
        let length = to_length(data.varint().ok_or_else(wrong)?);
        let data = data.rest();
        if length == 0 {
            return Ok(Cow::Borrowed(data));
        }
        let unpacked = match self.packing {
            Packing::Lz4 => lz4(data, length),
            Packing::FastLz => fastlz(data, length),
            Packing::Zlib => host::decompress(Compression::Zlib, data, length),
        };
        unpacked.map(Cow::Owned)
    }
}

fn read_numbers<const N: usize>(source: &mut Source, place: Place) -> Result<[u64; N], String> {
    let bytes = source.read(place)?;
    let mut bytes = Bytes::new(&bytes);
    Ok(std::array::from_fn(|_| bytes.u64().unwrap()))
}

/// Chains in memory. Those of the whole file are small as long as they are packed.
pub struct Chains {
    data: Vec<u8>,
    places: Vec<Option<Range<usize>>>,
}

impl Chains {
    /// `position`: in the list given to `read_chains`. `None`: the signal has no changes.
    pub fn get(&self, position: usize) -> Option<&[u8]> {
        self.places[position].clone().map(|place| &self.data[place])
    }
}

/// Where the chain of each signal is.
#[derive(Debug, PartialEq)]
pub struct Index {
    /// For each signal the number of its chain, counted from 1, or 0 if it has no changes.
    chain_numbers: Vec<u32>,
    /// Of each chain, and at last the end of all.
    starts: Vec<u64>,
}

impl Index {
    /// The chain of a signal, as a place in `ChangeBlock::chains`.
    pub fn chain(&self, signal: usize) -> Option<Place> {
        let number = *self.chain_numbers.get(signal)? as usize;
        let offset = self.starts[number.checked_sub(1)?];
        Some(Place { offset, length: self.starts[number] - offset })
    }

    /// `end`: the end of the last chain.
    fn parse(data: &[u8], is_signed: bool, signal_count: usize, end: u64) -> Option<Self> {
        let mut data = Bytes::new(data);
        let mut chain_numbers = Vec::new();
        let mut starts: Vec<u64> = Vec::new();
        let mut start: u64 = 0;
        let mut last_alias = 0;
        while !data.is_empty() {
            // The distance to the next chain, or the number of a signal before this one.
            let (distance, alias) = if is_signed && data.rest()[0] & 1 == 1 {
                let number = data.signed_varint()? >> 1;
                if number < 0 {
                    last_alias = number.unsigned_abs();
                }
                (number.max(0) as u64, last_alias)
            } else {
                let number = data.varint()?;
                if number == 0 && !is_signed {
                    (0, data.varint()?)
                } else if number & 1 == 1 {
                    (number >> 1, 0)
                } else {
                    let count = to_length(number >> 1);
                    if count > signal_count - chain_numbers.len() {
                        return None;
                    }
                    chain_numbers.resize(chain_numbers.len() + count, 0);
                    continue;
                }
            };
            if chain_numbers.len() == signal_count {
                return None;
            }
            chain_numbers.push(if distance > 0 {
                start = start.checked_add(distance).filter(|&start| start < end)?;
                starts.push(start);
                starts.len() as u32
            } else {
                let signal = to_length(alias.checked_sub(1)?);
                *chain_numbers.get(signal)?
            });
        }
        starts.push(end);
        Some(Self { chain_numbers, starts })
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn chains(data: &[u8], is_signed: bool, signal_count: usize) -> Option<Vec<(u64, u64)>> {
        let index = Index::parse(data, is_signed, signal_count, 100)?;
        let chain = |signal| index.chain(signal).map_or((0, 0), |at| (at.offset, at.length));
        Some((0..signal_count).map(chain).collect())
    }

    #[test]
    fn finds_the_chains() {
        // At 1, two without changes, at 11, the first one again.
        let expected = Some(vec![(1, 10), (0, 0), (0, 0), (11, 89), (1, 10), (0, 0)]);
        assert_eq!(chains(&[3, 4, 21, 0, 1], false, 6), expected);
        assert_eq!(chains(&[3, 4, 21, 0x7f], true, 6), expected);
        // An alias twice: -4 and 0.
        let expected = Some(vec![(0, 0), (0, 0), (0, 0), (1, 99), (1, 99), (1, 99)]);
        assert_eq!(chains(&[6, 3, 0x79, 1], true, 6), expected);
        // A chain in a block with more than 32 bytes before it.
        assert_eq!(chains(&[0xc1, 0], true, 1), Some(vec![(32, 68)]));
    }

    #[test]
    fn refuses_a_damaged_index() {
        for (data, is_signed) in [
            // Too many signals, and more than there is memory for.
            (&[3, 3, 3][..], false),
            (&[3, 4], false),
            (&[0xfe, 0xff, 0xff, 0xff, 0xff, 0xff, 1], true),
            // A chain behind the end.
            (&[0xc9, 1], false),
            // Aliases of signals that do not come before, and of none.
            (&[0, 1], false),
            (&[0, 0], false),
            (&[3, 0x7d], true),
            (&[1], true),
            (&[0x80], true),
        ] {
            assert_eq!(Index::parse(data, is_signed, 2, 100), None, "{data:?}");
        }
    }
}
