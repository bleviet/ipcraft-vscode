//! Decoders for LZ4 (block format) and FastLZ, which Node.js does not have.
//!
//! Both formats are a list of literal bytes and matches. A match repeats bytes that were just
//! written, from some distance back; it may reach into itself, so distance 1 is a run.

use super::bytes::Bytes;
use crate::host;

/// One byte of input gives at most about this many: it can lengthen a match by 255 bytes.
const MAX_RATIO: usize = 256;

/// `length` is the size that the file gives for the result; other sizes are an error.
pub fn lz4(input: &[u8], length: usize) -> Result<Vec<u8>, String> {
    unpack(input, length, lz4_steps)
}

/// `length` as in `lz4`.
pub fn fastlz(input: &[u8], length: usize) -> Result<Vec<u8>, String> {
    unpack(input, length, fastlz_steps)
}

fn unpack(
    packed: &[u8],
    length: usize,
    steps: fn(&mut Bytes, &mut Output) -> Option<()>,
) -> Result<Vec<u8>, String> {
    let damaged = || "The file is damaged: compressed data cannot be read.".to_string();
    // The number may be anything, so it must not decide alone about the memory.
    if length / MAX_RATIO > packed.len() {
        return Err(damaged());
    }
    let mut bytes = Vec::new();
    bytes.try_reserve_exact(length).map_err(|_| host::out_of_memory())?;
    let mut output = Output { bytes, length };
    steps(&mut Bytes::new(packed), &mut output).ok_or_else(damaged)?;
    if output.bytes.len() == length { Ok(output.bytes) } else { Err(damaged()) }
}

/// Each step starts with a byte: the count of literals in its high half, the length of the match
/// less 4 in its low half. 15 means that more of the number follows. Then come the literals and
/// the distance in two bytes, the low one first. The last step has only literals.
fn lz4_steps(input: &mut Bytes, output: &mut Output) -> Option<()> {
    loop {
        let token = input.byte()? as usize;
        let literals = token >> 4;
        let literals = if literals == 15 { 15 + more(input)? } else { literals };
        output.literals(input.take(literals)?)?;
        if input.is_empty() {
            return Some(());
        }
        let distance = input.byte()? as usize | (input.byte()? as usize) << 8;
        let length = token & 15;
        let length = if length == 15 { 15 + more(input)? } else { length };
        output.repeat(distance, length + 4)?;
    }
}

/// Each step starts with a byte. Below 32 it is the count of literals less 1. Otherwise its high
/// three bits are the length of a match less 2, where 7 means that more of the number follows,
/// and its low five bits the high part of the distance less 1, whose low byte comes last.
///
/// The high three bits of the first byte are the level instead, as that step is always literals.
/// Level 2 has longer matches, and for distances above 8191 two more bytes, the high one first.
fn fastlz_steps(input: &mut Bytes, output: &mut Output) -> Option<()> {
    let first = *input.rest().first()?;
    let is_level_2 = match first >> 5 {
        0 => false,
        1 => true,
        _ => return None,
    };
    let mut control = input.byte()? as usize & 31;
    loop {
        if control < 32 {
            output.literals(input.take(control + 1)?)?;
        } else {
            let mut length = (control >> 5) + 2;
            if length == 9 {
                length += if is_level_2 { more(input)? } else { input.byte()? as usize };
            }
            let high = control & 31;
            let low = input.byte()? as usize;
            let mut distance = (high << 8 | low) + 1;
            if is_level_2 && high == 31 && low == 255 {
                distance += (input.byte()? as usize) << 8 | input.byte()? as usize;
            }
            output.repeat(distance, length)?;
        }
        if input.is_empty() {
            return Some(());
        }
        control = input.byte()? as usize;
    }
}

/// The sum of the next bytes up to the first one that is not 255.
fn more(input: &mut Bytes) -> Option<usize> {
    let mut sum = 0;
    loop {
        let byte = input.byte()?;
        sum += byte as usize;
        if byte != 255 {
            return Some(sum);
        }
    }
}

