//! The types of a GHW file, as far as the viewer needs them: which elements a signal has.
//!
//! Index types, bounds of scalar subtypes and names of array types have no use here, so a subtype
//! without bounds of its own is just another number for its base.

use std::rc::Rc;

use super::input::{Failure, Input};
use super::names::Names;
use super::time_step;
use crate::hierarchy::{EnumId, Hierarchy, Shape};

/// Keeps the recursion over the types of a damaged file within the stack.
const MAX_DEPTH: u32 = 64;

/// The literals that make an enumeration one bit of logic, whatever its name.
const STD_ULOGIC: [&[u8]; 9] =
    [b"'U'", b"'X'", b"'0'", b"'1'", b"'Z'", b"'W'", b"'L'", b"'H'", b"'-'"];
const BIT: [&[u8]; 2] = [b"'0'", b"'1'"];

/// How the file writes the values of a scalar.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Coding {
    /// A byte, the position in `STD_ULOGIC`.
    Logic,
    /// A byte, the position of a literal, at most `last`.
    Enum { last: u8 },
    /// Signed LEB128 numbers.
    I32,
    I64,
    /// Eight bytes.
    F64,
}

impl Coding {
    pub fn shape(self) -> Shape {
        match self {
            Coding::Logic => Shape::Bits(1),
            // One bit even for a single literal.
            Coding::Enum { last } => Shape::Bits((u8::BITS - last.leading_zeros()).max(1)),
            Coding::I32 => Shape::Bits(32),
            Coding::I64 => Shape::Bits(64),
            Coding::F64 => Shape::Real,
        }
    }
}

pub enum Form {
    /// Without `enum_id` and with a width of one, it is a bit.
    Scalar { coding: Coding, enum_id: Option<EnumId> },
    /// One dimension; its element is the next one, if the type has several.
    Array { range: (i64, i64), length: u64, element: Rc<Type> },
    /// An array that has no bounds yet.
    OpenArray { dimensions: u32, element: Rc<Type> },
    /// Names of the fields as numbers of strings.
    Record(Vec<(u32, Rc<Type>)>),
}

pub struct Type {
    pub form: Form,
    /// The scalars in a signal of this type. Large numbers are not exact.
    pub size: u64,
    /// The arrays and records in it that have no scalars, itself included.
    pub empty_parts: u64,
    /// The bounds of an array are missing somewhere. The sizes are meaningless then.
    pub is_open: bool,
    depth: u32,
}

impl Type {
    fn scalar(coding: Coding, enum_id: Option<EnumId>) -> Rc<Self> {
        let form = Form::Scalar { coding, enum_id };
        Rc::new(Self { form, size: 1, empty_parts: 0, is_open: false, depth: 0 })
    }

    fn array(range: Range, element: Rc<Type>) -> Rc<Self> {
        let size = range.length.saturating_mul(element.size);
        let inner = range.length.saturating_mul(element.empty_parts);
        Rc::new(Self {
            size,
            empty_parts: inner.saturating_add((size == 0) as u64),
            is_open: false,
            depth: element.depth + 1,
            form: Form::Array { range: range.bounds, length: range.length, element },
        })
    }

    fn record(fields: Vec<(u32, Rc<Type>)>) -> Rc<Self> {
        let sum = |of: fn(&Type) -> u64| {
            fields.iter().fold(0u64, |sum, (_, field)| sum.saturating_add(of(field)))
        };
        let size = sum(|field| field.size);
        Rc::new(Self {
            size,
            empty_parts: sum(|field| field.empty_parts).saturating_add((size == 0) as u64),
            is_open: fields.iter().any(|(_, field)| field.is_open),
            depth: fields.iter().map(|(_, field)| field.depth + 1).max().unwrap_or(0),
            form: Form::Record(fields),
        })
    }

    /// An array of such elements is a vector.
    pub fn is_bit(&self) -> bool {
        matches!(
            self.form,
            Form::Scalar { coding: Coding::Logic | Coding::Enum { last: 1 }, enum_id: None }
        )
    }
}

struct Range {
    bounds: (i64, i64),
    /// 0 when the bounds are the wrong way round.
    length: u64,
}

pub struct Types {
    /// The numbers in the file start at 1.
    types: Vec<Rc<Type>>,
    /// What each type `time` says, see `time_step`.
    step_exponents: Vec<i32>,
}

impl Types {
    /// Reads the section `TYP` after its name.
    pub fn read(
        input: &mut Input,
        names: &Names,
        hierarchy: &mut Hierarchy,
    ) -> Result<Self, Failure> {
        input.i32()?;
        let count = input.i32()?;
        let mut types = Self::none();
        for _ in 0..count {
            let new = types.read_type(input, names, hierarchy)?;
            if new.depth > MAX_DEPTH {
                return Err(input.damaged("a type is nested too deeply"));
            }
            types.types.push(new);
        }
        if input.byte()? != 0 {
            return Err(input.damaged("the list of types does not end where it should"));
        }
        Ok(types)
    }

    pub fn none() -> Self {
        Self { types: Vec::new(), step_exponents: Vec::new() }
    }

    /// The length of a time step as a power of ten in seconds, if the types say it.
    pub fn step_exponent(&self) -> Option<i32> {
        let first = *self.step_exponents.first()?;
        self.step_exponents.iter().all(|&exponent| exponent == first).then_some(first)
    }

