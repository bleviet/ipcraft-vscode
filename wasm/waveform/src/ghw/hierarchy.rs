//! The scopes and signals of a GHW file.

use std::collections::BTreeSet;

use super::input::{Failure, Input};
use super::names::Names;
use super::types::{Coding, Form, Type, Types};
use crate::hierarchy::{Hierarchy, Part, Parts, Shape, Var};

/// Of empty arrays and records there can be more in a type than the file is long.
const MAX_EMPTY_PARTS: u64 = 1 << 20;

/// Reads the section `HIE` after its name and adds what it has to `hierarchy`. Returns the scalar
/// signals of the file: signal number 1 comes first.
pub fn read(
    input: &mut Input,
    names: &Names,
    types: &Types,
    hierarchy: &mut Hierarchy,
) -> Result<Vec<Coding>, Failure> {
    input.i32()?;
    let _scopes = input.i32()?;
    let _declarations = input.i32()?;
    let _signals = input.i32()?;
    let mut signals = Signals { names, hierarchy, codings: Vec::new() };
    let mut empty_parts = 0u64;
    loop {
        let kind = input.byte()?;
        match kind {
            0 => return Ok(signals.codings),
            // Block, generate with if, instance, package.
            3 | 4 | 6 | 7 => {
                let name = names.read_number(input)?;
                signals.hierarchy.open_scope(names.get(name));
            }
            5 => {
                let name = names.read_number(input)?;
                let index = read_index(input, types)?;
                let index = format!("({index})");
                signals.hierarchy.open_scope(&[names.get(name), index.as_bytes()].concat());
            }
            // A process has neither signals nor an end.
            13 => {
                names.read_number(input)?;
            }
            15 => {
                if !signals.hierarchy.close_scope() {
                    return Err(input.damaged("a scope ends that has no start"));
                }
            }
            // A signal, or a port: in, out, inout, buffer, linkage.
            16..=21 => {
                let name = names.get(names.read_number(input)?);
                let signal_type = types.read_number(input)?;
                if signal_type.is_open {
                    let name = String::from_utf8_lossy(name);
                    let what = format!("the signal \"{name}\" has a type without bounds");
                    return Err(input.damaged(&what));
                }
                let known = signals.codings.len() as u32;
                let count = signal_type.size;
                let Some(elements) = read_elements(input, names, types, count, known)? else {
                    continue;
                };
                let parts = empty_parts.saturating_add(signal_type.empty_parts);
                if parts > MAX_EMPTY_PARTS {
                    // Random bounds, too, if there is nothing else in it.
                    if count == 0 {
                        continue;
                    }
                    return Err(input.damaged("it has too many empty arrays"));
                }
                empty_parts = parts;
                signals.declare(name, signal_type, &elements);
            }
            _ => {
                return Err(input.damaged(&format!("its hierarchy has an unknown entry ({kind})")));
            }
        }
    }
}

/// The index of a generate loop: its type, then the value.
fn read_index(input: &mut Input, types: &Types) -> Result<i64, Failure> {
    match types.read_number(input)?.form {
        Form::Scalar { coding: Coding::Logic | Coding::Enum { .. }, .. } => {
            Ok(input.byte()?.into())
        }
        Form::Scalar { coding: Coding::I32 | Coding::I64, .. } => input.signed(),
        _ => Err(input.damaged("the index of a generate loop has a wrong type")),
    }
}

/// The scalars of a signal, counted from 0. `known` is how many there have been before.
///
/// Returns `None` and reads nothing if there are none, though `count` says so: when the type in the
/// declaration of a port has some bounds and lacks others, GHDL writes bounds at random and no
/// numbers. Then the next entries are here. Small numbers can look like entries, too, so these are
/// numbers if they are possible: new ones are the next, none repeats, and entries follow. Numbers
/// that repeat occur as well, when GHDL mixes up fields (see the module), but do not look like
/// entries for long.
fn read_elements(
    input: &mut Input,
    names: &Names,
    types: &Types,
    count: u64,
    known: u32,
) -> Result<Option<Vec<u32>>, Failure> {
    let start = input.position();
    let may_be_entries = has_entries(input, names, types)?;
    let mut elements = Vec::new();
    let mut seen = BTreeSet::new();
    let mut next = known;
    for _ in 0..count {
        let element = input.unsigned()?.wrapping_sub(1);
        // Stops at the first number that repeats. The kinds of entries do so after a few entries,
        // so a file with many such ports is not read again and again.
        if element > next || may_be_entries && !seen.insert(element) {
            input.go_to(start);
            return Ok(None);
        }
        next += (element == next) as u32;
        elements.push(element);
    }
    if may_be_entries && !has_entries(input, names, types)? {
        input.go_to(start);
        return Ok(None);
    }
    Ok(Some(elements))
}

