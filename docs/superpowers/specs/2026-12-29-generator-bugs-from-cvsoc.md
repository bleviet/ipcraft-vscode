# Generator bugs found with cvsoc-ipcraft

Found on 2026-12-29 with IPCraft 1.8.0 (`05412256`) while preparing the SystemVerilog output for a
hardware test on a DE10-Nano (project `cvsoc-ipcraft`). Every bug below was reproduced on that version.

| # | Bug | Languages | Effect |
|---|---|---|---|
| 1 | [Reserved words are used as HDL names](#1-reserved-words-are-used-as-hdl-names) | VHDL, SystemVerilog | generated code does not compile |
| 2 | [`addressUnits BYTES` is not a value of Platform Designer](#2-addressunits-bytes-is-not-a-value-of-platform-designer) | both | master: 4 times the address, no message; slave: system cannot be generated |
| 3 | [Conduit signals named `clk` or `reset` disappear](#3-conduit-signals-named-clk-or-reset-disappear) | both | port missing, no message |
| 4 | [The command line ignores packs of the workspace](#4-the-command-line-ignores-packs-of-the-workspace) | – | `scaffold_pack` of the `.ip.yml` fails without `--pack` |
| 5 | [Success although no RTL was generated](#5-success-although-no-rtl-was-generated) | mostly SystemVerilog | exit code 0, `_hw.tcl` lists files of the other language |

**Suggested order:** 2 (one word, and wrong on hardware without a message), 1 (blocks SystemVerilog for three
cores of `cvsoc-ipcraft`), 3, 4, 5. They do not depend on each other.

## Tests first

The tests exist already and fail because of the bugs. They are not committed. They were checked against a trial
implementation of all fixes: with it, all of them pass, and so do the 2412 existing unit tests of `generator`, `cli`
and `shared`.

| Test | Needs | Time | Today |
|---|---|---|---|
| `src/test/suite/cli/generateRegressions.node.test.ts` | – | 9 s | 20 fail, 6 pass |
| `src/test/integration/reserved-words-hdl.test.ts` | GHDL, Verilator | 5 to 10 s | 2 fail |
| `scripts/verify-cvsoc-cores.sh` | Verilator, `make`, the repository `cvsoc-ipcraft` | 30 s | 9 fail, 10 pass |

Work on one bug at a time:

```bash
# 1. While you write the code: the tests of one bug, again after every change
npx jest --config config/jest.config.js generateRegressions -t "bug 2" --watch

# 2. Only for bug 1: does the generated code compile in both languages?
npx jest --config config/jest.integration.js reserved-words

# 3. Bug finished: the real cores, then the existing tests
npm run compile && bash scripts/verify-cvsoc-cores.sh ../cvsoc-ipcraft
npm run test:unit && npm run test:integration:snapshots
```

- Tests with **guard** in their name pass today. They protect what must not change, so they must stay green.
- The tests check the result, not the way to it. The new name of a field, for example, is up to you.
- The tests for bug 1 and bug 5 contain a decision that is only a suggestion (see there). If you decide differently,
  change the test first.
- **Expected change of a snapshot:** the fix of bug 2 changes four lines from `BYTES` to `SYMBOLS`. Look at the
  difference, then update them with `-u`.
- `npm run test:integration:hdl` also runs `cocotb-64bit-fields`. It fails without the Python package `cocotbext-axi`
  (`No module named 'cocotbext'`). That has nothing to do with these bugs.
- Commit each fix together with its tests. Until then the unit tests of this repository are red.

### The real cores

`verify-cvsoc-cores.sh` builds the structure that `cvsoc-ipcraft` will use for SystemVerilog, in a temporary folder
(about 8 MB). It writes nothing to either repository and does not need the board or Quartus.

```text
.vscode/ipcraft/packs/cvsoc/      VHDL, as it is
.vscode/ipcraft/packs/cvsoc-sv/   SystemVerilog: built-in templates only, no C header, no documentation
ip/<core>/                        VHDL core, as it is
├── <core>.mm.yml                 registers: the only definition, for both languages
└── tb/<core>_behavior.py         behaviour test, for both languages
ip_sv/<core>/                     SystemVerilog variant
├── <core>.ip.yml                 imports ../../ip/<core>/<core>.mm.yml
├── rtl/<core>_core.sv            written by hand
└── rtl/, altera/, tb/            generated
```

| Core | Checks |
|---|---|
| `led_controller` | the behaviour test of the VHDL core and the generated register test pass in SystemVerilog |
| `image_enhance`, `cam_frame_writer`, `hdmi_preview` | bug 1: real field names that are reserved words |
| `image_enhance` | bug 1: its renamed fields still work (register test in simulation) |
| `ddr3_test_master` | bug 2: a real bus master with byte addresses |
| `hdmi_preview` | bug 3: the pixel clock of the video output is named `clk` |
| all of `ip/` | the generated VHDL of the 12 cores does not change |

Only `led_controller` has its real logic. The others use the generated core stub, so the script checks their
interface and registers, not their function. The first line of the output names the folder with all logs.

## 1. Reserved words are used as HDL names

IPCraft writes the names from the YAML into the code, also if they are reserved words. It gives no message.

| Name in the YAML | VHDL (GHDL 6.0 dev) | SystemVerilog (Verilator 5.032) |
|---|---|---|
| field `INPUT` | compiles | `syntax error, unexpected input` |
| field `SIGNAL` | `an identifier is expected instead of 'signal'` | compiles |
| register `SELECT` | `an identifier is expected instead of 'select'` | compiles |
| ports `input`, `signal` | `an identifier is expected` | `syntax error, unexpected input` |

The same happens with a parameter `BUFFER` (VHDL), a clock `wait` (both) and a core named `register` (VHDL).

**Real cores.** Three cores of `cvsoc-ipcraft` give SystemVerilog that does not compile:

- `image_enhance`: fields `INPUT`, `OUTPUT`. Its generated VHDL works on the board.
- `cam_frame_writer`: `OR`, `AND`, `INPUT`, `OUTPUT`, and `hdmi_preview`: `INT`, `INPUT`, `OUTPUT`. Their registers are
  hand-written VHDL, so the project does not use generated ones yet. `OR` and `AND` are reserved in VHDL, too.

Quartus 23.1 also rejects `image_enhance`:

```text
Error (10170): Verilog HDL syntax error at image_enhance_pkg.sv(225) near text: "input"; expecting an identifier
("input" is a reserved keyword)
```

`led_controller`, `button_controller`, `ddr3_test_master`, `sensor_correction` and `temporal_denoise` have no such
names. Their generated SystemVerilog passes Icarus, Verilator and Quartus 23.1 synthesis (with the empty core stub).

**Cause.** The word lists and the filter `hdl_ident` exist (`src/generator/templateFilters.ts`), but the templates use
it only for register arrays (`sv_array_refs.j2`, `package.vhdl.j2`, `register_file.vhdl.j2`, `pkg.sv.j2`). Scalar
registers and all fields are written as `{{ field.name | lower }}` or `{{ reg.name | lower }}`. The editor does not
help: `validateVhdlIdentifier` (`src/webview/shared/utils/validation.ts`) checks only the characters.

**Easy to miss.** Many places write these names, also inside expressions: `rd_word` in `register_file.sv.j2`, `ref` in
`register_file.vhdl.j2`, `ref` and the declarations in `sv_array_refs.j2`, and `core.sv.j2`. The compile test finds them.

**Decision needed: what to do with such a name.** Suggestion:

- **Fields and registers:** rename them in the HDL and keep the YAML name everywhere else, as for register arrays.
- **Ports, clocks, resets, parameters and the core name:** stop with an error that has the name and the language. They
  are the interface of the core, so a silent new name would surprise the user.

**Do not reuse `hdl_ident` as it is for fields.** It renames a word that is reserved in *either* language. So the
existing VHDL field `input` would become `input_reg`, and hand-written VHDL that works today would not compile
(`cvsoc-ipcraft/ip/image_enhance/rtl/image_enhance_core.vhd:282` uses `regs_in.shaper.input`). Check against the
language that is generated. Names with a suffix, such as `input_pulse` or `input_clear`, are valid without a change.

**Done when**

- cores with a reserved field or register name compile in both languages,
- cores with a reserved port, clock, parameter or core name fail with an error that has the name and "reserved",
- the VHDL of a field named `INPUT` is unchanged.

## 2. `addressUnits BYTES` is not a value of Platform Designer

`src/generator/templates/altera_hw_tcl.j2:149` writes `BYTES` for an interface with byte addresses. Platform
Designer calls them `SYMBOLS`. It accepts the unknown value in `_hw.tcl` without a message.

**Evidence.** A system with the generated component, once for each value, with `qsys-generate` of Quartus 23.1.
`AV_ADDRESS_SYMBOLS` is the parameter of the generated translator: 1 is byte addresses, 0 is word addresses.

| `addressUnits` | Master (32-bit address) to on-chip memory | Slave (4-bit byte address) behind a JTAG master |
|---|---|---|
| `BYTES` (today) | generated without a message, `AV_ADDRESS_SYMBOLS(0)`: **wrong** | **generation fails** |
| `SYMBOLS` | `AV_ADDRESS_SYMBOLS(1)`: correct | generated, `AV_ADDRESS_SYMBOLS(1)`: correct |
| `WORDS` | `AV_ADDRESS_SYMBOLS(0)` | generated, `AV_ADDRESS_SYMBOLS(0)` |

With `BYTES`, Quartus 25.1 gives the same results.

Effect for the master, simulated with the translator that Quartus generated
(`altera_merlin_master_translator.sv`):

```text
AV_ADDRESS_SYMBOLS=0  avm_address=00000100  uav_address=00000400
AV_ADDRESS_SYMBOLS=1  avm_address=00000100  uav_address=00000100
```

So the master reads and writes at 4 times its address. A simulation of the core alone does not show it.

Messages for the slave:

```text
Warning: Translator dut_csr_translator failed to match interface dut.csr
Error: dut_csr_translator.avalon_anti_slave_0: master without waitrequest must match parameters and ports of slave
       dut_csr_translator_avalon_anti_slave_0_agent.av
```

**The comment in the template is probably wrong.** Above that line and in `bus_avmm.vhdl.j2:81` it says that Platform
Designer cannot connect a slave with byte addresses to the Nios II. With `SYMBOLS` the slave above works behind a JTAG
master. The unknown value `BYTES` probably was the reason. This was not tested with a Nios II.

**Fix.** Write `SYMBOLS` instead of `BYTES` and correct both comments. `cvsoc-ipcraft` does the same in its own copy of
the template, and its masters work on the board.

**Done when** the generated `_hw.tcl` has only `WORDS` or `SYMBOLS`, and a test checks it. The stub validation in
`src/test/integration/quartus.test.ts` did not find this, so it should reject other values.

## 3. Conduit signals named `clk` or `reset` disappear

A core with the conduit signals `clk`, `reset` and `data` was generated. Only `data` is generated, in both languages and in `_hw.tcl`:

```text
rtl/conduit.vhd:            tx_data        : out std_logic_vector(7 downto 0)
altera/conduit_hw.tcl:      add_interface_port tx tx_data data Output 8
```

`tx_clk` and `tx_reset` are missing, without a warning. This is a normal case: the pixel clock of a video output is
such a signal (`hdmi_preview` in `cvsoc-ipcraft` has to use another name for it).

**Cause.** `getActiveBusPortsFromDefinition` (`src/generator/registerProcessor.ts:429`) skips the names `ACLK`,
`ARESETn`, `clk` and `reset`. That is right for bus definitions, whose clock is a port of the core. It is wrong for
`conduitPorts`, which the user wrote. `VivadoCustomBusDefinitions.ts:99` has the same list. Its effect was not tested.

**Fix.** All callers of this function now pass `conduitPorts` only; the ports of bus definitions go through
`projectResolvedBusPorts`, which skips them by role. So the list of names can probably go. The trial implementation did
that, and all existing unit tests passed.

**Done when** all three signals are in the HDL and in `_hw.tcl`, and the output for AXI and Avalon interfaces is
unchanged.

## 4. The command line ignores packs of the workspace

A pack in `.vscode/ipcraft/packs/<name>` that the `.ip.yml` selects with `scaffold_pack` works in VS Code, but not with
`ipcraft`:

```text
$ cd cvsoc-ipcraft && ipcraft generate ip/led_controller/led_controller.ip.yml --target quartus
Generation failed: Scaffold pack 'cvsoc' not found. Searched: .../ipcraft-vscode/dist/packs/cvsoc
```

**Cause.** `resolveWorkspacePackDirs` (`src/generator/IpCoreScaffolder.ts:533`) takes the folder from
`vscode.workspace.workspaceFolders`, which is always `undefined` in `src/cli/vscodeShim.ts:56`.

**Fix.** On the command line, search for `.vscode/ipcraft/packs` from the folder of the `.ip.yml` upwards. `--pack` with
a path must continue to work.

**Done when** the command above works without `--pack`, and `ipcraft verify` finds the same pack.

## 5. Success although no RTL was generated

The pack `cvsoc` has only VHDL templates. With `--lang systemverilog`, IPCraft:

- reports success (exit code 0, no warning),
- writes no RTL,
- writes a `_hw.tcl` that lists the VHDL files from the `fileSets` of the `.ip.yml`.

A pack can prevent this with `requirements: hdlLanguages: [vhdl]`. That works and gives a clear error. `cvsoc` does not
have it, which is to be corrected in `cvsoc-ipcraft`. But a pack without `requirements` should not fail silently.

**Suggestion (improvement, not a bug in the strict sense).** Warn if a run creates no HDL file in the selected
language although the pack has rules for HDL files.

**Done when** the case above gives a warning that names the pack, the language and `requirements.hdlLanguages`.

## Checked, and not a bug

- A file that the `.ip.yml` lists as `managed: false` is not created. This is intended, and the log says so
  (`Skipping scaffold target owned by fileSets managed:false`).
- Icarus Verilog reports `sorry: constant selects in always_* processes are not currently supported` for the generated
  `*_avmm.sv`. This is a limit of Icarus. The files compile.

## Not covered

The generated SystemVerilog was compiled and synthesized, but its behaviour was not simulated and not tested on the
board. That is the next step in `cvsoc-ipcraft`, after bug 1 is fixed.
