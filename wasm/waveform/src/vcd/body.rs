//! The changes: everything after the declarations.

use super::declarations::EXTENDED_VCD;
use super::ids::{Ids, Target};
use super::input::{quote, skip_space, word_end, Failure, Input};
use crate::bits;
use crate::changes::Value;
use crate::hierarchy::Shape;
use crate::host;
use crate::store::Store;

pub struct Body {
    ids: Ids,
    time_index: u32,
    /// The time has gone backwards. Changes do not count until it has caught up, as they would
    /// come before others that are stored already.
    is_late: bool,
    /// Inside of `$comment`.
    is_comment: bool,
    /// For values on their way into the store.
    scratch: Vec<u8>,
}

impl Body {
    pub fn new(mut ids: Ids) -> Result<Self, String> {
        // For changes before the first time.
        let time_index = ids.store.add_time(0)?;
        Ok(Self { ids, time_index, is_late: false, is_comment: false, scratch: Vec::new() })
    }

    pub fn read(mut self, input: &mut Input) -> Result<Store, Failure> {
        loop {
            input.position = self.read_items(input.data(), input.position, input.is_last)?;
            if input.is_last {
                return Ok(self.ids.store);
            }
            input.read_more()?;
        }
    }

    /// Reads changes, times and commands from `position` on. Returns the position after the last
    /// one that is whole, that is, with a space after it.
    ///
    /// `is_last`: the file ends here. An item without a space or line end after it may be cut
    /// off. It counts only if it is a change whose identifier cannot be the start of a longer
    /// one; a time without its end may lack digits, so it never counts.
    fn read_items(
        &mut self,
        data: &[u8],
        mut position: usize,
        is_last: bool,
    ) -> Result<usize, Failure> {
        let data_end = data.len() - 1;
        loop {
            let start = skip_space(data, position);
            if start == data_end {
                return Ok(start);
            }
            if self.is_comment {
                position = word_end(data, start);
                if position == data_end {
                    return Ok(start);
                }
                self.is_comment = !data[start..position].ends_with(b"$end");
                continue;
            }
            // Where the value ends and the identifier starts.
            let (value_end, id_start) = match data[start] {
                b'0' | b'1' | b'x' | b'z' | b'X' | b'Z' | b'u' | b'w' | b'l' | b'h' | b'-'
                | b'U' | b'W' | b'L' | b'H' => (start + 1, start + 1),
                b'b' | b'B' | b'r' | b'R' | b's' | b'S' => {
                    let end = word_end(data, start);
                    (end, skip_space(data, end))
                }
                _ => {
                    position = word_end(data, start);
                    if position == data_end {
                        return Ok(start);
                    }
                    self.read_other(start, &data[start..position])?;
                    continue;
                }
            };
            let (end, target) = self.ids.scan(data, id_start);
            let has_id = end > id_start;
            if end == data_end && !(is_last && has_id && end - id_start == self.ids.longest) {
                return Ok(start);
            }
            position = end;
            if self.is_late {
                continue;
            }
            match target {
                Target::Bit(signal) if value_end == id_start => {
                    // Lowercase; the other states have this bit already.
                    self.ids.store.append_bit(signal, self.time_index, data[start] | 0x20)?;
                }
                Target::Bit(signal) | Target::Any(signal) => {
                    self.append(signal, start, &data[start..value_end])?;
                }
                Target::Undeclared if !has_id => {
                    let message = format!("{} has no identifier.", quote(&data[start..value_end]));
                    return Err(Failure::At(start, message));
                }
                Target::Undeclared => {}
            }
        }
    }

