# Own readers for VCD, GHW and FST

Status: implemented on `feat/waveform-viewer-prototype`.

## Goal

The crate `wasm/waveform` reads all three formats with our own code. `wellen`, `fst-reader`, and every other
crate go away. IPCraft then depends on nobody for a wrong value or a file that does not open.

- Fixes four bugs of `wellen` 0.25.7: ports connected to a part of a vector show wrong bits (GHW), vectors declared
  bit by bit lose changes (VCD), arrays with several dimensions and subtypes with a part of an enumeration stop
  the whole file (GHW).
- Opens large files faster, and with no more memory than today.
- The viewer does not change: `src/shared/messages/waveform.ts` stays as it is.

Not part of this work: the time unit of GHW
([its own change](2026-12-28-waveform-time-unit-design.md)), WLF, extended VCD (`$dumpports`).

## Origin of the code

All code is written for this repository. Sources for the formats: VCD: IEEE 1364. GHW: small designs simulated with
GHDL, their bytes, and the output of `ghwdump`. FST: `fstapi.c`/`fstapi.h` (MIT) and files written by `vcd2fst`,
GHDL, Icarus and Verilator. Nobody who writes a reader opens the sources of `wellen`, `fst-reader`, `libghw`,
`ghwdump` or `grt-waves.adb`. No code is ported line by line, also not from `fstapi.c`.

## Structure

| File in `wasm/waveform/src/` | Responsibility |
|---|---|
| `lib.rs` | The exports `open` and `load`, detection of the format, the panic hook |
| `host.rs` | The imports from the host, the file as `Read` and `Seek`, decompression |
| `hierarchy.rs` | Scopes, variables and enumerations of a file; joins vectors declared bit by bit; writes the JSON |
| `json.rs` | Escapes strings for JSON |
| `changes.rs` | Settles the changes of one signal (contract of `WaveSignalData`) and hands them to the host |
| `store.rs` | Changes of all signals in memory, compact, for the formats that are read once (VCD, GHW) |
| `parts.rs` | Merges the changes of the parts of a signal from the store |
| `names.rs` | Splits names such as `m[1] [7:0]` of VCD and FST into scopes, name and range |
| `bits.rs` | Converts between characters and packed bits |
| `vcd/`, `ghw/`, `fst/` | One reader each |

Readers use the shared modules and never each other. A reader has two entry points: open (hierarchy, time scale,
end time) and load (changes of given signals). Modules follow the rule of about 400 lines.

The crate has no dependencies. Decompression of zlib and gzip data comes from the host (`zlib` of Node.js, an import
next to `read`). LZ4 and FastLZ, which Node.js does not have, are decoded in `fst/`.

### Signals made of parts

A signal of the contract is a list of parts, each a stored signal, leftmost bit first.

- GHW stores bits. A vector is a run of them, and the lowest number is the leftmost bit. A port that is connected to a
  part of a vector is a shorter run, so it needs no special case.
- VCD and FST vectors that are declared bit by bit are joined from one-bit variables.

Loading merges the changes of the parts by time. Bits without a value yet are `x`, except in GHW, where the snapshot
gives every signal a value.

### Memory

Values of VCD and GHW stay in memory, so adding a signal never reads the file again. Each stored signal has its changes
as a compact byte stream: the distance to its last change as an index into the table of times, then the value. A two-state
change of a scalar takes one byte in the usual case. The streams grow in chunks, without copying what is there.

FST is read on demand: opening reads the hierarchy and the list of blocks, loading reads the blocks.

## Behavior

The hierarchy (order of scopes and variables, names, widths, ranges, enumerations and their labels) and all values are
those of the reader before, except for the bugs above and what follows.

- **Incomplete files show what is there.** A VCD cut inside a line is read up to the last whole line, and a GHW up to the
  last whole cycle. A file cut inside its declarations does not open. An FST that its simulator has not closed has
  no hierarchy, and the message says so.
