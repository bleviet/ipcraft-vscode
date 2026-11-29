# Part 9: Build with Quartus

In this part you build the complete DE10-Nano board design with Quartus Prime,
review the fitter and timing summaries, overlay per-block resource usage onto
the System Viewer diagram in IPCraft, and compile the Nios V firmware.

## Starting point

Open `examples/tutorial/led/09-build-with-quartus/` inside your
`ipcraft-vscode` checkout. The Quartus project script references the shared
`examples/common/ip/power_on_reset/power_on_reset_generator.vhd` relative to
the repository tree (`../../../../../common/...` from `altera/quartus/`), so
keep this checkpoint inside `examples/tutorial/led/` — or, if copying outside
the repository, preserve the `<root>/tutorial/led/<checkpoint>` and
`<root>/common` directory layout.

Checkpoint 09 adds three areas on top of Part 8:

- `altera/hdl/de10_nano_top.vhd` — board top-level entity connecting the 50 MHz
  oscillator (`fpga_clk1_50`), a 1 ms power-on reset generator, and the
  `led_avmm_system` instance to the 8 physical LEDs (`led[7:0]`)
- `altera/quartus/` — `de10_nano_project.tcl`, `de10_nano_pin_assignments.tcl`,
  `de10_nano.sdc`, and `Makefile`
- `software/` — portable LED demo (`software/app/led_demo.c`) plus the Nios V
  HAL platform layer (`software/platform/niosv/`)

> **Starting from the checkpoint?** Run **IPCraft: Scaffold Project (RTL + EDA
> packaging + Testbench)** (VHDL, Quartus target, DE10-Nano) first and leave
> `rtl/led_controller_avmm_core.vhd` set to **Keep** so `rtl/` and
> `altera/led_controller_avmm_hw.tcl` exist on disk.

## Prerequisites

- Intel/Altera Quartus Prime 24.x or newer (`quartus_sh`, `qsys-script`,
  `qsys-generate`, `niosv-bsp`, `niosv-app` on `PATH`, or `QUARTUS_ROOTDIR`
  set; tested with Quartus Prime Lite 25.1std). Alternatively, the Makefile can
  run inside a local Docker image (`USE_DOCKER=1`).
- For `make software`: CMake, GNU `make`, and the Nios V RISC-V GNU toolchain
  (`riscv32-unknown-elf-gcc` on `PATH`).

## 1. Inspect the board top level and Makefile

1. Open `altera/hdl/de10_nano_top.vhd`. It instantiates
   `power_on_reset_generator` (holding reset high for 1 ms at 50 MHz) and
   `led_avmm_system`, routing `led_external_connection_led` directly to the
   board's `led(7 downto 0)` pins.
2. Open `altera/quartus/Makefile`. Notice how the default target (`make`) runs
   three stages automatically:

    - `qsys` — runs `qsys-script` with `--search-path=<altera dir>,$` (which
      resolves `..,$` from `altera/qsys/` to find IPCraft's
      `altera/led_controller_avmm_hw.tcl`) and `qsys-generate --synthesis=VHDL`
    - `project` — runs `quartus_sh -t de10_nano_project.tcl` to create the
      Cyclone V `5CSEBA6U23I7` project and apply DE10-Nano pin assignments
    - `compile` — runs `quartus_sh --flow compile led_avmm -c de10_nano`

## 2. Build the FPGA hardware

Open an integrated terminal (``Ctrl+` ``), change into `altera/quartus/`, and
run `make`:

```bash
cd altera/quartus
make
```

Platform Designer generates `led_avmm_system_gen/`, and Quartus runs Analysis &
Synthesis, the Fitter, the Assembler (writing `de10_nano.sof`), and the Timing
Analyzer. After a few minutes, compilation finishes with:

```text
Info (293000): Quartus Prime Full Compilation was successful. 0 errors, ...
```

## 3. Check the fit and timing summaries

Use Quick Open (`Ctrl+P` / `Cmd+P`) to inspect the two Quartus summary reports
in `altera/quartus/`:

1. **`de10_nano.fit.summary`** — the entire Nios V system plus your LED
   controller uses roughly 5% of the Cyclone V device:

    ```text
    Fitter Status : Successful
    Family : Cyclone V
    Device : 5CSEBA6U23I7
    Logic utilization (in ALMs) : 2,255 / 41,910 ( 5 % )
    Total registers : 3096
    Total pins : 9 / 314 ( 3 % )
    Total block memory bits : 396,288 / 5,662,720 ( 7 % )
    Total RAM Blocks : 52 / 553 ( 9 % )
    Total DSP Blocks : 0 / 112 ( 0 % )
    ```

    *(Exact ALM counts can vary slightly across Quartus builds.)*

2. **`de10_nano.sta.summary`** — verify that every slack across all four
   operating corners (Slow/Fast, 100°C/-40°C) is positive and `TNS` is `0.000`
   for both `fpga_clk1_50` and `altera_reserved_tck` (for example, Slow 100°C
   setup slack is `~7.6 ns` on `fpga_clk1_50`).

## 4. Inspect per-block resource usage in the System Viewer

1. Open `altera/qsys/led_avmm_system.tcl` and press `Ctrl+Shift+V`
   (`Cmd+Shift+V` on macOS) to open the **System Viewer**.
2. Click **Fit**, then click **Resources** in the toolbar and open the
   **Resources** tab in the bottom panel.
3. Because the Quartus report lives in the sibling `altera/quartus/` folder
   rather than next to `led_avmm_system.tcl`, click **Choose Folder...**, navigate
   to `altera/quartus/`, and confirm.
4. Click the `led_ctrl` row in the **Resources** table to select it on the
   diagram.

Each block now displays its post-fit logic usage directly on the canvas. Your
`led_ctrl` peripheral takes only about **1.0%** of the design (~22.5 ALMs and
47 registers), while `niosv` accounts for ~82% and `mm_interconnect_0` ~14%.

> **CLI alternative:** You can generate the same Markdown resource breakdown
> from the terminal with:
>
> ```bash
> ipcraft resources ../qsys/led_avmm_system.tcl de10_nano.fit.rpt \
>   --capacity de10_nano.fit.summary
> ```

## 5. Build the Nios V software

Back in the terminal inside `altera/quartus/`, build the Nios V HAL BSP and the
LED demo application (`software/app/led_demo.c`):

```bash
make software
```

This runs `niosv-bsp`, `niosv-app`, and `cmake --build`, producing
`software/platform/niosv/build/led_avmm_demo.elf` and `onchip_mem.hex`:

```text
[ 97%] Built target led_avmm_demo.elf
led_avmm_demo.elf
 * 31.61 KB - Program size (code + initialized data).
 * 10.54 KB - Free for stack + heap.
[100%] Built target create-hex
```

## What to check

- `altera/quartus/de10_nano.sof` is generated with zero errors and positive
  timing slack on every clock and corner.
- The System Viewer's **Resources** view shows `led_ctrl` at ~1% of design
  ALMs.
- `software/platform/niosv/build/led_avmm_demo.elf` compiles cleanly and fits
  inside the 48 KB on-chip memory.

---

**Previous:** [← Part 8: Into a system](08-into-a-system.md) · **Series:** [Overview](index.md) · **Next:** [Part 10: On the board →](10-on-the-board.md)
