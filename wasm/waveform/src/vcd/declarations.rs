//! The part of the file up to `$enddefinitions`: scopes, variables, the time scale.

use std::collections::HashMap;

use super::ids::Ids;
use super::input::{quote, skip_space, word_end, Failure, Input};
use crate::hierarchy::{EnumId, Hierarchy, Parts, Shape, Timescale, Var};
use crate::names::{split_name, VarName};

/// A command that declares something is not longer than this.
const MAX_COMMAND_BYTES: usize = 1 << 20;
/// Wider vectors would take much memory for a few bytes of the file: `bx` is a whole value.
const MAX_WIDTH: u32 = 1 << 24;

pub struct Declared {
    pub hierarchy: Hierarchy,
    pub timescale: Option<Timescale>,
}

/// Leaves the input at the first change. The declarations may lack their `$enddefinitions` when
/// changes follow.
pub fn read(input: &mut Input) -> Result<(Declared, Ids), Failure> {
    let mut reader = Declarations {
        declared: Declared { hierarchy: Hierarchy::new(true), timescale: None },
        ids: Ids::new(),
        enums: HashMap::new(),
        next_enum: None,
    };
    loop {
        let (start, end) = next_word(input)?;
        let word = &input.data()[start..end];
        if word[0] != b'$' || word.starts_with(b"$dump") {
            return Ok((reader.declared, reader.ids));
        }
        match word {
            b"$enddefinitions" => {
                input.position = end;
                return Ok((reader.declared, reader.ids));
            }
            b"$timescale" | b"$scope" | b"$upscope" | b"$var" | b"$attrbegin" => {
                let end = command_end(input)?;
                let start = input.position;
                reader
                    .read_command(&input.data()[start..end])
                    .map_err(|message| Failure::At(start, message))?;
                input.position = end;
            }
            b"$end" => input.position = end,
            _ => skip_command(input)?,
        }
    }
}

/// Finds a whole word and leaves the input at its start.
fn next_word(input: &mut Input) -> Result<(usize, usize), Failure> {
    loop {
        input.position = skip_space(input.data(), input.position);
        let end = word_end(input.data(), input.position);
        if end < input.data().len() - 1 || (input.is_last && end > input.position) {
            return Ok((input.position, end));
        }
        read_more(input)?;
    }
}

fn read_more(input: &mut Input) -> Result<(), Failure> {
    if input.is_last {
        return Err(Failure::General("The file ends inside its declarations.".into()));
    }
    Ok(input.read_more()?)
}

/// The end of the command at the position of the input, after its `$end`. Some files have no
/// space before it.
fn command_end(input: &mut Input) -> Result<usize, Failure> {
    loop {
        let data = input.data();
        let mut end = input.position;
        while end < data.len() - 1 {
            let start = skip_space(data, end);
            end = word_end(data, start);
            let is_whole = end < data.len() - 1 || input.is_last;
            if is_whole && data[start..end].ends_with(b"$end") {
                return Ok(end);
            }
        }
        if data.len() - input.position > MAX_COMMAND_BYTES {
            return Err(Failure::At(input.position, "a command has no $end.".into()));
        }
        read_more(input)?;
    }
}

/// Goes behind the next `$end`; the text before it may have any length.
fn skip_command(input: &mut Input) -> Result<(), Failure> {
    loop {
        let (start, end) = next_word(input)?;
        input.position = end;
        if input.data()[start..end].ends_with(b"$end") {
            return Ok(());
        }
    }
}

struct Declarations {
    declared: Declared,
    ids: Ids,
    /// By the number in the attribute that declares them.
    enums: HashMap<Vec<u8>, EnumId>,
    /// For the next variable.
    next_enum: Option<EnumId>,
}

impl Declarations {
    /// `text` goes from the name of the command to its `$end`.
    fn read_command(&mut self, text: &[u8]) -> Result<(), String> {
        let mut rest = &text[..text.len() - b"$end".len()];
        let hierarchy = &mut self.declared.hierarchy;
        match take_word(&mut rest) {
            b"$timescale" => {
                let text = rest.trim_ascii();
                if !text.is_empty() {
                    let timescale = parse_timescale(text);
                    let message = || format!("{} is not a time scale.", quote(text));
                    self.declared.timescale = Some(timescale.ok_or_else(message)?);
                }
            }
            b"$scope" => {
                take_word(&mut rest);
                hierarchy.open_scope(take_word(&mut rest));
            }
            b"$upscope" => {
                if !hierarchy.close_scope() {
                    return Err("$upscope without a scope to leave.".into());
                }
            }
            b"$var" => self.read_var(rest)?,
            _ => self.read_attribute(rest),
        }
        Ok(())
    }

