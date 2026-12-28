//! The strings of a GHW file: all names and literals.

use super::input::{Failure, Input};

/// Their numbers in the file start at 1; 0 stands for no name, which is empty here.
pub struct Names {
    /// One after the other.
    bytes: Vec<u8>,
    /// By number.
    ends: Vec<usize>,
}

impl Names {
    /// Reads the section `STR` after its name.
    pub fn read(input: &mut Input) -> Result<Self, Failure> {
        input.i32()?;
        let count = input.i32()?;
        let total = input.i32()?;
        let mut names = Self { bytes: Vec::new(), ends: vec![0] };
        let mut start = 0;
        let mut shared = 0;
        for _ in 0..count {
            let end = names.bytes.len();
            if shared > end - start {
                return Err(input.damaged("a string repeats more than there is"));
            }
            names.bytes.extend_from_within(start..start + shared);
            start = end;
            // Of the characters of Latin-1, those without a glyph do not occur in names. They mark
            // the end of a string.
            let mut mark = input.byte()?;
            while mark & 0x60 != 0 {
                names.bytes.push(mark);
                mark = input.byte()?;
            }
            shared = (mark & 31) as usize;
            let mut bits = 5;
            while mark & 128 != 0 && bits < 30 {
                mark = input.byte()?;
                shared |= ((mark & 31) as usize) << bits;
                bits += 5;
            }
            // Keeps a damaged file from repeating a long string many times.
            if names.bytes.len() > total.max(0) as usize {
                return Err(input.damaged("the strings are longer than their section says"));
            }
            names.ends.push(names.bytes.len());
        }
        Ok(names)
    }

    pub fn none() -> Self {
        Self { bytes: Vec::new(), ends: vec![0] }
    }

    /// `number` comes from `read_number`.
    pub fn get(&self, number: u32) -> &[u8] {
        let number = number as usize;
        &self.bytes[self.ends[number.saturating_sub(1)]..self.ends[number]]
    }

    /// Reads the number of a string.
    pub fn read_number(&self, input: &mut Input) -> Result<u32, Failure> {
        let number = input.unsigned()?;
        if number as usize >= self.ends.len() {
            return Err(input.damaged("it has no string with this number"));
        }
        Ok(number)
    }
}
