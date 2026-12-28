//! Settles the changes of one signal and hands them to the host.
//!
//! Readers push the changes as the file has them. The contract (`WaveSignalData`) wants of several
//! values at one time only the last, neighbors that differ, events once per time, and a vector as
//! packed bytes unless one of the values that remain has more than two states.

use crate::bits;
use crate::hierarchy::Shape;
use crate::host::{self, Kind};
use crate::json;

/// A value of a signal; its kind must fit the `Shape` of the signal.
#[derive(Clone, Copy, Debug, PartialEq)]
pub enum Value<'a> {
    /// A vector of two states as big-endian bytes, `bits::packed_length` of them, or fewer if the
    /// missing ones at the start are 0. Unused high bits are 0.
    Binary(&'a [u8]),
    /// One character of the contract for each bit (`0 1 x z h u w l -`), the leftmost first.
    Logic(&'a [u8]),
    Real(f64),
    /// UTF-8, or Latin-1 if it is not that.
    String(&'a [u8]),
    Event,
}

/// A `Vec` cannot be larger. Tests reach the end with less memory.
const MAX_BYTES: usize = if cfg!(test) { 1 << 16 } else { isize::MAX as usize };

/// The changes of one signal: `new`, `push` in order of time, `send`.
pub struct Changes {
    shape: Shape,
    /// Exact, as the times of a file are at most 2^53.
    times: Vec<f64>,
    /// As in `host::signal`, for vectors in the form that `is_logic` says. For strings the JSON
    /// without its end.
    values: Vec<u8>,
    /// Bytes per value in `values`; unused for strings.
    step: usize,
    is_logic: bool,
    /// While `values` are packed: a value of more states at this time. It counts only if no other
    /// value of the same time replaces it, and is then in `undecided_bits`.
    undecided_at: Option<f64>,
    undecided_bits: Vec<u8>,
    /// Of each string in `values`.
    string_starts: Vec<usize>,
}

impl Changes {
    /// `capacity`: the number of changes, or a guess. Memory for them is reserved if it is there,
    /// so it must not be a number that the file claims.
    pub fn new(shape: Shape, capacity: usize) -> Self {
        let step = match shape {
            Shape::Bits(width) => bits::packed_length(width as usize),
            Shape::Real => 8,
            Shape::String | Shape::Event => 0,
        };
        let mut changes = Self {
            shape,
            times: Vec::new(),
            values: Vec::new(),
            step,
            is_logic: false,
            undecided_at: None,
            undecided_bits: Vec::new(),
            string_starts: Vec::new(),
        };
        // Without it they grow as needed. Many of the changes may leave no trace.
        let _ = reserve_exact(&mut changes.times, capacity);
        let _ = reserve_exact(&mut changes.values, capacity.saturating_mul(step));
        if shape == Shape::String {
            changes.values.push(b'[');
        }
        changes
    }

    /// `time` must not be less than that of the push before. Fails when the signal is too large.
    // Called for each change of a signal: inlined, loading takes an eighth less time.
    #[inline(always)]
    pub fn push(&mut self, time: u64, value: Value) -> Result<(), String> {
        let time = time as f64;
        match (self.shape, value) {
            (Shape::Bits(width), Value::Binary(_) | Value::Logic(_)) => {
                self.push_bits(time, value, width as usize)
            }
            (Shape::Real, Value::Real(real)) => {
                self.reserve(self.step)?;
                self.drop_value_at(time);
                self.values.extend(real.to_le_bytes());
                self.keep_if_new(time);
                Ok(())
            }
            (Shape::String, Value::String(text)) => self.push_text(time, text),
            (Shape::Event, _) => {
                if self.times.last() != Some(&time) {
                    self.reserve(0)?;
                    self.times.push(time);
                }
                Ok(())
            }
            (shape, value) => panic!("a signal of {shape:?} has the value {value:?}"),
        }
    }

    /// Hands the changes to the host as those of signal `id`. Fails like `push`.
    pub fn send(mut self, id: u32) -> Result<(), String> {
        self.settle_undecided()?;
        let (kind, width) = match self.shape {
            Shape::Bits(width) if self.is_logic => (Kind::Logic, width),
            Shape::Bits(width) => (Kind::Binary, width),
            Shape::Real => (Kind::Real, 0),
            Shape::String => (Kind::String, 0),
            Shape::Event => (Kind::Event, 0),
        };
        if self.shape == Shape::String {
            self.values.pop_if(|last| *last == b',');
            self.values.push(b']');
        }
        host::signal(id, kind, width, &self.times, &self.values);
        Ok(())
    }

    /// Makes room for one more change with this many bytes in `values`.
    #[inline]
    fn reserve(&mut self, bytes: usize) -> Result<(), String> {
        if has_room(&self.times, 1) && has_room(&self.values, bytes) {
            return Ok(());
        }
        if grow(&mut self.times, 1) && grow(&mut self.values, bytes) {
            return Ok(());
        }
        Err(self.too_large())
    }

    #[cold]
    fn too_large(&self) -> String {
        let bits = match self.shape {
            Shape::Bits(width) => format!(" of {width} bits"),
            _ => String::new(),
        };
        let count = self.times.len();
        format!("A signal{bits} is too large to be shown: it has more than {count} changes.")
    }

    #[inline(always)]
    fn push_bits(&mut self, time: f64, value: Value, width: usize) -> Result<(), String> {
        if self.undecided_at.is_some_and(|at| at != time) {
            self.settle_undecided()?;
        }
        self.reserve(self.step)?;
        self.undecided_at = None;
        self.drop_value_at(time);
        match value {
            Value::Binary(bytes) if self.is_logic => bits::unpack(bytes, width, &mut self.values),
            Value::Binary(&[byte]) if self.step == 1 => self.values.push(byte),
            Value::Binary(bytes) => {
                if bytes.len() < self.step {
                    self.values.resize(self.values.len() + self.step - bytes.len(), 0);
                }
                self.values.extend_from_slice(bytes);
            }
            Value::Logic(chars) if self.is_logic => self.values.extend_from_slice(chars),
            Value::Logic(chars) => {
                if !bits::pack(chars, &mut self.values) {
                    self.undecided_at = Some(time);
                    self.undecided_bits.clear();
                    self.undecided_bits.extend_from_slice(chars);
                    return Ok(());
                }
            }
            _ => unreachable!(),
        }
        self.keep_if_new(time);
        Ok(())
    }

    /// The undecided value stays: all values become characters.
    #[cold]
    fn settle_undecided(&mut self) -> Result<(), String> {
        let (Some(time), Shape::Bits(width)) = (self.undecided_at.take(), self.shape) else {
            return Ok(());
        };
        let width = width as usize;
        let needed = (self.times.len() + 1).saturating_mul(width);
        let expected = self.times.capacity().saturating_mul(width);
        let mut values = Vec::new();
        let has_memory = grow(&mut self.times, 1)
            && (reserve_exact(&mut values, expected.max(needed))
                || reserve_exact(&mut values, needed));
        if !has_memory {
            return Err(self.too_large());
        }
        for value in self.values.chunks_exact(self.step) {
            bits::unpack(value, width, &mut values);
        }
        values.extend_from_slice(&self.undecided_bits);
        self.values = values;
        self.is_logic = true;
        self.step = width;
        self.times.push(time);
        Ok(())
    }

    fn push_text(&mut self, time: f64, text: &[u8]) -> Result<(), String> {
        // Escaped, a byte takes up to six; then the quotes and the comma.
        self.reserve(text.len().saturating_mul(6).saturating_add(3))?;
        if !grow(&mut self.string_starts, 1) {
            return Err(self.too_large());
        }
        if self.times.pop_if(|last| *last == time).is_some() {
            self.values.truncate(self.string_starts.pop().unwrap());
        }
        let start = self.values.len();
        json::push_string(&mut self.values, text);
        self.values.push(b',');
        let last = self.string_starts.last().map(|&last| &self.values[last..start]);
        if last == Some(&self.values[start..]) {
            self.values.truncate(start);
        } else {
            self.string_starts.push(start);
            self.times.push(time);
        }
        Ok(())
    }

    fn drop_value_at(&mut self, time: f64) {
        if self.times.last() == Some(&time) {
            self.times.pop();
            self.values.truncate(self.values.len() - self.step);
        }
    }

    /// Decides about the value that was just appended to `values`.
    fn keep_if_new(&mut self, time: f64) {
        let (before, value) = self.values.split_at(self.values.len() - self.step);
        let is_repeated = match *value {
            [byte] => before.last() == Some(&byte),
            _ => before.ends_with(value),
        };
        if is_repeated {
            self.values.truncate(before.len());
        } else {
            self.times.push(time);
        }
    }
}

fn has_room<T>(list: &Vec<T>, count: usize) -> bool {
    list.capacity() - list.len() >= count
}

fn reserve_exact<T>(list: &mut Vec<T>, count: usize) -> bool {
    let bytes = list.len().saturating_add(count).saturating_mul(size_of::<T>());
    bytes <= MAX_BYTES && list.try_reserve_exact(count).is_ok()
}

/// Doubles the list if it is full, or lengthens it by an eighth when there is no memory for more.
fn grow<T>(list: &mut Vec<T>, count: usize) -> bool {
    has_room(list, count)
        || reserve_exact(list, count.max(list.len()))
        || reserve_exact(list, count.max(list.len() / 8))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::host::{take_results, SentSignal};

    fn settle(shape: Shape, changes: &[(u64, Value)]) -> SentSignal {
        let mut settled = Changes::new(shape, 0);
        for &(time, value) in changes {
            settled.push(time, value).unwrap();
        }
        settled.send(3).unwrap();
        take_results().pop().unwrap()
    }

    fn sent(kind: Kind, width: u32, times: &[u64], values: &[u8]) -> SentSignal {
        let times = times.iter().map(|&time| time as f64).collect();
        SentSignal { id: 3, kind, width, times, values: values.to_vec() }
    }

    use Value::{Binary, Logic};

    #[test]
    fn keeps_the_last_value_of_each_time_if_it_is_new() {
        let glitch = [(0, 0), (5, 1), (5, 0), (7, 1), (9, 1), (9, 0), (9, 1)];
        let glitch = glitch.map(|(time, bit)| (time, Logic(if bit == 1 { b"1" } else { b"0" })));
        assert_eq!(settle(Shape::Bits(1), &glitch), sent(Kind::Binary, 1, &[0, 7], &[0, 1]));
    }

    #[test]
    fn stays_binary_if_other_states_are_replaced() {
        let changes = [
            (0, Logic(b"xxxxxxxxxxxx")),
            (0, Binary(&[5])),
            (5, Logic(b"zzzzzzzzzzzz")),
            (5, Logic(b"000000000101")),
            (6, Binary(&[1, 5])),
        ];
        assert_eq!(
            settle(Shape::Bits(12), &changes),
            sent(Kind::Binary, 12, &[0, 6], &[0, 5, 1, 5])
        );
    }

    #[test]
    fn becomes_logic_for_a_value_that_stays() {
        let changes = [
            (0, Binary(&[1])),
            (2, Logic(b"0x1")),
            (3, Logic(b"0x1")),
            (4, Binary(&[])),
            (4, Binary(&[6])),
        ];
        assert_eq!(
            settle(Shape::Bits(3), &changes),
            sent(Kind::Logic, 3, &[0, 2, 4], b"0010x1110")
        );
        assert_eq!(settle(Shape::Bits(1), &[(4, Logic(b"u"))]), sent(Kind::Logic, 1, &[4], b"u"));
    }

    #[test]
    fn settles_reals_strings_and_events() {
        let reals = [(0, Value::Real(1.5)), (1, Value::Real(2.0)), (1, Value::Real(1.5))];
        assert_eq!(
            settle(Shape::Real, &reals),
            sent(Kind::Real, 0, &[0], &1.5f64.to_le_bytes())
        );
        let texts = [(0, "idle"), (5, "run"), (5, "idle"), (7, "\"")];
        let texts = texts.map(|(time, text)| (time, Value::String(text.as_bytes())));
        assert_eq!(
            settle(Shape::String, &texts),
            sent(Kind::String, 0, &[0, 7], br#"["idle","\""]"#)
        );
        assert_eq!(settle(Shape::String, &[]), sent(Kind::String, 0, &[], b"[]"));
        let events = [(5, Value::Event), (5, Value::Event), (7, Value::Event)];
        assert_eq!(settle(Shape::Event, &events), sent(Kind::Event, 0, &[5, 7], &[]));
    }

    /// The number of changes that fit, and the message for the next one.
    fn fill(shape: Shape, capacity: usize, value: impl Fn(u64) -> Value<'static>) -> (u64, String) {
        let mut changes = Changes::new(shape, capacity);
        let mut time = 0;
        loop {
            if let Err(message) = changes.push(time, value(time)) {
                return (time, message);
            }
            time += 1;
        }
    }

    #[test]
    fn fails_with_a_message_when_a_signal_is_too_large() {
        const ODD: [u8; 1024] = [b'x'; 1024];
        const EVEN: [u8; 1024] = [b'z'; 1024];
        let logic = |time| Logic(if time % 2 == 0 { &EVEN } else { &ODD });
        // With and without a capacity that is too large; it is only a guess.
        for capacity in [0, 1 << 60] {
            let (count, message) = fill(Shape::Bits(1024), capacity, logic);
            assert!(count > 56 && count <= 65, "{count}");
            assert!(message.starts_with("A signal of 1024 bits is too large to be shown"));
        }
        assert!(fill(Shape::Real, 0, |time| Value::Real(time as f64)).0 > 7000);
        assert!(fill(Shape::Event, 0, |_| Value::Event).0 > 7000);
        let text = |time| Value::String(if time % 2 == 0 { b"\0\0\0\0" } else { b"" });
        let (_, message) = fill(Shape::String, 0, text);
        assert!(message.starts_with("A signal is too large to be shown: it has more than "));
    }

    #[test]
    fn fails_with_a_message_when_there_is_no_memory_for_characters() {
        let mut changes = Changes::new(Shape::Bits(1024), 0);
        for time in 0..100 {
            changes.push(time, Binary(&[time as u8 + 1])).unwrap();
        }
        // This one fits as long as it can be replaced.
        changes.push(100, Logic(&[b'x'; 1024])).unwrap();
        assert!(changes.send(3).unwrap_err().ends_with("it has more than 100 changes."));
    }
}
