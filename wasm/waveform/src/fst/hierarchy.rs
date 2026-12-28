//! Reads the blocks with the signals and their names.

use std::collections::HashMap;

use super::bytes::Bytes;
use super::damaged;
use super::file::{to_length, Blocks, Packing, Source, Zipped};
use super::unpack::lz4;
use crate::hierarchy::{EnumId, Hierarchy, Parts, Shape, Var};
use crate::host::{self, Compression};
use crate::names::split_name;

/// How the values of a stored signal are written.
#[derive(Clone, Copy, Debug, PartialEq)]
pub enum Encoding {
    /// Characters or bits.
    Bits(u32),
    Real,
    /// Each value has its own length.
    Variable,
}

impl Encoding {
    /// The bytes of the signal among the first values of a block.
    pub fn first_value_length(self) -> usize {
        match self {
            Self::Bits(width) => width as usize,
            Self::Real => 8,
            Self::Variable => 0,
        }
    }
}

/// The type of a scope that Verilator opens for an unpacked array and for its outer indices. The
/// `fstapi` of Verilator 5.032 does not have it, but a file of a later version does. The elements
/// repeat the names: `a[4][2] [7:0]` is in the scope `[4]` of the scope `a`.
const ARRAY: u8 = 22;

const EVENT: u8 = 0;
/// Of an extended VCD file: for each bit a state and two strengths.
const PORT: u8 = 18;
const STRING: u8 = 21;
const LAST_VAR_TYPE: u8 = 29;

/// The stored signals in the order of their numbers.
pub fn read_encodings(source: &mut Source, blocks: &Blocks) -> Result<Vec<Encoding>, String> {
    // A file without signals has no such block.
    let Some(block) = blocks.geometry else {
        return Ok(Vec::new());
    };
    let wrong = || damaged("its list of signal widths is wrong");
    let place = block.skip(16).ok_or_else(wrong)?;
    let size = source.size();
    let start = source.read_up_to(block.offset, 16)?;
    let mut start = Bytes::new(&start);
    let (unpacked, count) = (start.u64().ok_or_else(wrong)?, start.u64().ok_or_else(wrong)?);
    let data = Zipped { place, unpacked }.read(source)?;
    let mut data = Bytes::new(&data);
    let mut encodings = Vec::new();
    let mut total: u64 = 0;
    for _ in 0..count {
        encodings.push(match data.varint().map(u32::try_from).ok_or_else(wrong)? {
            Ok(0) => Encoding::Real,
            Ok(u32::MAX) => Encoding::Variable,
            Ok(width) => {
                total += u64::from(width);
                Encoding::Bits(width)
            }
            Err(_) => return Err(wrong()),
        });
    }
    // Memory depends on the widths. The first values have a character for each bit, and zlib packs
    // at most 1032 bytes into one.
    if total / 1032 > size { Err(wrong()) } else { Ok(encodings) }
}

pub fn read_hierarchy(
    source: &mut Source,
    blocks: &Blocks,
    encodings: &[Encoding],
) -> Result<Hierarchy, String> {
    let data = unpack(source, blocks)?;
    let mut entries = Entries {
        data: Bytes::new(&data),
        encodings,
        hierarchy: Hierarchy::new(true),
        arrays: Vec::new(),
        signal_count: 0,
        enums: HashMap::new(),
        next_enum: None,
    };
    while !entries.data.is_empty() {
        entries.read_one().ok_or_else(|| damaged("its list of signals is wrong"))?;
    }
    Ok(entries.hierarchy)
}

fn unpack(source: &mut Source, blocks: &Blocks) -> Result<Vec<u8>, String> {
    let (packing, block) = &blocks.hierarchy;
    let wrong = || damaged("its list of signals is wrong");
    let block = source.read(*block)?;
    let mut data = Bytes::new(&block);
    let length = to_length(data.u64().ok_or_else(wrong)?);
    match packing {
        Packing::Gzip => host::decompress(Compression::Gzip, data.rest(), length),
        Packing::Lz4 => lz4(data.rest(), length),
        Packing::Lz4Lz4 => {
            let once = to_length(data.varint().ok_or_else(wrong)?);
            let once = lz4(data.rest(), once)?;
            lz4(&once, length)
        }
    }
}

struct Entries<'a> {
    data: Bytes<'a>,
    encodings: &'a [Encoding],
    hierarchy: Hierarchy,
    /// Scopes of arrays that are not open in `hierarchy`, outermost first: names of elements have
    /// them already.
    arrays: Vec<&'a [u8]>,
    /// Variables so far that are not aliases. Each has the next stored signal.
    signal_count: usize,
    /// By the number that the file gives them.
    enums: HashMap<u64, EnumId>,
    /// For the next variable.
    next_enum: Option<EnumId>,
}

