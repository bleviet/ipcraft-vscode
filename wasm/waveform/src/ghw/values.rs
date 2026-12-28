//! The values of a GHW file: a snapshot and cycles.

use super::input::{signed, unsigned, Failure, Input, AHEAD};
use super::types::Coding;
use crate::changes::Value;
use crate::store::Store;

/// The states of a `std_ulogic` by their position, as characters of the contract.
const STATES: [u8; 9] = *b"ux01zwlh-";

/// Reads the sections with values up to the end of the file, or up to `limit`. The numbers of the
/// signals in the store are those in the file less one.
///
/// If the file ends inside a time step, the second result is where that step starts: read again
/// with this limit. The store has a part of the step already and cannot give it back.
pub fn read(
    input: &mut Input,
    codings: &[Coding],
    limit: u64,
) -> Result<(Store, Option<u64>), Failure> {
    let mut store = Store::new();
    for coding in codings {
        store.add_signal(coding.shape());
    }
    let mut values = Values { input, codings, store, limit, has_snapshot: false, step: None };
    match values.read_sections() {
        Err(Failure::End) if values.has_snapshot => {}
        result => result?,
    }
    Ok((values.store, values.step))
}

struct Values<'a> {
    input: &'a mut Input,
    codings: &'a [Coding],
    store: Store,
    limit: u64,
    /// The first snapshot is complete, so each signal has a value.
    has_snapshot: bool,
    /// Where the step starts that is being read.
    step: Option<u64>,
}

impl Values<'_> {
    /// GHDL writes one snapshot and at most one section of cycles. No file with more has been seen.
    fn read_sections(&mut self) -> Result<(), Failure> {
        self.expect(b"EOH\0")?;
        self.expect(b"SNP\0")?;
        self.read_snapshot()?;
        self.expect(b"ESN\0")?;
        match &self.input.tag()? {
            b"CYC\0" => self.read_cycles()?,
            // The run ended in its first time step.
            b"DIR\0" => return Ok(()),
            _ => return Err(self.input.damaged("the section CYC should be here")),
        }
        if self.input.position() < self.limit {
            self.expect(b"ECY\0")?;
            self.expect(b"DIR\0")?;
        }
        Ok(())
    }

    fn expect(&mut self, name: &[u8; 4]) -> Result<(), Failure> {
        if self.input.tag()? != *name {
            let name = String::from_utf8_lossy(&name[..3]);
            return Err(self.input.damaged(&format!("the section {name} should be here")));
        }
        Ok(())
    }

    /// The value of each signal at one time.
    fn read_snapshot(&mut self) -> Result<(), Failure> {
        self.step = Some(self.input.position() - 4);
        self.input.i32()?;
        let time = self.input.i64()?;
        let index = self.add_time(time)?;
        for signal in 0..self.codings.len() {
            let mut at = 0;
            let value = decode(self.input.ahead(), &mut at, self.codings[signal]);
            self.input.skip(at)?;
            self.append(signal as u32, index, value)?;
        }
        self.has_snapshot = true;
        self.step = None;
        Ok(())
    }

    /// The changes from one time step to the next.
    fn read_cycles(&mut self) -> Result<(), Failure> {
        let mut time = self.input.i64()?;
        while self.input.position() < self.limit {
            self.step = Some(self.input.position());
            let index = self.add_time(time)?;
            self.read_changes(index)?;
            self.step = None;
            let distance = self.input.signed()?;
            if distance < 0 {
                break;
            }
            time = time.saturating_add(distance);
        }
        Ok(())
    }

    fn add_time(&mut self, time: i64) -> Result<u32, Failure> {
        match u64::try_from(time) {
            Ok(time) if self.store.last_time().is_none_or(|last| last <= time) => {
                Ok(self.store.add_time(time)?)
            }
            _ => Err(self.input.damaged("its times go backwards")),
        }
    }

    /// The changes of one time step.
    // Not inlined: WebAssembly engines start with slow code and change to fast code only when a
    // function is called again, never inside of a loop that runs.
    #[inline(never)]
    fn read_changes(&mut self, time: u32) -> Result<(), Failure> {
        // Signals with their numbers from 1; each is the distance to the one before.
        let mut signal = 0u64;
        loop {
            let bytes = self.input.ahead();
            let mut at = 0;
            let distance = unsigned(bytes, &mut at);
            if distance == 0 {
                return self.input.skip(at);
            }
            signal = signal.saturating_add(distance);
            let Some(&coding) = self.codings.get((signal - 1) as usize) else {
                self.input.skip(at)?;
                return Err(self.input.damaged("a signal changes that is not declared"));
            };
            let value = decode(bytes, &mut at, coding);
            self.input.skip(at)?;
            // By far the most frequent case.
            if let Decoded::Bit(state) = value {
                self.store.append_bit((signal - 1) as u32, time, state)?;
            } else {
                self.append((signal - 1) as u32, time, value)?;
            }
        }
    }

    fn append(&mut self, signal: u32, time: u32, value: Decoded) -> Result<(), Failure> {
        match value {
            Decoded::Bit(state) => self.store.append_bit(signal, time, state)?,
            Decoded::Byte(value) => self.store.append(signal, time, Value::Binary(&[value]))?,
            Decoded::I32(value) => {
                self.store.append(signal, time, Value::Binary(&value.to_be_bytes()))?
            }
            Decoded::I64(value) => {
                self.store.append(signal, time, Value::Binary(&value.to_be_bytes()))?
            }
            Decoded::F64(mut bytes) => {
                if self.input.is_big_endian {
                    bytes.reverse();
                }
                self.store.append(signal, time, Value::Real(f64::from_le_bytes(bytes)))?
            }
            Decoded::Wrong => return Err(self.wrong_value()),
        }
        Ok(())
    }

    #[cold]
    fn wrong_value(&self) -> Failure {
        self.input.damaged("a signal has a value that its type does not have")
    }
}

enum Decoded {
    /// A character of the contract.
    Bit(u8),
    /// The position of a literal.
    Byte(u8),
    I32(i32),
    I64(i64),
    /// As in the file.
    F64([u8; 8]),
    /// A value that the type does not have.
    Wrong,
}

/// The value at `at`, which moves behind it.
#[inline]
fn decode(bytes: &[u8; AHEAD], at: &mut usize, coding: Coding) -> Decoded {
    match coding {
        Coding::Logic | Coding::Enum { .. } => {
            let value = bytes[*at % AHEAD];
            *at += 1;
            match coding {
                Coding::Logic if value < 9 => Decoded::Bit(STATES[value as usize]),
                Coding::Enum { last } if value > last => Decoded::Wrong,
                Coding::Enum { last: 0 | 1 } => Decoded::Bit(b'0' | value),
                Coding::Enum { .. } => Decoded::Byte(value),
                _ => Decoded::Wrong,
            }
        }
        Coding::I32 => i32::try_from(signed(bytes, at)).map_or(Decoded::Wrong, Decoded::I32),
        Coding::I64 => Decoded::I64(signed(bytes, at)),
        Coding::F64 => {
            let start = *at % (AHEAD - 8);
            *at += 8;
            Decoded::F64(bytes[start..start + 8].try_into().unwrap())
        }
    }
}
