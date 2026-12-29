# SystemVerilog on hardware: results, and what is still open

Tested on 2026-12-29 with `cvsoc-ipcraft` on a DE10-Nano (Cyclone V SoC). This continues
[the list of generator bugs](2026-12-29-generator-bugs-from-cvsoc.md): bugs 1 to 5 are fixed.

**Result: the generated SystemVerilog works on the board.** All twelve cores of `cvsoc-ipcraft` ran there in SystemVerilog, six of
them with generated registers and bus wrappers. No generated file behaved wrongly. The points below were found in simulation
and in the generator. AXI was not tested on the board.

| #   | Bug or point                                                                                                                | Languages | Effect                                                 | Test           |
| --- | --------------------------------------------------------------------------------------------------------------------------- | --------- | ------------------------------------------------------ | -------------- |
| A   | [An AXI4-Lite slave accepts addresses outside its registers](#a-an-axi4-lite-slave-accepts-addresses-outside-its-registers) | both      | a write changes another register, response OKAY        | 4 fail, 4 pass |
| B   | [AXI4 registers: `template not found`](#b-axi4-registers-template-not-found)                                                | both      | the message does not say that the bus is not supported | 2 fail         |
| C   | [`verify-cvsoc-cores.sh` no longer finds bug 2](#c-verify-cvsoc-coressh-no-longer-finds-bug-2)                              | –         | the script says `ok` with the bug                      | –              |
| E   | [A second clock does not reach the core](#e-a-second-clock-does-not-reach-the-core)                                         | both      | the top level must be written by hand                  | 8 fail, 4 pass |
| F   | [Bus masters with several reads on the way](#f-bus-masters-with-several-reads-on-the-way)                                   | both      | with several slaves, read data can arrive out of order | –              |
| D   | [Smaller points](#d-smaller-points)                                                                                         |           |                                                        | –              |

**Status:** A, B, C and F are fixed, tests first. The sections below describe the state before. **Open:** E, which breaks existing
projects and needs a decision first, and D.

## Tested versions

| What          | Version                                                                                                                          |
| ------------- | -------------------------------------------------------------------------------------------------------------------------------- |
| IPCraft       | `d709d95b` with `ipcraft-spec` `a8645611`. Release 1.8.0 generates the same files for the six small cores                        |
| Board designs | Quartus 25.1std Lite. Phase 01 was also compiled with 21.1.1 (the container is called `cvsoc/quartus:23.1`, but contains 21.1.1) |
| Simulation    | Verilator 5.032 with cocotb 2.1.0; for bug A GHDL and Icarus                                                                     |

The list of generator bugs says "Quartus 23.1" in three places. That was the same container, so read 21.1.1 there.

`d709d95b` needs the branch `feat/producer-presence` of `ipcraft-spec`. Merge that one first.

## What ran on the board

Twelve cores in SystemVerilog, in six designs. What is generated:

| Cores                                                     | Package, registers, Avalon-MM wrapper | Top level      | `_hw.tcl`                      |
| --------------------------------------------------------- | ------------------------------------- | -------------- | ------------------------------ |
| `led_controller`, `button_controller`, `ddr3_test_master` | yes                                   | yes            | yes                            |
| `temporal_denoise`, `sensor_correction`, `image_enhance`  | yes                                   | by hand, see E | yes                            |
| `cam_frame_writer`, `hdmi_preview`, `virtual_buttons`     | –                                     | by hand        | yes                            |
| `led_blinker`, `led_runner`, `reset_generator`            | –                                     | by hand        | yes, but not used in 00 and 01 |

The logic of the cores is written by hand. All designs meet the timing with Quartus 25.1. With 21.1.1 design 18 misses the hold
time of the pixel clock by 0.01 ns.

| Design                                                                                                       | Generated parts it tests                                                    | Result                                                                                        |
| ------------------------------------------------------------------------------------------------------------ | --------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------- |
| 00, 01                                                                                                       | none: cores written by hand, and no Platform Designer system                | the LEDs change every 0.50 s, as they should                                                  |
| 05 `led_controller`                                                                                          | read-write fields                                                           | LED sequence of the program is right; 202 of 202 reads right                                  |
| 07 `button_controller`                                                                                       | write-1-to-clear, event pulses, interrupt to the ARM processor              | 9 presses, each counted once, also both keys at once and a long press; 204 of 204 reads right |
| 15 `ddr3_test_master`                                                                                        | self-clearing field, value fields, bus master with byte addresses           | 1 MB written and 1 MB checked in the DDR3; 206 of 206 reads right                             |
| 07 `virtual_buttons`                                                                                         | component of a hand-written core                                            | 6 presses over JTAG, each arrives once                                                        |
| 18, the camera: `cam_frame_writer`, `hdmi_preview`, `temporal_denoise`, `sensor_correction`, `image_enhance` | two clocks, value fields, self-clearing fields, bursts, streams as conduits | images are equal to those of the VHDL design, bit by bit (below)                              |

- **Camera.** The image sensor sent four of its test patterns through the design, each with eight settings of the processing
  stages. All 32 images have the same checksum with the VHDL and the SystemVerilog cores, three frames each. The design needs
  9,056 ALMs, in VHDL 9,365 (both with 25.1).
- **Register test.** For each of the three register cores in 05, 07 and 15: 100 random writes of 1, 2 and 4 bytes over the
  ARM bridge, also to registers that are read-only. After each write it reads that register and a random one. The expected
  values come from the generated `register_model.py`. Control: with a model that ignores the byte enables, the test reports
  35 and 27 wrong reads.
- **Bus master.** Three words changed on purpose in 1 MB, the first, one in the middle and the last: `ERROR_COUNT` is 3. Four
  words written at `0x04001000`: exactly these four change, the words before and after them do not.
- **Bug 2 on hardware.** `cvsoc-ipcraft` has a template of its own for `_hw.tcl`. So design 15 was also built and tested with
  the built-in template of `dd12a813`: same results.

In simulation all cores pass the unchanged behaviour tests of the VHDL cores. The generated files have no message from
`verilator -Wall` (without `DECLFILENAME`, `UNUSEDSIGNAL` and `UNUSEDPARAM`).

With `REFERENCE=1` the VHDL core runs next to its variant, and all outputs must be equal at every clock edge. GHDL translates
the VHDL to Verilog for that. This compares the generated register files and bus wrappers of both languages, too: no
difference in eleven cores (not `virtual_buttons`, which contains an Altera component).

Run it again in `cvsoc-ipcraft`:

```bash
make -C ip_sv verify IPCRAFT="node <ipcraft-vscode>/dist/cli.js"   # does the generator still write the same?
make -C ip_sv test                                                # simulation, less than a minute
make -C ip_sv test REFERENCE=1                                    # the same next to the VHDL cores, two minutes
make -C 07_hps_interrupts compile program-sof download-elf test-registers HDL=systemverilog   # needs the board
```

If a fix changes the generated files, `verify` says `STALE`. Generate them again with `make -C ip_sv generate`. Then test on
the board again.

## A. An AXI4-Lite slave accepts addresses outside its registers

The wrapper compares only the address bits that the registers need (`C_ADDR_WIDTH`). The other bits of the port are dropped
before the comparison. So every address outside that range is taken for one inside it.

A core with two registers (`0x0`, `0x4`) and a 12-bit address port:

| Access                | Today                              | Expected                    |
| --------------------- | ---------------------------------- | --------------------------- |
| write `0x77` to `0x8` | OKAY, **register `0x0` is `0x77`** | SLVERR, no register changes |
| read `0x8`            | OKAY, value of `0x0`               | SLVERR, 0                   |
| read `0x800`          | OKAY, value of `0x0`               | SLVERR, 0                   |

If the size of the map is a power of two, as here, the comparison can never be false: `C_ADDR_WIDTH` is 3, and a 3-bit value
is always less than 8. Verilator reports it as `WIDTHEXPAND`. With three registers `0xC` is an error as it should be, but
`0x10` is register `0x0` again.

**Where** (`src/generator/templates/`):

- `bus_axil.sv.j2:190` and `:277` cut the address, `:258` and `:300` compare it.
- `bus_axil.vhdl.j2:340` and `:397` cut and compare. `awaddr_int` and `araddr_int` still have all bits there.

**Do not simply compare the whole port.** Vivado connects the full address, with the base address of the core in the upper
bits, and the port has 32 bits by default. Such a core would then answer every access with SLVERR. A test with **guard** in its
name protects this. Platform Designer passes only the offset.

A port with less than 32 bits has the same problem. Three cores with 16-bit ports and 4 KB each: Vivado 2024.2 accepts them at
`0x43C00000`, `0x43C01000` and `0x43C02000`. The second core then sees offset `0x1000`. That works today, and it must not become an
error. By default Vivado gives each core 64 KB, so ports with 17 to 31 bits get a part of the base address even then.

**The solution**: compare the lowest 12 bits of the address, or all bits if the port has
less. If the registers need more than 12 bits, the comparison stays as it is. 12 bits are 4 KB. This also protects 32-bit ports:
in the core above with such a port, `0x43C00008` is then an error. With it the 8 tests pass, and so do the tests `axil-*`, `register-arrays-*`,
`register-access-hdl` and `version-constants-hdl`: 60 in total. Details:

- The write enable must be blocked, too. A correct response alone does not protect the register.
- In VHDL block `wr_en`, not `wr_en_comb`. The response depends on `wr_en_comb`, and the bus would wait forever.
- The tests also cover, in both languages: a 16-bit port at offset `0x1000` still works, and a 32-bit port at a
  base address answers with SLVERR outside the registers.

**Limits:** addresses more than 4 KB away still reach the registers. Vivado also accepts ranges down to 128 bytes, if somebody sets
them by hand. A core at an offset that is not a multiple of 4 KB would then answer with SLVERR. The generator reference says so.

```bash
npx jest --config config/jest.integration.js axil-address-range   # needs GHDL and Icarus, about 10 s
```

## B. AXI4 registers: `template not found`

A slave with `memoryMapRef` and the type `ipcraft:busif:axi4_full:1.0` ends with
`Generation failed: template not found: bus_axi4.sv.j2`. IPCraft has wrappers only for AXI4-Lite and Avalon-MM
(`src/generator/templates/bus_*.j2`).

A clear error is enough. Nobody has to write the wrapper: Platform Designer and Vivado convert AXI4 to AXI4-Lite. The test
expects the name of the interface, the word AXI4 and the advice to use AXI4-Lite. The text is up to you.

```bash
npx jest --config config/jest.config.js axi4SlaveMessage
```

## C. `verify-cvsoc-cores.sh` no longer finds bug 2

The script writes its own pack `cvsoc-sv`. `cvsoc-ipcraft` now has a pack with this name, and its `altera_hw_tcl.j2` always
writes `SYMBOLS`. The script copies it and then tests that template instead of the built-in one. Checked with release 1.8.0,
which has the bug: the script says `ok`. With this change it says `FAIL` again, and `d709d95b` still passes all 19 checks:

```diff
-cp -r "$CVSOC/.vscode/ipcraft/packs/." .vscode/ipcraft/packs/
+tar -C "$CVSOC" --exclude=cvsoc-sv -cf - .vscode/ipcraft/packs | tar xf -
```

## E. A second clock does not reach the core

If a core has two clocks, the generated top level has a port for each. But the instance `u_core` gets only the first clock
and the first reset, and the generated `<core>_core` has no port for the others. `secondary_clocks` and `secondary_resets` are
used only for the ports of `top.*.j2`. Logic in the second clock domain cannot be written without changing a generated file.

`temporal_denoise`, `sensor_correction` and `image_enhance` need `pix_clk` in the core. So `cvsoc-ipcraft` keeps their top level
with `managed: false`, in both languages. It is the generated file with one more line, `.pix_clk (pix_clk)`.

**A solution that works** (tried in a copy, not committed): in `core.sv.j2` and `core.vhdl.j2` add the ports after `clk`, and in
`top.sv.j2` and `top.vhdl.j2` connect them after `.clk` or `clk =>`. For example in `top.sv.j2`:

```diff
     .clk ({{ clock_port }}),
+{% for clk in secondary_clocks %}
+    .{{ clk.name }} ({{ clk.name }}),
+{% endfor %}
+{% for rst in secondary_resets %}
+    .{{ rst.name }} ({{ rst.name }}),
+{% endfor %}
```

With that the 12 tests pass, and so do the 1,046 tests in `src/test/suite/generator`.

**Two effects on existing projects:**

- They have a `<core>_core` without these ports, written by hand. Their generated top level no longer compiles until the core
  has the port. The three cores above are not affected: they have the port already.
- The core always calls its first clock `clk` and its first reset `rst`. If the **second** clock is called `clk`, or the second reset
  `rst`, `ipcraft generate` stops with "declared twice". Such a core generates and compiles today. The 12 tests do not cover this.

**To decide:** accept both and list them in the changelog under "Before you upgrade" (recommended), or add an option. For the
names there is another way: give these ports a different name in the core.

The first reset arrives at the core active-high, also if the port is active-low. The solution above passes the other
resets on as they are.

The 12 tests are in `secondClock.node.test.ts`. They come with the fix, because 8 of them fail until then.

## F. Bus masters with several reads on the way

The built-in `altera_hw_tcl.j2` writes `maximumPendingReadTransactions 1` for every Avalon-MM interface with `readdatavalid`, and 0
without. The camera cores have up to 32 reads or writes on the way. This is the last reason why `cvsoc-ipcraft` needs a template
of its own.

**Effect.** A system with one master and two slaves, generated with Quartus 25.1:

| `maximumPendingReadTransactions` | The interconnect                                                |
| -------------------------------- | --------------------------------------------------------------- |
| 1, as today                      | has no `altera_merlin_traffic_limiter`, and there is no message |
| 32                               | has one, with `MAX_OUTSTANDING_RESPONSES` 32                    |

This block returns the read data in the order of the requests when a master changes from one slave to another. Without it, a
master that sends a second read before the first answer can get the data in the wrong order. This follows from the generated
files; it was not simulated. For writes, `maximumPendingWriteTransactions` 32 made no difference in this system.

**Do not copy the template of `cvsoc-ipcraft`.** It writes 32 for every master with `burstcount`. That is right for its cores, but a
guess for others, and masters without bursts keep the 1. The other differences are fixes that the built-in template already has.

**The solution**: Avalon-ST already has `interfaceProperties` for such values. Do the
same for Avalon-MM:

1. In `ipcraft-spec/bus_definitions/avalon_mm.yml` declare `maximumPendingReadTransactions` and
   `maximumPendingWriteTransactions` (integer, minimum 0, no default). The schemas do not change.
2. In `altera_hw_tcl.j2` write these values if they are set. Without them the output stays as today.
3. In the `.ip.yml` of the core:

   ```yaml
   - name: mem
     type: ipcraft:busif:avalon_mm:1.0
     mode: master
     interfaceProperties: { maximumPendingReadTransactions: 32 }
   ```

With one such line for each of the four masters in `hdmi_preview`, `cam_frame_writer` and `temporal_denoise`, and without its own
template, all 24 `_hw.tcl` files of `cvsoc-ipcraft` (`ip/` and `ip_sv/`) have the same content as today. Only two lines change
places, and a few empty lines go away. So `cvsoc-ipcraft` can delete its template.

The importer of `_hw.tcl` files reads both properties. It also writes the values 0 and 1 to the new `.ip.yml`, because it cannot
tell them from a choice.

## D. Smaller points

- **Registers before the first reset.** In VHDL the registers have their reset values from power-up
  (`signal regs : t_regs_sw2hw := C_REGS_SW2HW_RESET`). In `register_file.sv.j2` they have no initial value. A core that is used
  before its first reset reads 0 there and 4 in VHDL, for example `STRENGTH` of `temporal_denoise`. With a reset after
  power-up there is no difference.
- **A missing file.** If a file with `managed: false` does not exist, `ipcraft generate` ends without a message. A warning
  would help: the core is not complete.
- **Quartus warning 10036** for each Avalon-MM core in SystemVerilog: `waitrequest_int` in `bus_avmm.sv.j2` gets a value but
  is never read if the interface has no `waitrequest`. It does no harm.
- **`cocotbext-axi`.** Without this Python package four tests of `register-arrays-banked` fail. With it they pass.

## Not tested

- AXI4-Lite, AXI4 and AXI-Stream on the board. For masters and streams IPCraft generates only the ports.
- Register arrays on the board. None of the cores has one.
- Active-low resets and other bus widths than 32 bits on the board.
