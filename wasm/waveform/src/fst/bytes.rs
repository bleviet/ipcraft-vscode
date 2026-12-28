//! Reads the numbers and texts of the format from bytes in memory.
//!
//! `None` means that the bytes end too early or a number is too large: the file is damaged.

pub struct Bytes<'a> {
    rest: &'a [u8],
}

impl<'a> Bytes<'a> {
    pub fn new(bytes: &'a [u8]) -> Self {
        Self { rest: bytes }
    }

    pub fn is_empty(&self) -> bool {
        self.rest.is_empty()
    }

    /// What is not read yet.
    pub fn rest(&self) -> &'a [u8] {
        self.rest
    }

    #[inline]
    pub fn byte(&mut self) -> Option<u8> {
        let (&byte, rest) = self.rest.split_first()?;
        self.rest = rest;
        Some(byte)
    }

    #[inline]
    pub fn take(&mut self, length: usize) -> Option<&'a [u8]> {
        let (taken, rest) = self.rest.split_at_checked(length)?;
        self.rest = rest;
        Some(taken)
    }

    /// A number of eight bytes, big-endian.
    pub fn u64(&mut self) -> Option<u64> {
        self.take(8).map(|bytes| u64::from_be_bytes(bytes.try_into().unwrap()))
    }

    /// Seven bits per byte, the lowest first; the highest bit says that more follow.
    #[inline]
    pub fn varint(&mut self) -> Option<u64> {
        let first = self.byte()?;
        if first < 128 {
            return Some(first.into());
        }
        let mut number = u64::from(first & 127);
        for shift in (7..64).step_by(7) {
            let byte = self.byte()?;
            let bits = u64::from(byte & 127);
            if bits << shift >> shift != bits {
                return None;
            }
            number |= bits << shift;
            if byte < 128 {
                return Some(number);
            }
        }
        None
    }

    /// Like `varint`, in two's complement: the highest bit that is there is the sign.
    pub fn signed_varint(&mut self) -> Option<i64> {
        let mut number = 0;
        for shift in (0..64).step_by(7) {
            let byte = self.byte()?;
            number |= i64::from(byte & 127) << shift;
            if byte < 128 {
                let unused = 64 - (shift + 7).min(64);
                return Some(number << unused >> unused);
            }
        }
        None
    }

    /// A text that ends with a zero byte.
    pub fn text(&mut self) -> Option<&'a [u8]> {
        let length = self.rest.iter().position(|&byte| byte == 0)?;
        let text = self.take(length)?;
        self.byte();
        Some(text)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reads_numbers() {
        let varint = |bytes: &[u8]| Bytes::new(bytes).varint();
        assert_eq!(varint(&[5]), Some(5));
        assert_eq!(varint(&[0x80, 1]), Some(128));
        assert_eq!(varint(&[0xff, 0xff, 0xff, 0xff, 0x0f]), Some(u32::MAX.into()));
        assert_eq!(varint(&[255, 255, 255, 255, 255, 255, 255, 255, 255, 1]), Some(u64::MAX));
        assert_eq!(varint(&[255, 255, 255, 255, 255, 255, 255, 255, 255, 2]), None);
        assert_eq!(varint(&[255; 11]), None);
        assert_eq!(varint(&[128]), None);
        let signed = |bytes: &[u8]| Bytes::new(bytes).signed_varint();
        assert_eq!(signed(&[63]), Some(63));
        assert_eq!(signed(&[64]), Some(-64));
        assert_eq!(signed(&[0xc0, 0]), Some(64));
        assert_eq!(signed(&[0xff, 0x7f]), Some(-1));
        assert_eq!(signed(&[0, 9]), Some(0));
        assert_eq!(signed(&[255, 255, 255, 255, 255, 255, 255, 255, 255, 0x7f]), Some(-1));
        assert_eq!(signed(&[255; 12]), None);
    }

    #[test]
    fn reads_texts_and_bytes() {
        let mut bytes = Bytes::new(b"ab\0\0cd\0\0\0\0\0\0\0\x01\x02");
        assert_eq!(bytes.text(), Some(&b"ab"[..]));
        assert_eq!(bytes.text(), Some(&b""[..]));
        assert_eq!(bytes.take(2), Some(&b"cd"[..]));
        assert_eq!(bytes.u64(), Some(1));
        assert_eq!((bytes.take(2), bytes.text(), bytes.u64()), (None, None, None));
        assert_eq!((bytes.byte(), bytes.byte(), bytes.is_empty()), (Some(2), None, true));
    }
}
