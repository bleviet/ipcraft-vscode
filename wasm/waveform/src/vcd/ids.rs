//! Finds the signal of an identifier, the short name of a variable in the changes.

use std::collections::HashMap;

use crate::hierarchy::Shape;
use crate::store::Store;

/// An identifier with the digits `!` to `~`, the first one the lowest, is a number. Simulators
/// count that way, so a table by this number has hardly any gaps. Others go to a map.
const DIGITS: u32 = 94;
/// Numbers of at most this many digits fit in 32 bits.
const MAX_DIGITS: usize = 4;
const MAX_TABLE: usize = 1 << 22;

const NONE: u32 = u32::MAX;
/// In `Ids::table`: the signal has one bit and no `also`, so its changes need no more checks.
const IS_BIT: u32 = 1 << 31;

/// What an identifier in a change means.
#[derive(Clone, Copy, Debug, PartialEq)]
pub enum Target {
    /// Number of a signal of one bit; `signals` has nothing more to say about it.
    Bit(u32),
    /// Index into `signals`.
    Any(u32),
    Undeclared,
}

pub struct StoredSignal {
    pub shape: Shape,
    /// The same identifier is declared with another width or type too: the next signal that gets
    /// its changes.
    pub also: Option<u32>,
}

pub struct Ids {
    table: Vec<u32>,
    others: HashMap<Box<[u8]>, u32>,
    /// By their number in `store`.
    pub signals: Vec<StoredSignal>,
    pub store: Store,
    /// Bytes of the longest identifier.
    pub longest: usize,
}

impl Ids {
    pub fn new() -> Self {
        Self {
            table: Vec::new(),
            others: HashMap::new(),
            signals: Vec::new(),
            store: Store::new(),
            longest: 0,
        }
    }

    /// The signal of an identifier in a declaration.
    pub fn declare(&mut self, id: &[u8], shape: Shape) -> u32 {
        self.longest = self.longest.max(id.len());
        let first = match self.find(id) {
            Target::Bit(signal) | Target::Any(signal) => Some(signal),
            Target::Undeclared => None,
        };
        let mut last = first;
        while let Some(signal) = last {
            if self.signals[signal as usize].shape == shape {
                return signal;
            }
            match self.signals[signal as usize].also {
                Some(also) => last = Some(also),
                None => break,
            }
        }
        let signal = self.store.add_signal(shape);
        self.signals.push(StoredSignal { shape, also: None });
        if let Some(last) = last {
            self.signals[last as usize].also = Some(signal);
        }
        let has_one_bit = first.is_none() && shape == Shape::Bits(1);
        let entry = first.unwrap_or(signal) | if has_one_bit { IS_BIT } else { 0 };
        let index = index(id);
        if index < MAX_TABLE {
            if index >= self.table.len() {
                self.table.resize(index + 1, NONE);
            }
            self.table[index] = entry;
        } else {
            self.others.insert(id.into(), entry);
        }
        signal
    }

    /// Reads the identifier in `data` from `start` to the next space, and returns its end. A
    /// space must follow.
    #[inline(always)]
    pub fn scan(&self, data: &[u8], start: usize) -> (usize, Target) {
        let mut number = Number::default();
        let mut end = start;
        while data[end] > b' ' {
            number.push(data[end]);
            end += 1;
        }
        let target = match self.table.get(number.index(end - start)) {
            Some(&entry) => target(entry),
            None => self.find_other(&data[start..end]),
        };
        (end, target)
    }

    fn find(&self, id: &[u8]) -> Target {
        self.table.get(index(id)).map_or_else(|| self.find_other(id), |&entry| target(entry))
    }

    #[cold]
    fn find_other(&self, id: &[u8]) -> Target {
        self.others.get(id).map_or(Target::Undeclared, |&entry| target(entry))
    }
}

/// Reads the number of an identifier.
struct Number {
    value: u32,
    unit: u32,
    has_other_chars: bool,
}

impl Default for Number {
    fn default() -> Self {
        Self { value: 0, unit: 1, has_other_chars: false }
    }
}

impl Number {
    #[inline(always)]
    fn push(&mut self, byte: u8) {
        let digit = byte.wrapping_sub(b'!') as u32;
        self.has_other_chars |= digit >= DIGITS;
        // Digits count from 1, so that `!` and `!!` differ. Too many of them wrap around.
        self.value = self.value.wrapping_add((digit + 1).wrapping_mul(self.unit));
        self.unit = self.unit.wrapping_mul(DIGITS);
    }

    /// Index into `Ids::table`, or `usize::MAX` if the identifier has no place there.
    #[inline(always)]
    fn index(self, length: usize) -> usize {
        if self.has_other_chars || length > MAX_DIGITS { usize::MAX } else { self.value as usize }
    }
}

fn index(id: &[u8]) -> usize {
    let mut number = Number::default();
    id.iter().for_each(|&byte| number.push(byte));
    number.index(id.len())
}

fn target(entry: u32) -> Target {
    match entry {
        NONE => Target::Undeclared,
        entry if entry & IS_BIT != 0 => Target::Bit(entry & !IS_BIT),
        entry => Target::Any(entry),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn finds_declared_identifiers_only() {
        let mut ids = Ids::new();
        let names = ["!", "!!", "~", "ab", "ba", "~~~", "zzzz", "clock_1", "\u{7f}", "a\u{e9}"];
        for (number, name) in names.iter().enumerate() {
            assert_eq!(ids.declare(name.as_bytes(), Shape::Bits(1)), number as u32);
            assert_eq!(ids.declare(name.as_bytes(), Shape::Bits(1)), number as u32);
        }
        let scan = |ids: &Ids, name: &str| {
            let data = format!("1{name} ");
            let (end, target) = ids.scan(data.as_bytes(), 1);
            assert_eq!(end, data.len() - 1);
            target
        };
        for (number, name) in names.iter().enumerate() {
            assert_eq!(scan(&ids, name), Target::Bit(number as u32));
        }
        for name in ["\"", "!!!", "~~", "zzz", "zzzzz", "clock_2", "!!!!!!!!!", "\u{e9}", ""] {
            assert_eq!(scan(&ids, name), Target::Undeclared, "{name}");
        }
        assert_eq!(ids.longest, 7);
    }

    #[test]
    fn keeps_other_shapes_of_an_identifier_apart() {
        let mut ids = Ids::new();
        let shapes = [Shape::Bits(1), Shape::Bits(4), Shape::Event, Shape::Bits(4)];
        assert_eq!(shapes.map(|shape| ids.declare(b"!", shape)), [0, 1, 2, 1]);
        assert_eq!(ids.scan(b"! ", 0), (1, Target::Any(0)));
        let also: Vec<_> = ids.signals.iter().map(|signal| signal.also).collect();
        assert_eq!(also, [Some(1), Some(2), None]);
    }
}