- **One unknown type costs one signal.** GHW: a signal whose type cannot be shown is left out, and the rest opens. Only a
  type whose size in the file is unknown stops the reader.
- **A change of an undeclared identifier in a VCD is ignored.** It belongs to no variable.
- **Every failure has a sentence for the user**, with what is wrong and, where it helps, where: line or byte offset. No
  source paths. Panics are for errors in our code only.
- Damaged files never hang the reader, and a count in the file never decides alone how much memory is reserved.
- Times above 2^53 are rejected as before.
- A `$timescale` that cannot be read is an error. Only an absent or empty one means 1 ns.
- Texts that are not UTF-8 are read as Latin-1, the character set of VHDL.
- A VCD that ends in a time without a line end does not count that time: digits could be missing.
- VCD: a time with decimals (`#3.2`, written by Migen) counts with its whole part. Changes in the same step become one,
  so a pulse shorter than a step is not shown.
- VCD: a variable declared `real` whose changes are strings (enumerations of MyHDL) is shown as text.
- FST: the newest Verilator gives an unpacked array a scope of its own and repeats the name in the elements. The file
  marks these scopes, and the name appears once, as with Verilator before.
  A VCD, or an FST made from one with `vcd2fst`, has no such mark, so the name stays doubled there.
- FST: values before the first time (parameters in files of `vcd2fst`) are shown, and an event that never came has no event at the start.
- FST: a file that was flushed while nothing changed has wrong times, an error of `fstapi`. Its signals do not load, and
  the message names the cause. The reader before showed the wrong times.
- GHW: a run that ends in its first time step has no `CYC` section. It opens with its start values.

GHW types:

- An array with several dimensions reads as an array of arrays, one level per dimension; the last index changes fastest.
- A subtype with a part of an enumeration is the enumeration with all its literals.
- Bits of one vector can have scattered numbers (`--read-wave-opt` of GHDL).
- Physical types of 32 bits are numbers.
- An enumeration with one literal has one bit with its label. The reader before showed an event.
- GHDL 6.0.0-dev writes random bounds for a port whose declared type has only some bounds, and wrong types for records
  with a field of a subtype that bounds another record. Declarations that make no sense for this reason are left out. A
  file whose values have the wrong type does not open.

## Performance

Opening time and peak memory of the process on the development machine.

| File | Before | Target | Reached |
|---|---|---|---|
| `big_design.vcd`, 1.4 GB, 141,316 signals | 32.1 s, 535 MB | 10 s | 8.8 s, 486 MB |
| `cam_frame_writer_behavior.vcd`, 886 MB, 2,295 signals | 11.2 s, 1,120 MB | 5 s | 4.6 to 5.3 s, 833 MB |
| the same, loading 1,000 signals | 3.6 s | 2 s | 1.6 s |
| `big_design.ghw`, 179 MB, 175,236 variables | 5.7 s, 434 MB | 3 s | 3.0 s, 428 MB |
| `big_design.fst`, 18 MB, 175,236 variables | 1.6 s, 419 MB | 1.2 s | 0.53 s, 295 MB |

## Verification

1. **Against the reader before**, on all VCD, GHW and FST files of the machine (about 180): same hierarchy and same values.
   Each difference has a named cause: one of the four bugs, or a rule of this document.
2. **Against independent programs:** `ghwdump` for GHW, `fst2vcd` for FST, and the three formats of one GHDL design
   against each other.
3. **Damaged files:** cut at every byte and with changed bytes. The reader opens the file or fails with a sentence.
4. **In the repository:** tests of `WaveformReader` with small fixtures for each format, among them the four bugs,
   every packing of FST, and one design with many VHDL types in all three formats.

## Steps

1. Shared modules; `wellen` still reads, behind them.
2. The three readers, independent of each other.
3. `wellen` goes; notices, architecture documents, user guide and changelogs follow.
4. Audit.
