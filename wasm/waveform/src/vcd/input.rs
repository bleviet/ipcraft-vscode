//! The text of the file, one large piece at a time.

use std::io::{Read, Seek};

use crate::host::{self, HostFile};

const PIECE_BYTES: usize = 1 << 20;

/// Why the file cannot be read, as a sentence for the user.
pub enum Failure {
    /// The text at this position of `Input::data` is the reason. The message goes on after the
    /// number of the line.
    At(usize, String),
    General(String),
}

impl From<String> for Failure {
    fn from(message: String) -> Self {
        Self::General(message)
    }
}

pub struct Input {
    file: HostFile,
    /// The text, a line end that is not in the file, then unused space.
    buffer: Vec<u8>,
    length: usize,
    /// Of the start of the buffer in the file.
    offset: u64,
    /// What comes before is done.
    pub position: usize,
    /// The file has nothing after `data`.
    pub is_last: bool,
}

impl Input {
    pub fn new(file: HostFile) -> Result<Self, String> {
        let buffer = host::zeroed(PIECE_BYTES + 1)?;
        let mut input =
            Self { file, buffer, length: 0, offset: 0, position: 0, is_last: false };
        input.read_more()?;
        Ok(input)
    }

    /// The text that is in memory. A line end follows it that is not in the file, so whoever
    /// looks for the end of a word needs no check for the end of the text.
    pub fn data(&self) -> &[u8] {
        &self.buffer[..=self.length]
    }

    /// Reads on, and keeps the text from `position`, which moves to the start of `data`.
    pub fn read_more(&mut self) -> Result<(), String> {
        self.buffer.copy_within(self.position..self.length, 0);
        self.offset += self.position as u64;
        self.length -= self.position;
        self.position = 0;
        if self.length > self.buffer.len() / 2 {
            // A long word: twice the space, so that all of its text is moved only a few times.
            let more = self.buffer.len() - 1;
            self.buffer.try_reserve_exact(more).map_err(|_| host::out_of_memory())?;
            self.buffer.resize(self.buffer.len() + more, 0);
        }
        let end = self.buffer.len() - 1;
        let count =
            self.file.read(&mut self.buffer[self.length..end]).map_err(|error| error.to_string())?;
        self.is_last = count == 0;
        self.length += count;
        self.buffer[self.length] = b'\n';
        Ok(())
    }

    pub fn describe(&mut self, failure: Failure) -> String {
        match failure {
            Failure::General(message) => message,
            Failure::At(position, message) => match self.line_at(position) {
                Some(line) => format!("Line {line} of the file cannot be read: {message}"),
                None => format!("The file cannot be read: {message}"),
            },
        }
    }

    /// Reads the file again, so that nobody has to count lines while all is well.
    fn line_at(&mut self, position: usize) -> Option<u64> {
        let mut rest = self.offset + position as u64;
        let mut line = 1;
        self.file.rewind().ok()?;
        while rest > 0 {
            let piece = self.buffer.len().min(usize::try_from(rest).unwrap_or(usize::MAX));
            let count = self.file.read(&mut self.buffer[..piece]).ok().filter(|&count| count > 0)?;
            line += self.buffer[..count].iter().filter(|&&byte| byte == b'\n').count() as u64;
            rest -= count as u64;
        }
        Some(line)
    }
}

/// Position of the next word, or of the end of the text.
#[inline]
pub fn skip_space(data: &[u8], mut position: usize) -> usize {
    while position < data.len() - 1 && data[position] <= b' ' {
        position += 1;
    }
    position
}

/// Position after the word at `position`. At the end of the text the word may go on.
#[inline]
pub fn word_end(data: &[u8], mut position: usize) -> usize {
    // Vectors are long: eight bytes at a time as long as none of them is a space or less.
    while let Some(eight) = data.get(position..position + 8) {
        let eight = u64::from_le_bytes(eight.try_into().unwrap());
        if eight.wrapping_sub(0x2121_2121_2121_2121) & !eight & 0x8080_8080_8080_8080 != 0 {
            break;
        }
        position += 8;
    }
    while data[position] > b' ' {
        position += 1;
    }
    position
}

/// A piece of the file in a message, on one line.
pub fn quote(word: &[u8]) -> String {
    let shown = String::from_utf8_lossy(&word[..word.len().min(40)]);
    let shown = shown.replace(char::is_control, " ");
    format!("`{shown}{}`", if word.len() > 40 { "..." } else { "" })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn finds_words() {
        let data = b"  ab\tb0101010101010101010 !\xc3\xa9\r\n";
        let mut words = Vec::new();
        let mut position = skip_space(data, 0);
        while position < data.len() - 1 {
            let end = word_end(data, position);
            words.push(&data[position..end]);
            position = skip_space(data, end);
        }
        assert_eq!(words, [&b"ab"[..], b"b0101010101010101010", b"!\xc3\xa9"]);
    }

    #[test]
    fn keeps_the_text_from_the_position() {
        let char = |at| if at % 99 == 0 { b'\n' } else { b'a' };
        let text: Vec<u8> = (0..3 << 20).map(char).collect();
        let mut input = Input::new(host::with_file(&text)).unwrap();
        input.position = PIECE_BYTES - 5;
        input.read_more().unwrap();
        assert_eq!(input.data()[..100], text[PIECE_BYTES - 5..][..100]);
        // Without progress the buffer grows.
        while !input.is_last {
            input.read_more().unwrap();
        }
        assert_eq!(input.data()[..input.length], text[PIECE_BYTES - 5..]);
        let before = &text[..PIECE_BYTES - 5 + 100];
        let line = before.iter().filter(|&&byte| byte == b'\n').count() + 1;
        let message = input.describe(Failure::At(100, "so".into()));
        assert_eq!(message, format!("Line {line} of the file cannot be read: so"));
    }
}