    /// Reads the number of a type.
    pub fn read_number(&self, input: &mut Input) -> Result<&Rc<Type>, Failure> {
        let number = input.unsigned()? as usize;
        let place = number.wrapping_sub(1);
        self.types.get(place).ok_or_else(|| input.damaged("it has no type with this number"))
    }

    fn read_type(
        &mut self,
        input: &mut Input,
        names: &Names,
        hierarchy: &mut Hierarchy,
    ) -> Result<Rc<Type>, Failure> {
        let kind = input.byte()?;
        let name = names.read_number(input)?;
        Ok(match kind {
            22 | 23 => read_enum(input, names, name, hierarchy)?,
            25 => Type::scalar(Coding::I32, None),
            26 => Type::scalar(Coding::I64, None),
            27 => Type::scalar(Coding::F64, None),
            28 | 29 => {
                let mut units = Vec::new();
                for _ in 0..input.unsigned()? {
                    units.push((names.get(names.read_number(input)?), input.signed()?));
                }
                self.step_exponents.extend(time_step::exponent(names.get(name), &units));
                Type::scalar(if kind == 28 { Coding::I32 } else { Coding::I64 }, None)
            }
            31 => {
                let element = self.read_number(input)?.clone();
                let dimensions = input.unsigned()?;
                if dimensions == 0 || dimensions > MAX_DEPTH {
                    return Err(input.damaged("an array has a wrong number of dimensions"));
                }
                for _ in 0..dimensions {
                    self.read_number(input)?;
                }
                let depth = element.depth + dimensions;
                let form = Form::OpenArray { dimensions, element };
                Rc::new(Type { form, size: 0, empty_parts: 0, is_open: true, depth })
            }
            32 => {
                let mut fields = Vec::new();
                for _ in 0..input.unsigned()? {
                    fields.push((names.read_number(input)?, self.read_number(input)?.clone()));
                }
                Type::record(fields)
            }
            34 => {
                let base = self.read_number(input)?.clone();
                read_range(input)?;
                base
            }
            35 | 38 => {
                let base = self.read_number(input)?.clone();
                with_bounds(&base, input)?
            }
            37 | 39 => self.read_number(input)?.clone(),
            _ => {
                let name = String::from_utf8_lossy(names.get(name));
                return Err(Failure::Message(format!(
                    "The GHW file has the VHDL type \"{name}\", which is of a kind that the viewer \
                     cannot read ({kind}). Write an FST or VCD file instead."
                )));
            }
        })
    }
}

fn read_enum(
    input: &mut Input,
    names: &Names,
    name: u32,
    hierarchy: &mut Hierarchy,
) -> Result<Rc<Type>, Failure> {
    let count = input.unsigned()?;
    let Some(last) = count.checked_sub(1).and_then(|last| u8::try_from(last).ok()) else {
        return Err(input.damaged("an enumeration has a wrong number of literals"));
    };
    let mut literals = Vec::new();
    for _ in 0..count {
        literals.push(names.get(names.read_number(input)?));
    }
    let coding = Coding::Enum { last };
    if literals == STD_ULOGIC {
        return Ok(Type::scalar(Coding::Logic, None));
    }
    if literals == BIT {
        return Ok(Type::scalar(coding, None));
    }
    let width = if let Shape::Bits(width) = coding.shape() { width as usize } else { 1 };
    let bits: Vec<String> = (0..literals.len()).map(|value| format!("{value:0width$b}")).collect();
    let labels = bits.iter().map(String::as_bytes).zip(literals);
    Ok(Type::scalar(coding, Some(hierarchy.add_enum(names.get(name), labels))))
}

/// Reads the bounds that `base` lacks: those of an array with one range per dimension, then those
/// of its elements; for a record those of its fields.
fn with_bounds(base: &Rc<Type>, input: &mut Input) -> Result<Rc<Type>, Failure> {
    if !base.is_open {
        return Ok(base.clone());
    }
    match &base.form {
        Form::OpenArray { dimensions, element } => {
            let ranges =
                (0..*dimensions).map(|_| read_range(input)).collect::<Result<Vec<_>, _>>()?;
            let element = with_bounds(element, input)?;
            Ok(ranges.into_iter().rev().fold(element, |element, range| Type::array(range, element)))
        }
        Form::Record(fields) => {
            let fields = fields.iter().map(|(name, field)| Ok((*name, with_bounds(field, input)?)));
            Ok(Type::record(fields.collect::<Result<_, Failure>>()?))
        }
        Form::Scalar { .. } | Form::Array { .. } => unreachable!("these are never open"),
    }
}

/// A range starts with the kind of its bounds and, in the highest bit, its direction.
fn read_range(input: &mut Input) -> Result<Range, Failure> {
    let start = input.byte()?;
    let bounds = match start & 127 {
        22 | 23 => (input.byte()?.into(), input.byte()?.into()),
        25 | 26 | 28 | 29 => (input.signed()?, input.signed()?),
        27 => {
            input.f64()?;
            input.f64()?;
            (0, 0)
        }
        _ => return Err(input.damaged("a range has an unknown kind")),
    };
    let (low, high) = if start & 128 == 0 { bounds } else { (bounds.1, bounds.0) };
    let length = if low > high { 0 } else { high.abs_diff(low).saturating_add(1) };
    Ok(Range { bounds, length })
}