    fn read_var(&mut self, mut rest: &[u8]) -> Result<(), String> {
        let kind = take_word(&mut rest);
        let width = take_word(&mut rest);
        let id = take_word(&mut rest);
        if rest.trim_ascii().is_empty() {
            return Err("a variable without a type, a width, an identifier or a name.".into());
        }
        if kind == b"port" && width.starts_with(b"[") {
            return Err(EXTENDED_VCD.into());
        }
        let width: u32 = std::str::from_utf8(width)
            .ok()
            .and_then(|width| width.parse().ok())
            .ok_or_else(|| format!("{} is not a width.", quote(width)))?;
        if width > MAX_WIDTH {
            return Err(format!("a vector of {width} bits is too wide to be shown."));
        }
        let shape = match kind {
            b"real" | b"realtime" | b"shortreal" | b"real_parameter" => Shape::Real,
            b"string" => Shape::String,
            b"event" => Shape::Event,
            _ if width == 0 => Shape::Event,
            _ => Shape::Bits(width),
        };
        let parts = Parts::One(self.ids.declare(id, shape));
        // The scope around an array may have its name. It can be a module, so both names stay.
        let VarName { scopes, name, range } = split_name(rest, width);
        let hierarchy = &mut self.declared.hierarchy;
        scopes.iter().for_each(|scope| hierarchy.open_scope(scope));
        hierarchy.add_var(Var { name, shape, parts, range, enum_id: self.next_enum.take() });
        scopes.iter().for_each(|_| assert!(hierarchy.close_scope()));
        Ok(())
    }

    /// GTKWave writes enumerations as attributes: `misc 07 state_t 2 idle run 0 1 5` declares
    /// number 5, and `misc 07 "" 5` says that the next variable has this type.
    fn read_attribute(&mut self, mut rest: &[u8]) {
        if take_word(&mut rest) != b"misc" || take_word(&mut rest) != b"07" {
            return;
        }
        let name = take_word(&mut rest);
        let words = std::iter::from_fn(|| Some(take_word(&mut rest)));
        let mut words: Vec<_> = words.take_while(|word| !word.is_empty()).collect();
        let Some(number) = words.pop() else { return };
        if words.is_empty() {
            self.next_enum = self.enums.get(number).copied();
            return;
        }
        // The number of literals, the literals, and as many values.
        let (literals, values) = words[1..].split_at((words.len() - 1) / 2);
        let labels = values.iter().copied().zip(literals.iter().copied());
        let id = self.declared.hierarchy.add_enum(name, labels);
        self.enums.insert(number.into(), id);
    }
}

pub const EXTENDED_VCD: &str =
    "this is an extended VCD file ($dumpports), which cannot be shown. Use $dumpvars.";

/// Takes the next word off the start of a text; empty if there is none.
fn take_word<'a>(text: &mut &'a [u8]) -> &'a [u8] {
    let is_space = |&byte: &u8| byte <= b' ';
    let start = text.iter().position(|byte| !is_space(byte)).unwrap_or(text.len());
    let length = text[start..].iter().position(is_space).unwrap_or(text.len() - start);
    let (word, rest) = text[start..].split_at(length);
    *text = rest;
    word
}

/// `10 ns`, `10ns` or `1.0 NS`.
fn parse_timescale(text: &[u8]) -> Option<Timescale> {
    let text = std::str::from_utf8(text).ok()?.to_ascii_lowercase();
    let (factor, unit) = text.split_at(text.find(|char: char| !matches!(char, '0'..='9' | '.'))?);
    let (factor, fraction) = factor.split_once('.').unwrap_or((factor, ""));
    if fraction.contains(|digit| digit != '0') {
        return None;
    }
    let exponent = match unit.trim_start() {
        "s" => 0,
        "ms" => -3,
        "us" => -6,
        "ns" => -9,
        "ps" => -12,
        "fs" => -15,
        "as" => -18,
        "zs" => -21,
        _ => return None,
    };
    Some(Timescale { factor: factor.parse().ok().filter(|&factor| factor > 0)?, exponent })
}
