//! Reads GHW files, the waveform format of GHDL.
//!
//! There is no document about the format. What follows was found with small designs, their bytes,
//! and the program `ghwdump`, for the files that GHDL 6.0.0-dev writes.
//!
//! # Numbers
//!
//! *Fixed* numbers have 4 or 8 bytes in the byte order of the header. All others are LEB128: seven
//! bits per byte, the lowest first, and the highest bit says that more follow; signed ones have
//! their sign in the last byte. Strings, types and signals are numbered from 1.
//!
//! # File
//!
//! `GHDLwave\n`, then the bytes 16 (length of this header), 0 and 1 (version), 1 (little-endian) or
//! 2 (big-endian; not seen in a real file), 4 and 1 (lengths of a word and of an offset), 0.
//! Sections follow, each with a name of four bytes:
//!
//! | Name | Content |
//! |---|---|
//! | `STR\0` | Fixed: 0, number of strings, sum of their lengths. The strings, see below. `EOS\0` |
//! | `TYP\0` | Fixed: 0, number of types. The types, 0 |
//! | `WKT\0` | Fixed: 0. Pairs of a byte and a type: 1 boolean, 2 bit, 3 std_ulogic. 0 |
//! | `HIE\0` | Fixed: 0, counts of scopes, declarations and signals. The entries, 0. `EOH\0` |
//! | `SNP\0` | Fixed: 0, time (8 bytes). The value of each signal in order. `ESN\0` |
//! | `CYC\0` | Fixed: time (8 bytes). The time steps, `ECY\0` |
//! | `DIR\0` | The positions of the sections, `EOD\0`; `TAI\0` with the position of `DIR` |
//!
//! GHDL writes them once and in this order. `CYC` and its `ECY` are missing when the run ends
//! before its first time step is complete, as with a failed assertion at time 0: `DIR` follows on
//! `ESN`. A run that is stopped from outside ends anywhere in `CYC`. When GHDL fails (it cannot
//! write an enumeration of more than 256 literals), `DIR` can follow on `STR`.
//!
//! A **string** is its characters in Latin-1, then a mark, a byte without the bits 0x60: 0 to 31,
//! or 128 to 159 if more marks follow. These are no characters of names and literals; VHDL writes
//! them as `nul` or `c128`. The low five bits of the marks, the lowest first, tell how many
//! characters the next string takes from the start of this one.
//!
//! # Types
//!
//! The kind (one byte), the name (0 if there is none), then:
//!
//! | Kind | Type | Content | Value |
//! |---|---|---|---|
//! | 22 | `bit` and `boolean` | As 23 | As 23 |
//! | 23 | Enumeration | Count, literals | One byte |
//! | 25, 26 | Integer of 32 or 64 bits | | Signed number |
//! | 27 | Floating point | | Fixed, 8 bytes |
//! | 28, 29 | Physical, 32 or 64 bits | Count; name, signed factor of each unit | Signed number |
//! | 31 | Array | Element, number of dimensions, type of each index | |
//! | 32 | Record | Count; name and type of each field | |
//! | 34 | Subtype of a scalar | Base, range | |
//! | 35 | Array with bounds | Base, bounds | |
//! | 37 | Array subtype that still lacks bounds | Base | |
//! | 38 | Record with bounds | Base; bounds if that lacks some | |
//! | 39 | Record subtype that still lacks bounds | Base | |
//!
//! A type comes after those that it uses. A **range** is the kind of its base, plus 128 for
//! `downto`, then the left and the right bound as values of that kind. It is empty when they are
//! the wrong way round.
//!
//! **Bounds**: of an array the range of each dimension, then the bounds of the element if that
//! lacks some; of a record the bounds of each field that lacks some. An array of kind 31 always
//! lacks its own, and its anonymous subtype is what a signal has. GHDL drops the known part when
//! only some bounds are given (kind 37), and repeats it where the rest is given.
//!
//! So a kind 38 without bounds is only another name: `subtype axis_t is bus_t`. Resolved subtypes
//! look like plain ones.
//!
//! The kinds 24, 30, 33 and 36 are unknown to `ghwdump`, too.
//!
//! # Hierarchy
//!
//! Each entry is a kind (one byte), a name, and:
//!
//! | Kind | Entry |
//! |---|---|
//! | 3, 4, 6, 7 | Block, `if generate`, instance, package. Its entries follow, then 15 |
//! | 5 | One turn of a `for generate`: type of the index, its value; entries, 15 |
//! | 13 | Process. Has no entries and no 15 |
//! | 15 | End of a scope, without a name |
//! | 16 | Signal: type, then the number of each of its scalars |
//! | 17 to 21 | Port, the same: in, out, inout, buffer, linkage |
//!
//! GHDL leaves out `case generate` and packages inside of architectures, but counts their signals:
//! the count of signals at the start of the section is only a limit.
//!
//! The scalars of a signal are in the order of its declaration: the leftmost element first, the
//! last index changing fastest. New signals get the next numbers. A port has the numbers of what it
//! is connected to, so in `port map (v => byte(3 downto 0))` those of the last four bits. If the
//! user has selected signals (`--read-wave-opt`), a bit may be declared before its vector, and the
//! numbers of the vector are then no neighbors.
//!
//! Two faults of GHDL:
//!
//! - The type in the declaration of a port has some bounds and lacks others, as `subtype part_t is
//!   words_t(open)(7 downto 0)`. The bounds of the port are then random, and no numbers follow.
//!   The reader leaves out the port.
//! - A record has a field of a subtype that gives another record its bounds. GHDL then mixes up the
//!   fields of the outer record, in the simulation, too. Ports have the numbers of other fields,
//!   some of them twice. The reader shows them as they are, and leaves out what has two types. If
//!   the values in the file are of the wrong types, too, it cannot be read.
//!
//! # Time steps
//!
//! For each signal that changes: the distance of its number to the one before (at first to 0), and
//! the value. 0 ends the step. The signed distance to the next time follows, or -1 after the last
//! step.
//!
//! How long a step is, the file says only by accident. It is 1 fs unless GHDL ran with the option
//! `--time-resolution`. If a signal has the type `time` or `delay_length`, the units of the
//! physical type `time` are in the file, and their values are time steps, rounded down: `fs` = 1,
//! `ps` = 1000 and so on for 1 fs, `fs` = 0, `ps` = 1, `ns` = 1000 for 1 ps. A design can have a
//! type `time` of its own; that of the package `standard` has all units from `fs` to `hr`.