struct Output {
    bytes: Vec<u8>,
    /// Never exceeded.
    length: usize,
}

impl Output {
    fn literals(&mut self, bytes: &[u8]) -> Option<()> {
        if bytes.len() > self.length - self.bytes.len() {
            return None;
        }
        self.bytes.extend_from_slice(bytes);
        Some(())
    }

    fn repeat(&mut self, distance: usize, length: usize) -> Option<()> {
        if distance == 0 || length > self.length - self.bytes.len() {
            return None;
        }
        let start = self.bytes.len().checked_sub(distance)?;
        let mut missing = length;
        while missing > 0 {
            // A match that reaches into itself doubles what is there each time.
            let count = missing.min(self.bytes.len() - start);
            self.bytes.extend_from_within(start..start + count);
            missing -= count;
        }
        Some(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn unpacks_lz4() {
        // Literals only.
        assert_eq!(lz4(b"\x30abc", 3).unwrap(), b"abc");
        assert_eq!(lz4(b"\0", 0).unwrap(), b"");
        // `ab` repeated at distance 2 for 4 + 3 bytes, then a last literal.
        assert_eq!(lz4(b"\x23ab\x02\0\x10c", 10).unwrap(), b"ababababac");
        // Both numbers continue: 15 + 1 literals, and 4 + 15 + 255 + 0 bytes of a run.
        let mut packed = b"\xff\x010123456789abcdef\x01\0\xff\0".to_vec();
        packed.extend(b"\x10!");
        let expected = format!("0123456789abcdef{}!", "f".repeat(274));
        assert_eq!(lz4(&packed, expected.len()).unwrap(), expected.as_bytes());
    }

    #[test]
    fn unpacks_fastlz() {
        assert_eq!(fastlz(b"\x02abc", 3).unwrap(), b"abc");
        // Level 1: a match of 3 bytes at distance 2, and one of 9 + 1 bytes at distance 1.
        assert_eq!(fastlz(b"\x01ab\x20\x01\xe0\x01\0\0c", 16).unwrap(), b"ababaaaaaaaaaaac");
        // Level 2: the same with a length of 9 + 255 + 1.
        let expected = format!("ab{}c", "b".repeat(265));
        assert_eq!(fastlz(b"\x21ab\xe0\xff\x01\0\0c", 268).unwrap(), expected.as_bytes());
        // Level 2: 300 times 32 literals, then 3 bytes at the distance 8192 + 256 + 2.
        let mut packed = Vec::new();
        let mut expected = Vec::new();
        for step in 0..300u32 {
            let literals = [step as u8, (step >> 8) as u8].repeat(16);
            packed.push(if step == 0 { 0x3f } else { 31 });
            packed.extend(&literals);
            expected.extend(literals);
        }
        packed.extend([0x3f, 0xff, 1, 2]);
        expected.extend_from_within(9600 - 8450..9600 - 8447);
        assert_eq!(fastlz(&packed, 9603).unwrap(), expected);
    }

    #[test]
    fn refuses_damaged_data() {
        for (packed, length) in [
            (&b""[..], 0),
            (b"\x30abc", 2),
            (b"\x30abc", 4),
            (b"\x30ab", 3),
            (b"\x23ab\x03\0\x10c", 10),
            (b"\x23ab\0\0\x10c", 10),
            (b"\x23ab\x02\0", 9),
            (b"\x23ab\x02", 9),
            (b"\xf0\xff", 300),
            (b"\x10a", usize::MAX),
        ] {
            assert!(lz4(packed, length).unwrap_err().contains("damaged"), "{packed:?}");
        }
        for (packed, length) in [
            (&b""[..], 0),
            (b"\x02ab", 3),
            (b"\x02abc", 2),
            (b"\x42abc", 3),
            (b"\x01ab\x20\x02", 5),
            (b"\x01ab\x20", 5),
            (b"\x01ab\xe0\x01\0", 11),
            (b"\x21ab\xe0\xff", 300),
        ] {
            assert!(fastlz(packed, length).unwrap_err().contains("damaged"), "{packed:?}");
        }
    }
}