    /// Times and commands. `at` is where the word is.
    fn read_other(&mut self, at: usize, word: &[u8]) -> Result<(), Failure> {
        let message = match word {
            [b'#', time @ ..] => {
                let digits = if is_number(time) { Some(time) } else { whole_part(time) };
                match digits {
                    Some(digits) => return Ok(self.start_time(digits)?),
                    None => format!("{} is not a time.", quote(word)),
                }
            }
            b"$dumpvars" | b"$dumpall" | b"$dumpon" | b"$dumpoff" | b"$end" => return Ok(()),
            b"$comment" => {
                self.is_comment = true;
                return Ok(());
            }
            [b'p', ..] => EXTENDED_VCD.into(),
            word if word.starts_with(b"$dumpports") => EXTENDED_VCD.into(),
            word => format!("{} is neither a change nor a time.", quote(word)),
        };
        Err(Failure::At(at, message))
    }

    fn start_time(&mut self, digits: &[u8]) -> Result<(), String> {
        let time = digits.iter().fold(0u64, |time, digit| {
            time.saturating_mul(10).saturating_add((digit - b'0') as u64)
        });
        self.is_late = self.ids.store.last_time().is_some_and(|last| time < last);
        if !self.is_late {
            self.time_index = self.ids.store.add_time(time)?;
        }
        Ok(())
    }

    /// `value` starts with its letter, unless it is a single state. `at` is where it is. Of several
    /// signals with this identifier only those get it that can have it.
    fn append(&mut self, first: u32, at: usize, value: &[u8]) -> Result<(), Failure> {
        let mut next = Some(first);
        let mut is_used = false;
        while let Some(signal) = next {
            let shape = self.ids.signals[signal as usize].shape;
            let is_known = match (shape, value) {
                (Shape::Event, _) => self.store(signal, Value::Event)?,
                (Shape::Bits(width), [b'b' | b'B', chars @ ..]) => {
                    self.append_vector(signal, chars, width as usize)?
                }
                (Shape::Bits(width), [_]) => self.append_vector(signal, value, width as usize)?,
                (Shape::Real, [b'r' | b'R', number @ ..]) => {
                    match parse_real(number) {
                        Some(real) => self.store(signal, Value::Real(real))?,
                        None => false,
                    }
                }
                (Shape::String, [b's' | b'S', text @ ..]) => {
                    unescape(text, &mut self.scratch);
                    let text = Value::String(&self.scratch);
                    self.ids.store.append(signal, self.time_index, text)?;
                    true
                }
                _ => false,
            };
            is_used |= is_known || self.append_text(signal, shape, value)?;
            next = self.ids.signals[signal as usize].also;
        }
        if is_used {
            return Ok(());
        }
        let kind = match self.ids.signals[first as usize].shape {
            Shape::Bits(1) => "a bit".into(),
            Shape::Bits(width) => format!("a vector of {width} bits"),
            Shape::Real => "a real number".into(),
            Shape::String => "a string".into(),
            Shape::Event => "an event".into(),
        };
        Err(Failure::At(at, format!("{} is not the value of {kind}.", quote(value))))
    }

    /// MyHDL declares enumerations as real numbers and writes their literals: with the first string
    /// such a variable becomes one of strings. For these all values are text. Returns false if the
    /// signal cannot have the value.
    #[cold]
    #[inline(never)]
    fn append_text(&mut self, signal: u32, shape: Shape, value: &[u8]) -> Result<bool, String> {
        self.scratch.clear();
        match (shape, value) {
            (Shape::Real, [b's' | b'S', text @ ..]) => {
                self.ids.store.make_string(signal)?;
                self.ids.signals[signal as usize].shape = Shape::String;
                unescape(text, &mut self.scratch);
            }
            (Shape::String, [b'r' | b'R', number @ ..]) => match parse_real(number) {
                // As `make_string` writes them.
                Some(real) => self.scratch.extend(real.to_string().as_bytes()),
                None => self.scratch.extend(number),
            },
            (Shape::String, [b'b' | b'B', text @ ..] | text) => self.scratch.extend(text),
            _ => return Ok(false),
        }
        self.ids.store.append(signal, self.time_index, Value::String(&self.scratch))?;
        Ok(true)
    }

    fn store(&mut self, signal: u32, value: Value) -> Result<bool, String> {
        self.ids.store.append(signal, self.time_index, value)?;
        Ok(true)
    }