mod hierarchy;
mod input;
mod names;
#[cfg(test)]
mod tests;
mod time_step;
mod types;
mod values;

use crate::hierarchy::{Hierarchy, Overview, Signal, Timescale};
use crate::host::HostFile;
use crate::parts;
use crate::store::Store;

use input::{Failure, Input};
use names::Names;
use types::{Coding, Types};

const HEADER_BYTES: u64 = 16;

pub struct GhwReader {
    store: Store,
}

impl GhwReader {
    pub fn open(file: HostFile) -> Result<(Overview, Self), String> {
        read(file).map_err(|failure| match failure {
            Failure::End => "The file ends before the first values of its signals. Either the \
                             simulation has not come that far, or the file is cut off."
                .into(),
            Failure::Message(message) => message,
        })
    }

    pub fn load(&mut self, signals: &[(u32, &Signal)]) -> Result<(), String> {
        signals.iter().try_for_each(|&(id, signal)| parts::send(&self.store, id, signal))
    }
}

fn read(file: HostFile) -> Result<(Overview, GhwReader), Failure> {
    let mut input = Input::new(file)?;
    read_header(&mut input)?;
    let mut hierarchy = Hierarchy::new(false);
    let (codings, step_exponent) = read_declarations(&mut input, &mut hierarchy)?;
    let values_start = input.position();
    let (mut store, cut_step) = values::read(&mut input, &codings, u64::MAX)?;
    if let Some(cut_step) = cut_step {
        drop(store);
        input.go_to(values_start);
        store = values::read(&mut input, &codings, cut_step)?.0;
    }
    let overview = Overview {
        hierarchy,
        timescale: Timescale { factor: 1, exponent: step_exponent.unwrap_or(-15) },
        is_timescale_assumed: step_exponent.is_none(),
        end_time: store.last_time().unwrap_or(0),
    };
    Ok((overview, GhwReader { store }))
}

/// The format has been detected already.
fn read_header(input: &mut Input) -> Result<(), Failure> {
    let header = *input.ahead();
    input.go_to(HEADER_BYTES);
    input.is_big_endian = header[12] == 2;
    match header[9..16] {
        [16, 0, 1, 1 | 2, 4, 1, 0] => Ok(()),
        _ if input.rest() == 0 => Err(Failure::End),
        _ => {
            let message = "This version of the GHW format is unknown. Write an FST or VCD file \
                           instead.";
            Err(Failure::Message(message.into()))
        }
    }
}

/// Reads up to the end of the hierarchy. Returns the scalar signals of the file, and the length of
/// a time step as a power of ten in seconds if the file says it.
fn read_declarations(
    input: &mut Input,
    hierarchy: &mut Hierarchy,
) -> Result<(Vec<Coding>, Option<i32>), Failure> {
    let mut names = Names::none();
    let mut types = Types::none();
    loop {
        match &input.tag()? {
            b"STR\0" => names = Names::read(input)?,
            b"TYP\0" => types = Types::read(input, &names, hierarchy)?,
            b"WKT\0" => {
                input.i32()?;
                while input.byte()? != 0 {
                    input.unsigned()?;
                }
            }
            b"HIE\0" => {
                let codings = hierarchy::read(input, &names, &types, hierarchy)?;
                return Ok((codings, types.step_exponent()));
            }
            b"EOS\0" => {}
            b"DIR\0" | b"TAI\0" => {
                let message = "The file has no signals: the simulator failed when it wrote them.";
                return Err(Failure::Message(message.into()));
            }
            _ => return Err(input.damaged("a section has an unknown name")),
        }
    }
}
