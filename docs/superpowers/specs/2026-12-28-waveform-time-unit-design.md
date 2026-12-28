# Time unit of waveforms that do not name it

Status: in implementation on `feat/waveform-viewer-prototype`.

## Problem

A GHW file counts time in steps and does not say how long a step is. The viewer, like GTKWave, takes 1 fs. cocotb runs
GHDL (mcode) with `--time-resolution=ps`, so every time in the waves of a generated test bench is 1,000 times too small,
without a hint. A VCD without `$timescale` has the same problem; the viewer takes 1 ns.

## Three parts

1. **Generated test benches count in fs.** `cocotb_makefile.j2` sets `COCOTB_HDL_TIMEPRECISION ?= 1fs` before it includes
   the Makefile of cocotb, only for the engine whose waveform is GHW. `?=`: a value of the user goes first.
2. **The reader finds the unit where the file has it.** When a signal has the type `time` of the package `standard`, the
   file has the table of its units, in steps: `fs = 1` for fs, `fs = 0, ps = 1` for ps, `fs = 0, ps = 0, ns = 1` for ns.
   The unit with the value 1 is the step. A design can have its own type named `time`, so only the complete table of
   the standard type counts: all eight units from `fs` to `hr`, with values that match the step.
3. **Otherwise the user can say it.** The line below the waves has a list **Time step** with 1 fs, 1 ps, 1 ns, 1 µs, and
   1 ms. It is there only when the file does not name its unit. Until the user has chosen, its label is **Assumed time
   step**. The choice changes labels only: zoom, scrolling, and cursors keep their place in the waves.

## Contract

`src/shared/waveLayout.ts`: `LayoutTimeUnit = 'fs' | 'ps' | 'ns' | 'us' | 'ms'`, and `WaveLayout.timeUnit?`: the length of
a time step where the waveform does not name it. In the file it stands after `version`: `timeUnit: ps`.

`src/shared/messages/waveform.ts`:

- `opened` gets `isTimescaleAssumed?: true` (the file does not say its unit; `timescale` is the usual one of its
  format), and `timeUnit?: LayoutTimeUnit` (the choice for this layout, also when the file names its unit).
- To the page: `{ type: 'timeUnit'; unit?: LayoutTimeUnit }`: the choice is now this one. Answers `chooseTimeUnit`, and
  comes when a layout with another choice is on show, after a load, an undo, or a redo.
- To the host: `{ type: 'chooseTimeUnit'; unit: LayoutTimeUnit }`.

The JSON of the reader has `"isTimescaleAssumed": true` or does not have the key.

## Behavior

- The choice is one of the choices of a layout, like the clocks and formats of its streams: the host owns it
  (`LayoutUnit`), it is remembered in the workspace state without saving, goes into `*.wave.yml` when the layout is
  saved, and changes with the layout on load, undo, and redo. It is not an undo step of its own.
  Loading a layout without `timeUnit` keeps the choice, saved or not: it says something about the waveform.
- A layout is shared by `sim.ghw` and `sim.vcd`. A file that names its unit ignores the choice, and saving keeps it.
- A reload keeps the choice. The zoom of the run before is converted with the time steps that were on show.
- A wrong `timeUnit` in a layout file is an error with its place, like a wrong `radix`.

## Verification

- Reader: `time` signals with the resolutions fs, ps, and ns; no `time` signal; a user type named `time`; VCD with and
  without `$timescale`; FST always names it.
- Host: remembered, saved, loaded, undone; page reload; a file that names its unit.
- Page: list only when assumed; label before and after the choice; ruler, cursors, and difference in the new unit; zoom
  unchanged; reload.
- Makefile: line only for GHDL. A generated core runs with cocotb, and the end of its GHW is right.
