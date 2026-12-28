//! Reads the bytes and numbers of a GHW file through a large buffer.

use std::io::{Read, Seek, SeekFrom};

use crate::host::{self, HostFile};

const BUFFER_BYTES: usize = 1 << 20;
/// More than two numbers of any kind take.
pub const AHEAD: usize = 32;

/// Why reading stops.
#[derive(Debug, PartialEq)]
pub enum Failure {
    /// The file ends here. What it has so far may still be of use.
    End,
    /// For the user.
    Message(String),
}

impl From<String> for Failure {
    fn from(message: String) -> Self {
        Self::Message(message)
    }
}

pub struct Input {
    file: HostFile,
    /// At least `AHEAD` bytes behind `end` can be read; they are 0 at the end of the file.
    buffer: Vec<u8>,
    at: usize,
    end: usize,
    /// Of `buffer` in the file.
    offset: u64,
    /// For numbers of fixed length.
    pub is_big_endian: bool,
}

impl Input {
    pub fn new(file: HostFile) -> Result<Self, String> {
        let buffer = host::zeroed(BUFFER_BYTES + AHEAD)?;
        Ok(Self { file, buffer, at: 0, end: 0, offset: 0, is_big_endian: false })
    }

    pub fn position(&self) -> u64 {
        self.offset + self.at as u64
    }

    /// Bytes from here to the end of the file.
    pub fn rest(&self) -> u64 {
        self.file.size() - self.position()
    }

    pub fn go_to(&mut self, position: u64) {
        if (self.offset..=self.offset + self.end as u64).contains(&position) {
            self.at = (position - self.offset) as usize;
        } else {
            self.offset = position;
            self.at = 0;
            self.end = 0;
        }
    }

    /// A message about what was read last.
    pub fn damaged(&self, what: &str) -> Failure {
        Failure::Message(format!("The file is damaged before byte {}: {what}.", self.position()))
    }

    /// The next bytes, zeros after the end of the file. `skip` tells whether they were there.
    #[inline]
    pub fn ahead(&mut self) -> &[u8; AHEAD] {
        if self.end - self.at < AHEAD {
            self.fill();
        }
        self.buffer[self.at..self.at + AHEAD].try_into().unwrap()
    }

    #[inline]
    pub fn skip(&mut self, count: usize) -> Result<(), Failure> {
        if count > self.end - self.at {
            return Err(Failure::End);
        }
        self.at += count;
        Ok(())
    }

    #[cold]
    fn fill(&mut self) {
        self.buffer.copy_within(self.at..self.end, 0);
        self.offset += self.at as u64;
        self.end -= self.at;
        self.at = 0;
        // Bytes that the simulator adds meanwhile are left out.
        let unread = self.file.size() - self.offset - self.end as u64;
        let full = self.end + unread.min((BUFFER_BYTES - self.end) as u64) as usize;
        let start = self.offset + self.end as u64;
        let mut count = self.file.seek(SeekFrom::Start(start)).map_or(0, |_| 1);
        while self.end < full && count > 0 {
            count = self.file.read(&mut self.buffer[self.end..full]).unwrap_or(0);
            self.end += count;
        }
        self.buffer[self.end..self.end + AHEAD].fill(0);
    }

    fn take<const N: usize>(&mut self) -> Result<[u8; N], Failure> {
        let mut bytes: [u8; N] = self.ahead()[..N].try_into().unwrap();
        self.skip(N)?;
        if self.is_big_endian {
            bytes.reverse();
        }
        Ok(bytes)
    }

    /// The name of a section.
    pub fn tag(&mut self) -> Result<[u8; 4], Failure> {
        let tag = self.ahead()[..4].try_into().unwrap();
        self.skip(4)?;
        Ok(tag)
    }

    pub fn byte(&mut self) -> Result<u8, Failure> {
        Ok(self.take::<1>()?[0])
    }

    pub fn i32(&mut self) -> Result<i32, Failure> {
        Ok(i32::from_le_bytes(self.take()?))
    }

    pub fn i64(&mut self) -> Result<i64, Failure> {
        Ok(i64::from_le_bytes(self.take()?))
    }

    pub fn f64(&mut self) -> Result<f64, Failure> {
        Ok(f64::from_le_bytes(self.take()?))
    }

    /// A LEB128 number: a count, or the number of a string, a type or a signal.
    pub fn unsigned(&mut self) -> Result<u32, Failure> {
        let mut length = 0;
        let number = unsigned(self.ahead(), &mut length);
        self.skip(length)?;
        u32::try_from(number).map_err(|_| self.damaged("a number is too large"))
    }

    pub fn signed(&mut self) -> Result<i64, Failure> {
        let mut length = 0;
        let number = signed(self.ahead(), &mut length);
        self.skip(length)?;
        Ok(number)
    }
}

/// The LEB128 number at `at`, which moves behind it. Ends after 10 bytes in any case.
#[inline]
pub fn unsigned(bytes: &[u8; AHEAD], at: &mut usize) -> u64 {
    leb128(bytes, at).0
}

#[inline]
pub fn signed(bytes: &[u8; AHEAD], at: &mut usize) -> i64 {
    let (number, bits) = leb128(bytes, at);
    let unused = 64u32.saturating_sub(bits);
    (number << unused) as i64 >> unused
}

/// The number and how many bits it has.
#[inline]
fn leb128(bytes: &[u8; AHEAD], at: &mut usize) -> (u64, u32) {
    let mut number = 0;
    let mut bits = 0;
    loop {
        let byte = bytes[*at % AHEAD];
        *at += 1;
        number |= (byte as u64 & 127) << bits;
        bits += 7;
        if byte < 128 || bits == 70 {
            return (number, bits);
        }
    }
}
