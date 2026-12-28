//! The values of one signal.
//!
//! A chain is a list of changes. Each starts with a varint: the distance to the change before, as
//! an index into the times of the block, and in its lowest bits what the value is.
//!
//! | Signal | Lowest bits, then the bytes that follow |
//! |---|---|
//! | One bit | `v0`: the bit v. `sss1`: another state, a character of `xzhuwl-` |
//! | Vector | `0`: its bits, the leftmost in the highest bit of the first byte. `1`: its characters |
//! | Real | As a vector of 8 characters, which are the bytes of the number |
//! | Variable length | `0`: a varint with the length of the text, and the text |

use super::bytes::Bytes;
use super::damaged;
use super::file::to_length;
use super::hierarchy::Encoding;
use crate::bits;
use crate::changes::Value;
use crate::hierarchy::Shape;

/// By the number `sss`. The writer uses the last one for every other character.
const STATES: &[u8; 7] = b"xzhuwl-";

/// Decodes the values of a signal.
pub struct Decoder {
    encoding: Encoding,
    shape: Shape,
    is_big_endian: bool,
    /// The last value, in the form that `Value` needs.
    buffer: Vec<u8>,
}

fn wrong() -> String {
    damaged("the changes of a signal are wrong")
}

impl Decoder {
    pub fn new(encoding: Encoding, shape: Shape, is_big_endian: bool) -> Self {
        Self { encoding, shape, is_big_endian, buffer: Vec::new() }
    }

