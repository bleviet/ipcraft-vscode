//! Converts vectors between one character per bit and packed bytes, eight bits at a time.
//!
//! Characters are those of the contract (`0 1 x z h u w l -`), the leftmost bit first. Packed
//! vectors are big-endian bytes; the unused high bits of the first byte are 0.

const LOW_BITS: u64 = 0x0101_0101_0101_0101;

/// The bytes of a packed vector.
pub fn packed_length(width: usize) -> usize {
    width.div_ceil(8)
}

/// Appends the packed bits of `chars`. If one is neither `0` nor `1`, returns false and leaves
/// `out` as it was.
pub fn pack(chars: &[u8], out: &mut Vec<u8>) -> bool {
    let start = out.len();
    let (first, bytes) = chars.split_at(chars.len() % 8);
    if !first.is_empty() {
        let mut byte = 0;
        for &char in first {
            if char & !1 != b'0' {
                return false;
            }
            byte = byte << 1 | char & 1;
        }
        out.push(byte);
    }
    for eight in bytes.chunks_exact(8) {
        let eight = u64::from_le_bytes(eight.try_into().unwrap());
        if eight & !LOW_BITS != LOW_BITS * b'0' as u64 {
            out.truncate(start);
            return false;
        }
        // The lowest bits of the eight bytes meet in the highest byte, the first one on top.
        out.push(((eight & LOW_BITS).wrapping_mul(0x8040_2010_0804_0201) >> 56) as u8);
    }
    true
}

/// Appends the `width` characters of a packed vector. Leading zero bytes may be missing.
pub fn unpack(bytes: &[u8], width: usize, out: &mut Vec<u8>) {
    let end = out.len() + width;
    out.resize(end - (bytes.len() * 8).min(width), b'0');
    for (index, &byte) in bytes.iter().enumerate() {
        // Bit 7 stays in the first byte, bit 6 in the second, and so on.
        let bits = byte as u64 * LOW_BITS & 0x0102_0408_1020_4080;
        let ones = (bits + 0x7f7f_7f7f_7f7f_7f7f) >> 7 & LOW_BITS;
        let eight = (ones | LOW_BITS * b'0' as u64).to_le_bytes();
        let unused = if index == 0 { (bytes.len() * 8).saturating_sub(width) } else { 0 };
        out.extend_from_slice(&eight[unused..]);
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn packs_and_unpacks() {
        for width in 1..70 {
            let chars: Vec<u8> = (0..width).map(|i| b'0' + (i * i % 7 % 2) as u8).collect();
            let mut bytes = Vec::new();
            assert!(pack(&chars, &mut bytes));
            assert_eq!(bytes.len(), packed_length(width));
            let value = bytes.iter().fold(0u128, |value, &byte| value << 8 | byte as u128);
            assert_eq!(format!("{value:0width$b}").as_bytes(), chars);
            let mut back = Vec::new();
            unpack(&bytes, width, &mut back);
            assert_eq!(back, chars);
        }
    }

    #[test]
    fn unpacks_without_leading_zero_bytes() {
        let mut chars = Vec::new();
        unpack(&[5], 12, &mut chars);
        unpack(&[], 3, &mut chars);
        assert_eq!(chars, b"000000000101000");
    }

    #[test]
    fn refuses_other_states() {
        let mut out = vec![9];
        assert!(!pack(b"x", &mut out));
        assert!(!pack(b"10000000z", &mut out));
        assert!(!pack(b"1000000010000002", &mut out));
        assert_eq!(out, [9]);
    }
}