impl Entries<'_> {
    fn read_one(&mut self) -> Option<()> {
        match self.data.byte()? {
            254 => {
                let scope_type = self.data.byte()?;
                let name = self.data.text()?;
                let _component = self.data.text()?;
                if scope_type == ARRAY {
                    self.arrays.push(name);
                } else {
                    self.open_arrays();
                    self.hierarchy.open_scope(name);
                }
            }
            255 => {
                if self.arrays.pop().is_none() && !self.hierarchy.close_scope() {
                    return None;
                }
            }
            252 => {
                let kind = [self.data.byte()?, self.data.byte()?];
                let text = self.data.text()?;
                let number = self.data.varint()?;
                if kind == [0, 7] {
                    self.read_enum(text, number);
                }
            }
            253 => {}
            var_type @ 0..=LAST_VAR_TYPE => self.read_var(var_type)?,
            _ => return None,
        }
        Some(())
    }

    /// For what does not repeat their names, such as the scope of an element with fields.
    fn open_arrays(&mut self) {
        self.arrays.drain(..).for_each(|name| self.hierarchy.open_scope(name));
    }

    /// With a text it declares an enumeration, without one the next variable is of that type.
    fn read_enum(&mut self, text: &[u8], number: u64) {
        if text.is_empty() {
            self.next_enum = self.enums.get(&number).copied();
        } else if let Some((name, labels)) = parse_enum(text) {
            let labels = labels.iter().map(|(bits, literal)| (&bits[..], &literal[..]));
            self.enums.insert(number, self.hierarchy.add_enum(name, labels));
        }
    }

    fn read_var(&mut self, var_type: u8) -> Option<()> {
        let _direction = self.data.byte()?;
        let text = self.data.text()?;
        let mut width = u32::try_from(self.data.varint()?).ok()?;
        if var_type == PORT {
            width = width.checked_sub(2)? / 3;
        }
        let alias = usize::try_from(self.data.varint()?).ok()?;
        let signal = if alias == 0 {
            self.signal_count += 1;
            self.signal_count - 1
        } else {
            alias - 1
        };
        let shape = match (*self.encodings.get(signal)?, var_type) {
            (_, EVENT) => Shape::Event,
            (Encoding::Real, _) => Shape::Real,
            (Encoding::Variable, STRING) => Shape::String,
            // A vector without bits.
            (Encoding::Variable, _) => Shape::Bits(0),
            (Encoding::Bits(2..), PORT) => Shape::String,
            (Encoding::Bits(width), _) => Shape::Bits(width),
        };
        let name = split_name(text, width);
        let mut path = name.scopes.iter().chain([&name.name]);
        if !self.arrays.iter().all(|array| path.next() == Some(array)) {
            self.open_arrays();
        }
        for scope in &name.scopes {
            self.hierarchy.open_scope(scope);
        }
        self.hierarchy.add_var(Var {
            name: name.name,
            shape,
            parts: Parts::One(signal as u32),
            range: name.range,
            enum_id: self.next_enum.take(),
        });
        for _ in &name.scopes {
            assert!(self.hierarchy.close_scope());
        }
        Some(())
    }
}

/// `name count literal... value...`, where the literals and values are escaped.
#[allow(clippy::type_complexity)]
fn parse_enum(text: &[u8]) -> Option<(&[u8], Vec<(Vec<u8>, Vec<u8>)>)> {
    let words: Vec<&[u8]> = text.split(|&byte| byte == b' ').collect();
    // The name may have spaces itself.
    let count_at = (1..words.len()).find(|&at| {
        let count = (words.len() - at - 1) / 2;
        words[at] == count.to_string().as_bytes() && words.len() == at + 1 + 2 * count
    })?;
    let name_length = words[..count_at].iter().map(|word| word.len() + 1).sum::<usize>() - 1;
    let (literals, values) = words[count_at + 1..].split_at((words.len() - count_at - 1) / 2);
    let labels = values.iter().zip(literals);
    let labels = labels.map(|(bits, literal)| (unescape(bits), unescape(literal)));
    Some((&text[..name_length], labels.collect()))
}

/// Undoes the escapes of C.
fn unescape(text: &[u8]) -> Vec<u8> {
    let mut out = Vec::with_capacity(text.len());
    let mut rest = text;
    while let Some((&byte, after)) = rest.split_first() {
        rest = after;
        if byte != b'\\' || rest.is_empty() {
            out.push(byte);
            continue;
        }
        let number = |digits: Option<&[u8]>, radix| {
            let digits = std::str::from_utf8(digits?).ok()?;
            // `from_str_radix` takes a sign too.
            let digits = Some(digits).filter(|digits| !digits.starts_with('+'))?;
            u32::from_str_radix(digits, radix).ok().map(|number| number as u8)
        };
        let (value, length) = if let Some(value) = number(rest.get(..3), 8) {
            (value, 3)
        } else if let Some(value) = number(rest.get(1..3), 16).filter(|_| rest[0] == b'x') {
            (value, 3)
        } else {
            let value = match rest[0] {
                b'a' => 7,
                b'b' => 8,
                b't' => b'\t',
                b'n' => b'\n',
                b'v' => 11,
                b'f' => 12,
                b'r' => b'\r',
                other => other,
            };
            (value, 1)
        };
        out.push(value);
        rest = &rest[length..];
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_enumerations() {
        let parse = |text: &str| {
            parse_enum(text.as_bytes()).map(|(name, labels)| {
                let text = |bytes: &[u8]| String::from_utf8_lossy(bytes).into_owned();
                let labels = labels.iter().map(|(bits, literal)| text(bits) + "=" + &text(literal));
                (text(name), labels.collect::<Vec<_>>().join(" "))
            })
        };
        let some = |name: &str, labels: &str| Some((name.into(), labels.into()));
        assert_eq!(parse("p::e_t 2 A B 00 01"), some("p::e_t", "00=A 01=B"));
        assert_eq!(parse("c#(1, 2)::e 1 \\'0\\' 0"), some("c#(1, 2)::e", "0='0'"));
        assert_eq!(parse("e 1 a\\040\\x62\\n\\\\\\377 1"), some("e", "1=a b\n\\\u{fffd}"));
        assert_eq!(parse("e 0"), some("e", ""));
        assert_eq!(parse("e 2 A B 00"), None);
        assert_eq!(parse("e"), None);
        assert_eq!(unescape(b"\\"), b"\\");
        assert_eq!(unescape(b"\\x4"), b"x4");
    }
}