    /// The value before the first change, from the first values of a block. `x` and not a number
    /// also stand for no value, which they are always for an event, and for others unless
    /// `keeps_unknown`.
    pub fn first_value(
        &mut self,
        bytes: &[u8],
        keeps_unknown: bool,
    ) -> Result<Option<Value<'_>>, String> {
        let is_known = match self.encoding {
            Encoding::Real if bytes.len() == 8 => !self.real(bytes).is_nan(),
            _ => bytes.iter().any(|&char| char != b'x'),
        };
        let is_kept = is_known || keeps_unknown && self.shape != Shape::Event;
        if bytes.is_empty() || !is_kept {
            return Ok(None);
        }
        self.characters(bytes).map(Some)
    }

    /// Calls `add` with the index of the time and the value of each change.
    pub fn changes(
        &mut self,
        chain: &[u8],
        mut add: impl FnMut(usize, Value) -> Result<(), String>,
    ) -> Result<(), String> {
        let mut data = Bytes::new(chain);
        let mut time: usize = 0;
        while !data.is_empty() {
            let head = data.varint().ok_or_else(wrong)?;
            let kind_bits = match self.encoding {
                Encoding::Bits(1) => 2 << (head & 1),
                _ => 1,
            };
            time = time.saturating_add(to_length(head >> kind_bits));
            let value = match self.encoding {
                Encoding::Bits(1) => self.bit(head as usize)?,
                Encoding::Bits(width) if head & 1 == 0 => {
                    let bytes = data.take(bits::packed_length(width as usize));
                    self.vector(bytes.ok_or_else(wrong)?, width as usize)
                }
                Encoding::Bits(width) => {
                    self.characters(data.take(width as usize).ok_or_else(wrong)?)?
                }
                // Packed if all bytes happen to be the characters 0 and 1.
                Encoding::Real if head & 1 == 0 => {
                    let mut bytes = Vec::with_capacity(8);
                    bits::unpack(data.take(1).ok_or_else(wrong)?, 8, &mut bytes);
                    self.characters(&bytes)?
                }
                Encoding::Real => self.characters(data.take(8).ok_or_else(wrong)?)?,
                Encoding::Variable => {
                    let text = data.varint().and_then(|length| data.take(to_length(length)));
                    Value::String(text.filter(|_| head & 1 == 0).ok_or_else(wrong)?)
                }
            };
            add(time, value)?;
        }
        Ok(())
    }

    fn bit(&self, head: usize) -> Result<Value<'static>, String> {
        if head & 1 == 0 {
            return Ok(Value::Binary(&[[0], [1]][head >> 1 & 1]));
        }
        let state = head >> 1 & 7;
        STATES.get(state..state + 1).map(Value::Logic).ok_or_else(wrong)
    }

    /// `Value` has the unused bits in front.
    fn vector(&mut self, bytes: &[u8], width: usize) -> Value<'_> {
        self.buffer.clear();
        if self.shape == Shape::String {
            bits::unpack(bytes, bytes.len() * 8, &mut self.buffer);
            self.buffer.truncate(width);
            return Value::String(&self.buffer);
        }
        let unused = bytes.len() * 8 - width;
        let mut before = 0;
        self.buffer.extend(bytes.iter().map(|&byte| {
            let both = u16::from_be_bytes([before, byte]);
            before = byte;
            (both >> unused) as u8
        }));
        Value::Binary(&self.buffer)
    }

    fn characters(&mut self, chars: &[u8]) -> Result<Value<'_>, String> {
        self.buffer.clear();
        if self.encoding == Encoding::Real {
            return Ok(Value::Real(self.real(chars)));
        }
        if self.shape == Shape::String {
            self.buffer.extend(chars);
            return Ok(Value::String(&self.buffer));
        }
        self.buffer.extend(chars.iter().map(u8::to_ascii_lowercase));
        if self.buffer.iter().all(|char| b"01xzhuwl-".contains(char)) {
            Ok(Value::Logic(&self.buffer))
        } else {
            Err(wrong())
        }
    }

    fn real(&self, bytes: &[u8]) -> f64 {
        let bytes = bytes.try_into().unwrap();
        if self.is_big_endian { f64::from_be_bytes(bytes) } else { f64::from_le_bytes(bytes) }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const LITTLE: bool = false;
    const BIG: bool = true;

    /// The changes as text: `index:value`.
    fn changes(encoding: Encoding, shape: Shape, is_big: bool, chain: &[u8]) -> Option<String> {
        let mut texts = Vec::new();
        let add = |index: usize, value: Value| {
            let text = match value {
                Value::Binary(bytes) => format!("{bytes:x?}"),
                Value::Logic(chars) | Value::String(chars) => {
                    String::from_utf8_lossy(chars).into_owned()
                }
                Value::Real(number) => number.to_string(),
                Value::Event => unreachable!(),
            };
            texts.push(format!("{index}:{text}"));
            Ok(())
        };
        Decoder::new(encoding, shape, is_big).changes(chain, add).ok()?;
        Some(texts.join(" "))
    }

    fn bits(width: u32, chain: &[u8]) -> Option<String> {
        changes(Encoding::Bits(width), Shape::Bits(width), LITTLE, chain)
    }

    #[test]
    fn reads_single_bits() {
        // 1 at 3, 0 at 4, x at 4, - at 5.
        let chain = [3 << 2 | 2, 1 << 2, 1, 1 << 4 | 6 << 1 | 1];
        assert_eq!(bits(1, &chain).unwrap(), "3:[1] 4:[0] 4:x 5:-");
        assert_eq!(bits(1, &[7 << 1 | 1]), None);
    }

    #[test]
    fn reads_vectors() {
        // 10 bits from the left: 10 1010 0101, and then characters.
        let chain = [&[2 << 1, 0xa9, 0x40][..], &[1 << 1 | 1], b"01XZhuwl-1"].concat();
        assert_eq!(bits(10, &chain).unwrap(), "2:[2, a5] 3:01xzhuwl-1");
        assert_eq!(bits(8, &[0, 0x5a]).unwrap(), "0:[5a]");
        assert_eq!(bits(10, &[0, 0xa9]), None);
        assert_eq!(bits(2, b"\x01q0"), None);
        let text = changes(Encoding::Bits(9), Shape::String, LITTLE, &[0, 0xff, 0x80]);
        assert_eq!(text.unwrap(), "0:111111111");
    }

    #[test]
    fn reads_reals() {
        let real = |is_big, chain: &[u8]| changes(Encoding::Real, Shape::Real, is_big, chain);
        let little = [&[1][..], &1.5f64.to_le_bytes()].concat();
        let big = [&[1][..], &1.5f64.to_be_bytes()].concat();
        assert_eq!(real(LITTLE, &little).unwrap(), "0:1.5");
        assert_eq!(real(BIG, &big).unwrap(), "0:1.5");
        // Its bytes are the characters 01100011.
        let expected = f64::from_be_bytes(*b"01100011");
        assert_eq!(real(BIG, &[2, 0b0110_0011]).unwrap(), format!("1:{expected}"));
        assert_eq!(real(BIG, &[1, 0]), None);
    }

    #[test]
    fn reads_texts() {
        let text = |chain: &[u8]| changes(Encoding::Variable, Shape::String, LITTLE, chain);
        assert_eq!(text(b"\x02\x02hi\x00\x00").unwrap(), "1:hi 1:");
        assert_eq!(text(b"\x00\x03hi"), None);
        assert_eq!(text(b"\x01\x02hi"), None);
    }

    #[test]
    fn first_values_may_stand_for_none() {
        let has_value = |encoding, shape, bytes: &[u8], keeps_unknown| {
            let mut decoder = Decoder::new(encoding, shape, LITTLE);
            decoder.first_value(bytes, keeps_unknown).unwrap().is_some()
        };
        let two = |bytes: &[u8], keeps| has_value(Encoding::Bits(2), Shape::Bits(2), bytes, keeps);
        assert!(two(b"x0", false));
        assert!(!two(b"xx", false));
        assert!(two(b"xx", true));
        assert!(!two(b"", true));
        assert!(!has_value(Encoding::Bits(1), Shape::Event, b"x", true));
        let nan = f64::NAN.to_le_bytes();
        assert!(!has_value(Encoding::Real, Shape::Real, &nan, false));
        assert!(has_value(Encoding::Real, Shape::Real, &[0; 8], false));
    }
}
