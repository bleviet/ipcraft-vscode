//! The file as a list of blocks: finds them, and reads and unpacks what they have.

use std::borrow::Cow;

use super::bytes::Bytes;
use super::{cut_off, damaged, unfinished};
use crate::host::{self, Compression, HostFile};

/// Kind and length.
const BLOCK_START: u64 = 9;
const HEADER_LENGTH: u64 = 330;

pub enum Source {
    File(HostFile),
    /// A file that was packed as a whole.
    Memory(Vec<u8>),
}

impl Source {
    /// Unpacks a file that is packed as a whole.
    pub fn open(mut file: HostFile) -> Result<Self, String> {
        if file.read_block(0, 1)? != [254] {
            return Ok(Self::File(file));
        }
        let start = file.read_block(0, BLOCK_START + 8).map_err(|_| cut_off())?;
        let mut start = Bytes::new(&start[1..]);
        let (length, unpacked) = (start.u64().unwrap(), start.u64().unwrap());
        if length == 0 {
            return Err(unfinished());
        }
        if length < 16 || length > file.size() - 1 {
            return Err(cut_off());
        }
        let packed = file.read_block(BLOCK_START + 8, length - 16)?;
        Ok(Self::Memory(host::decompress(Compression::Gzip, &packed, to_length(unpacked))?))
    }

    pub fn size(&self) -> u64 {
        match self {
            Self::File(file) => file.size(),
            Self::Memory(bytes) => bytes.len() as u64,
        }
    }

    pub fn read(&mut self, place: Place) -> Result<Cow<'_, [u8]>, String> {
        let Place { offset, length } = place;
        match self {
            Self::File(file) => file.read_block(offset, length).map(Cow::Owned),
            Self::Memory(bytes) => {
                let rest = bytes.get(to_length(offset)..).ok_or_else(cut_off)?;
                rest.get(..to_length(length)).map(Cow::Borrowed).ok_or_else(cut_off)
            }
        }
    }

    /// Up to `length` bytes, fewer at the end of the file.
    pub fn read_up_to(&mut self, offset: u64, length: u64) -> Result<Cow<'_, [u8]>, String> {
        let offset = offset.min(self.size());
        let length = length.min(self.size() - offset);
        self.read(Place { offset, length })
    }
}

/// For memory of 32 bits: a length that does not fit fails later, like one that is too great.
pub fn to_length(number: u64) -> usize {
    usize::try_from(number).unwrap_or(usize::MAX)
}

/// Bytes of the file.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Place {
    pub offset: u64,
    pub length: u64,
}

impl Place {
    pub fn end(&self) -> u64 {
        self.offset + self.length
    }

    /// The last `length` bytes, and those before.
    pub fn split_end(self, length: u64) -> Option<(Self, Self)> {
        let rest = self.length.checked_sub(length)?;
        let end = Self { offset: self.offset + rest, length };
        Some((Self { length: rest, ..self }, end))
    }

    /// Without the first `length` bytes.
    pub fn skip(self, length: u64) -> Option<Self> {
        let rest = self.length.checked_sub(length)?;
        Some(Self { offset: self.offset + length, length: rest })
    }
}

/// Data that the writer has packed with zlib unless that did not make it shorter.
#[derive(Clone, Copy)]
pub struct Zipped {
    pub place: Place,
    pub unpacked: u64,
}

impl Zipped {
    pub fn read(self, source: &mut Source) -> Result<Cow<'_, [u8]>, String> {
        let data = source.read(self.place)?;
        if self.unpacked == self.place.length {
            return Ok(data);
        }
        host::decompress(Compression::Zlib, &data, to_length(self.unpacked)).map(Cow::Owned)
    }
}

pub struct Header {
    pub end_time: u64,
    /// Times are steps of `10^exponent` seconds.
    pub exponent: i8,
    /// The byte order of the machine that wrote the reals.
    pub is_big_endian: bool,
    /// The writer fills in the count of the blocks with changes when it closes the file.
    is_closed: bool,
}

impl Header {
    fn read(source: &mut Source) -> Result<Self, String> {
        let place = Place { offset: 0, length: HEADER_LENGTH };
        let bytes = source.read(place).map_err(|_| cut_off())?;
        let number = |at: usize| u64::from_be_bytes(bytes[at..at + 8].try_into().unwrap());
        let e = number(25);
        let is_big_endian = e == std::f64::consts::E.to_bits();
        if number(1) != HEADER_LENGTH - 1
            || !(is_big_endian || e.swap_bytes() == std::f64::consts::E.to_bits())
        {
            return Err(damaged("its header is wrong"));
        }
        Ok(Self {
            end_time: number(17),
            exponent: bytes[73] as i8,
            is_big_endian,
            is_closed: number(65) > 0,
        })
    }
}

pub enum Packing {
    Gzip,
    Lz4,
    /// Twice.
    Lz4Lz4,
}

/// Where the blocks are, each without its kind and length.
pub struct Blocks {
    pub header: Header,
    pub geometry: Option<Place>,
    pub hierarchy: (Packing, Place),
    /// With their kinds, in the order of time.
    pub changes: Vec<(u8, Place)>,
}

impl Blocks {
    pub fn find(source: &mut Source) -> Result<Self, String> {
        let header = Header::read(source)?;
        let mut geometry = None;
        let mut hierarchy = None;
        let mut changes = Vec::new();
        let mut offset = HEADER_LENGTH;
        while offset < source.size() {
            let start = source.read_up_to(offset, BLOCK_START)?;
            let mut start = Bytes::new(&start);
            let (Some(kind), Some(length)) = (start.byte(), start.u64()) else {
                break;
            };
            if kind == 255 && length == 0 {
                // Has no changes, so the writer has never finished it. More blocks follow if it
                // has closed the file.
                offset = end_of_unfinished(source, offset)?;
                continue;
            }
            // The length counts itself.
            let block = length.checked_sub(8).map(|length| Place { offset: offset + 9, length });
            let Some(block) = block.filter(|block| block.length <= source.size() - offset - 9)
            else {
                break;
            };
            match kind {
                1 | 5 | 8 => changes.push((kind, block)),
                3 => geometry = Some(block),
                4 => hierarchy = Some((Packing::Gzip, block)),
                6 => hierarchy = Some((Packing::Lz4, block)),
                7 => hierarchy = Some((Packing::Lz4Lz4, block)),
                _ => {}
            }
            offset = block.end();
        }
        // It comes last, so without it other blocks may be missing too.
        let hierarchy =
            hierarchy.ok_or_else(|| if header.is_closed { cut_off() } else { unfinished() })?;
        Ok(Self { header, geometry, hierarchy, changes })
    }
}

/// An unfinished block of changes ends with the first values, see `ChangeBlock::read`.
fn end_of_unfinished(source: &mut Source, offset: u64) -> Result<u64, String> {
    let size = source.size();
    let start = source.read_up_to(offset + 33, 30)?;
    let mut bytes = Bytes::new(&start);
    let packed = bytes.varint().and_then(|_| {
        let packed = bytes.varint()?;
        bytes.varint()?;
        Some(packed)
    });
    let after = offset + 33 + (start.len() - bytes.rest().len()) as u64;
    Ok(packed.and_then(|packed| after.checked_add(packed)).unwrap_or(size))
}