/// Whether the next entries can be read, up to the first signal, but not more than four. Checks the
/// kind of each, that its name and type exist, and the index of a generate loop. Stays here.
fn has_entries(input: &mut Input, names: &Names, types: &Types) -> Result<bool, Failure> {
    let start = input.position();
    let result = skip_entries(input, names, types);
    input.go_to(start);
    match result {
        Err(Failure::End) => Err(Failure::End),
        _ => Ok(result.is_ok()),
    }
}

fn skip_entries(input: &mut Input, names: &Names, types: &Types) -> Result<(), Failure> {
    for _ in 0..4 {
        let kind = input.byte()?;
        match kind {
            0 => return Ok(()),
            15 => continue,
            3..=7 | 13 | 16..=21 => names.read_number(input)?,
            _ => return Err(input.damaged("this is no entry")),
        };
        if kind == 5 {
            read_index(input, types)?;
        } else if kind >= 16 {
            types.read_number(input)?;
            return Ok(());
        }
    }
    Ok(())
}

struct Signals<'a> {
    names: &'a Names,
    hierarchy: &'a mut Hierarchy,
    codings: Vec<Coding>,
}

impl Signals<'_> {
    /// Adds a signal with its elements in the current scope. `elements` are the scalars of the type
    /// in order.
    ///
    /// Leaves out those that have another type already. GHDL mixes up the fields of some records
    /// with subtypes of unbounded records in them, and connects ports to the wrong ones.
    fn declare(&mut self, name: &[u8], signal_type: &Type, elements: &[u32]) {
        match &signal_type.form {
            &Form::Scalar { coding, enum_id } => {
                if self.set_coding(elements, coding) {
                    self.hierarchy.add_var(Var {
                        name,
                        shape: coding.shape(),
                        parts: Parts::One(elements[0]),
                        range: None,
                        enum_id,
                    });
                }
            }
            &Form::Array { range, ref element, .. } if element.is_bit() => {
                let &Form::Scalar { coding, .. } = &element.form else { unreachable!() };
                // An empty vector has nothing to show.
                if self.set_coding(elements, coding) && !elements.is_empty() {
                    self.hierarchy.add_var(Var {
                        name,
                        shape: Shape::Bits(elements.len() as u32),
                        parts: vector_parts(elements),
                        range: Some(range),
                        enum_id: None,
                    });
                }
            }
            Form::Array { range: (left, right), length, element } => {
                self.hierarchy.open_scope(name);
                let mut rest = elements;
                for offset in 0..*length as i64 {
                    let index = if left <= right { left + offset } else { left - offset };
                    let (first, others) = rest.split_at(element.size as usize);
                    self.declare(format!("[{index}]").as_bytes(), element, first);
                    rest = others;
                }
                let _ = self.hierarchy.close_scope();
            }
            Form::Record(fields) => {
                self.hierarchy.open_scope(name);
                let mut rest = elements;
                for (name, field) in fields {
                    let (first, others) = rest.split_at(field.size as usize);
                    self.declare(self.names.get(*name), field, first);
                    rest = others;
                }
                let _ = self.hierarchy.close_scope();
            }
            Form::OpenArray { .. } => unreachable!("the signal has bounds"),
        }
    }

    /// Returns false if one of the scalars has another coding already.
    fn set_coding(&mut self, elements: &[u32], coding: Coding) -> bool {
        let mut fits = true;
        for &element in elements {
            if element as usize == self.codings.len() {
                self.codings.push(coding);
            }
            fits &= self.codings[element as usize] == coding;
        }
        fits
    }
}

/// Usually neighbors: a port that is connected to a part of a vector has some of its numbers. When
/// the simulator writes only selected signals, a vector can have its numbers in any order.
fn vector_parts(elements: &[u32]) -> Parts {
    let first = elements[0];
    if let [number] = *elements {
        Parts::One(number)
    } else if (first..).zip(elements).all(|(expected, &number)| number == expected) {
        Parts::Run { first, count: elements.len() as u32 }
    } else {
        Parts::List(elements.iter().map(|&signal| Part { signal, width: 1 }).collect())
    }
}