    /// Returns false if `chars` are not states. Of a value that is too long the lowest bits
    /// count; one that is too short is extended.
    fn append_vector(&mut self, signal: u32, chars: &[u8], width: usize) -> Result<bool, String> {
        let chars = &chars[chars.len().saturating_sub(width)..];
        let Some(&first) = chars.first() else { return Ok(false) };
        self.scratch.clear();
        if bits::pack(chars, &mut self.scratch) {
            let value = Value::Binary(&self.scratch);
            self.ids.store.append(signal, self.time_index, value)?;
            return Ok(true);
        }
        if !chars.iter().all(|char| b"01xzuwlh-XZUWLH".contains(char)) {
            return Ok(false);
        }
        self.scratch.try_reserve(width).map_err(|_| host::out_of_memory())?;
        // A 1 on the left is followed by zeros on its left, every other state by itself.
        let fill = if first == b'1' { b'0' } else { first | 0x20 };
        self.scratch.resize(width - chars.len(), fill);
        self.scratch.extend(chars.iter().map(|char| char | 0x20));
        self.ids.store.append(signal, self.time_index, Value::Logic(&self.scratch))?;
        Ok(true)
    }
}

fn is_number(digits: &[u8]) -> bool {
    !digits.is_empty() && digits.iter().all(u8::is_ascii_digit)
}

/// Of a time with decimals, as Migen writes it.
#[cold]
fn whole_part(time: &[u8]) -> Option<&[u8]> {
    let point = time.iter().position(|&byte| byte == b'.')?;
    (is_number(&time[..point]) && is_number(&time[point + 1..])).then_some(&time[..point])
}

fn parse_real(text: &[u8]) -> Option<f64> {
    let text = std::str::from_utf8(text).ok()?;
    text.parse().ok().or_else(|| parse_special_real(text))
}

/// What C libraries print for numbers that are none: `nan(ind)`, and older ones of Microsoft
/// `1.#QNAN`, `1.#IND` and `1.#INF`, perhaps with zeros after it.
#[cold]
fn parse_special_real(text: &str) -> Option<f64> {
    let text = text.to_ascii_lowercase();
    let (sign, number) = match text.strip_prefix('-') {
        Some(number) => (-1.0, number),
        None => (1.0, text.strip_prefix('+').unwrap_or(&text)),
    };
    if number.starts_with("1.#inf") {
        return Some(sign * f64::INFINITY);
    }
    let is_nan = ["1.#qnan", "1.#snan", "1.#ind", "nan("].iter().any(|nan| number.starts_with(nan));
    is_nan.then_some(f64::NAN)
}

/// Strings have no spaces, so writers escape them as in C: `\040`, `\x20`, `\n`. What is not an
/// escape stays as it is.
fn unescape(text: &[u8], out: &mut Vec<u8>) {
    out.clear();
    let mut rest = text;
    while let [first, after @ ..] = rest {
        let (byte, length) = match (first, after) {
            (b'\\', [b'x', digits @ ..]) => match code(digits, 2, 16) {
                Some(code) => (code, 4),
                None => (b'\\', 1),
            },
            (b'\\', digits @ [b'0'..=b'7', ..]) => match code(digits, 3, 8) {
                Some(code) => (code, 4),
                None => (b'\\', 1),
            },
            (b'\\', [letter, ..]) => {
                let index = b"abfnrtv\\\"'?".iter().position(|other| other == letter);
                index.map_or((b'\\', 1), |index| (b"\x07\x08\x0c\n\r\t\x0b\\\"'?"[index], 2))
            }
            _ => (*first, 1),
        };
        out.push(byte);
        rest = &rest[length..];
    }
}

/// The byte with this number of digits; the highest bits of a greater number do not count.
fn code(digits: &[u8], count: usize, radix: u32) -> Option<u8> {
    let digits = std::str::from_utf8(digits.get(..count)?).ok()?;
    u32::from_str_radix(digits, radix).ok().map(|code| code as u8)
}
