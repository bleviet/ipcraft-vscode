//! The changes of a signal of the contract from its parts in a `Store`.

use std::cmp::Reverse;
use std::collections::binary_heap::{BinaryHeap, PeekMut};

use crate::bits;
use crate::changes::{Changes, Value};
use crate::hierarchy::{Part, Parts, Shape, Signal};
use crate::host;
use crate::store::{Cursor, Store};

/// Hands the changes of `signal` to the host under this id. The numbers of its parts are those of
/// the store. Bits without a value yet are `x`.
pub fn send(store: &Store, id: u32, signal: &Signal) -> Result<(), String> {
    let changes = match &signal.parts {
        &Parts::One(stored) => all_changes(store, stored)?,
        &Parts::Run { first, count } => {
            let parts = (first..first + count).map(|signal| Part { signal, width: 1 });
            merged_changes(store, parts, signal.shape)?
        }
        Parts::List(parts) => merged_changes(store, parts.iter().copied(), signal.shape)?,
    };
    changes.send(id)
}

/// The shape is that of the store: only there does a signal that was declared real become a string.
fn all_changes(store: &Store, stored: u32) -> Result<Changes, String> {
    let mut changes = Changes::new(store.shape(stored), store.change_count(stored) as usize);
    let mut cursor = store.changes(stored);
    while let Some(index) = cursor.advance() {
        changes.push(store.time(index), cursor.value())?;
    }
    Ok(changes)
}

struct Source<'a> {
    cursor: Cursor<'a>,
    /// Of the leftmost bit in the whole vector.
    offset: usize,
    width: usize,
}

/// Merges the changes of the parts by time. A heap has the next change of each part, so the work
/// for a change hardly depends on the number of parts.
fn merged_changes(
    store: &Store,
    parts: impl Iterator<Item = Part>,
    shape: Shape,
) -> Result<Changes, String> {
    let mut sources: Vec<Source> = Vec::new();
    // Time index and position in `sources`.
    let mut next = BinaryHeap::new();
    let mut offset = 0;
    let mut most_changes = 0;
    for Part { signal, width } in parts {
        let width = width as usize;
        let mut cursor = store.changes(signal);
        if let Some(index) = cursor.advance() {
            next.push(Reverse((index, sources.len())));
        }
        sources.push(Source { cursor, offset, width });
        offset += width;
        most_changes = most_changes.max(store.change_count(signal));
    }
    let mut vector = Vector::new(offset)?;
    let mut changes = Changes::new(shape, most_changes as usize);
    while let Some(&Reverse((index, _))) = next.peek() {
        while let Some(mut first) = next.peek_mut().filter(|first| first.0 .0 == index) {
            let Source { cursor, offset, width } = &mut sources[first.0 .1];
            vector.set(*offset, *width, cursor.value());
            match cursor.advance() {
                Some(index) => first.0 .0 = index,
                None => {
                    PeekMut::pop(first);
                }
            }
        }
        changes.push(store.time(index), vector.value())?;
    }
    Ok(changes)
}

/// A vector whose bits change one by one, always in both forms of a value.
struct Vector {
    chars: Vec<u8>,
    /// Bits that are neither 0 nor 1 are 0 here.
    packed: Vec<u8>,
    /// How many of `chars` are neither `0` nor `1`.
    others: usize,
}

impl Vector {
    fn new(width: usize) -> Result<Self, String> {
        let mut chars = host::zeroed(width)?;
        chars.fill(b'x');
        Ok(Self { chars, packed: host::zeroed(bits::packed_length(width))?, others: width })
    }

    /// Sets the bits of a part that starts at `offset` from the left.
    fn set(&mut self, offset: usize, width: usize, value: Value) {
        match value {
            Value::Binary(bytes) => {
                for bit in 0..width {
                    let byte = bytes.iter().rev().nth(bit / 8).copied().unwrap_or(0);
                    self.set_bit(offset + width - 1 - bit, b'0' | byte >> (bit % 8) & 1);
                }
            }
            Value::Logic(chars) => {
                for (position, &char) in chars.iter().enumerate() {
                    self.set_bit(offset + position, char);
                }
            }
            _ => panic!("a part of a vector has the value {value:?}"),
        }
    }

    fn set_bit(&mut self, position: usize, char: u8) {
        let is_other = |char: u8| (char & !1 != b'0') as usize;
        let before = std::mem::replace(&mut self.chars[position], char);
        self.others = self.others + is_other(char) - is_other(before);
        let bit = self.chars.len() - 1 - position;
        let byte = self.packed.len() - 1 - bit / 8;
        let mask = 1 << (bit % 8);
        if char == b'1' {
            self.packed[byte] |= mask;
        } else {
            self.packed[byte] &= !mask;
        }
    }

    fn value(&self) -> Value<'_> {
        if self.others == 0 { Value::Binary(&self.packed) } else { Value::Logic(&self.chars) }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::host::{take_results, Kind, SentSignal};

    fn result(store: &Store, parts: Parts, width: u32) -> SentSignal {
        send(store, 7, &Signal { shape: Shape::Bits(width), parts }).unwrap();
        take_results().pop().unwrap()
    }

    #[test]
    fn merges_bits_by_time() {
        let mut store = Store::new();
        let changes: [&[(u32, u8)]; 4] = [
            &[(0, b'1')],
            &[(0, b'0'), (2, b'1'), (2, b'0')],
            &[(1, b'0'), (3, b'z')],
            &[(1, b'1')],
        ];
        for time in [0, 10, 20, 30] {
            store.add_time(time).unwrap();
        }
        for list in changes {
            let signal = store.add_signal(Shape::Bits(1));
            for &(index, state) in list {
                store.append_bit(signal, index, state).unwrap();
            }
        }
        let all = result(&store, Parts::Run { first: 0, count: 4 }, 4);
        assert_eq!((all.id, all.kind, all.width), (7, Kind::Logic, 4));
        // The changes at 20 cancel each other out.
        assert_eq!(all.times, [0.0, 10.0, 30.0]);
        assert_eq!(all.values, b"10xx100110z1");
        let first = result(&store, Parts::Run { first: 0, count: 2 }, 2);
        assert_eq!((first.kind, first.times, first.values), (Kind::Binary, vec![0.0], vec![2]));
    }

    #[test]
    fn merges_vectors() {
        let mut store = Store::new();
        let (a, b) = (store.add_signal(Shape::Bits(9)), store.add_signal(Shape::Bits(3)));
        let index = store.add_time(5).unwrap();
        store.append(a, index, Value::Binary(&[1, 2])).unwrap();
        store.append(b, index, Value::Logic(b"0z1")).unwrap();
        let index = store.add_time(6).unwrap();
        store.append(a, index, Value::Binary(&[0, 3])).unwrap();
        let part = |signal, width| Part { signal, width };
        let sent = result(&store, Parts::List([part(b, 3), part(a, 9), part(b, 3)].into()), 15);
        assert_eq!(sent.times, [5.0, 6.0]);
        assert_eq!(sent.values, b"0z11000000100z10z10000000110z1");
    }
}
