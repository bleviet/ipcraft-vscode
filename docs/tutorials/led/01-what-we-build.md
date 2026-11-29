# Part 1: What We'll Build

This is part 1 of a ten-part series where you build an FPGA IP core with
IPCraft, from an empty folder to a running board.

## The goal

By the end of the series, eight LEDs on a Terasic DE10-Nano board follow a
pattern that software writes into a memory-mapped register you designed, while a
hardware heartbeat counter toggles a status bit and latches a write-one-to-clear
event flag on every edge.

## Everything starts from two YAML files

You describe the entire peripheral in two plain, version-controllable YAML
files:

1. **The IP core (`led_controller_avmm.ip.yml`)** — declares the core's
   identity (VLNV), a `50 MHz` clock (`clk`), an active-high reset (`reset`),
   an 8-bit LED output port (`led[7:0]`), and an Avalon-MM slave bus interface
   (`S_AVMM`) that lets a processor reach the registers.
2. **The register map (`led_controller_avmm.mm.yml`)** — defines the
   control and status registers (`LED_AVMM_CSR`) behind that bus:

    - `VERSION` at offset `0x00` — read-only major (`1`) and minor (`0`) version
      fields.
    - `LED_PATTERN` at offset `0x04` — read-write 8-bit `PATTERN` field where
      bit `N` drives `LED[N]`.
    - `EVENTS` at offset `0x08` (added in Part 7) — a read-only
      `HEARTBEAT_ACTIVE` status bit and a `read-write-1-to-clear`
      `HEARTBEAT_TOGGLED` flag that hardware sets on every change.

## What IPCraft generates — and what you write

From those two YAML files, IPCraft scaffolds the full project structure:

```text
led-controller/
├── led_controller_avmm.ip.yml       # IP core specification (you author)
├── led_controller_avmm.mm.yml       # Register map specification (you author)
├── rtl/
│   ├── led_controller_avmm_pkg.vhd  # Generated types, records, reset constants
│   ├── led_controller_avmm_regs.vhd # Generated register file (decode, W1C, CoS)
│   ├── led_controller_avmm_core.vhd # User-owned core logic (you edit)
│   ├── led_controller_avmm_avmm.vhd # Generated Avalon-MM bus adapter
│   └── led_controller_avmm.vhd      # Generated top-level entity
├── tb/                              # Generated cocotb + pytest testbench
├── altera/                          # Generated Platform Designer _hw.tcl & Quartus scripts
└── docs/                            # Generated Markdown register documentation
```

You never hand-code bus handshake state machines, register address decoders, or
register-map testbenches. You only edit `rtl/led_controller_avmm_core.vhd`,
which IPCraft marks as protected (`managed: false`) so your logic survives every
future regeneration.

## The full workflow across 10 parts

1. **Part 1 (this page):** Overview of the IP core, register map, generated
   artifacts, and tools.
2. **[Part 2: Create the core](02-create-the-core.md):** Create
   `led_controller_avmm.ip.yml` visually with clock, reset, `led[7:0]`, and
   `S_AVMM`.
3. **[Part 3: Add the registers](03-add-the-registers.md):** Create
   `led_controller_avmm.mm.yml` with `VERSION` and `LED_PATTERN`, inspect bit
   fields, and link it to `S_AVMM`.
4. **[Part 4: Generate the RTL](04-generate-the-rtl.md):** Choose the
   `example-with-docs` scaffold pack, VHDL, and the Quartus target, review the
   staged files, and generate the project.
5. **[Part 5: Write the user logic](05-write-the-user-logic.md):** Connect
   `regs_in.led_pattern.pattern` to `led` in `rtl/led_controller_avmm_core.vhd`.
6. **[Part 6: Verify in simulation](06-verify-in-simulation.md):** Compile with
   GHDL and run the generated cocotb register-semantics testbench.
7. **[Part 7: Grow the design](07-grow-the-design.md):** Add the `EVENTS`
   heartbeat register, regenerate while preserving your core logic, check
   consistency, and implement the 26-bit heartbeat counter.
8. **[Part 8: Into a system](08-into-a-system.md):** Inspect the generated
   Platform Designer `_hw.tcl` component and explore the Nios V system diagram
   offline in the System Viewer.
9. **[Part 9: Build with Quartus](09-build-with-quartus.md):** Build the
   Cyclone V bitstream and Nios V firmware, inspect fit and timing summaries,
   and view per-block resource usage in the System Viewer.
10. **[Part 10: On the board](10-on-the-board.md):** Program a DE10-Nano, read
    and write registers via System Console, decode captured values in the Data
    Inspector, and run the Nios V LED animation.

## What you need

- **Parts 2–5, 7, and 8:** VS Code with the IPCraft extension (see
  [Install and first steps](../../introduction/install.md)). No vendor tools or
  FPGA hardware are required.
- **Part 6 (simulation):** GHDL (`--std=08`) and Python 3.10+ with `cocotb` and
  `pytest`.
- **Part 9 (FPGA & software build):** Intel/Altera Quartus Prime Lite 24.x or
  newer (tested with 25.1std), GNU `make`, plus CMake and the Nios V RISC-V GNU
  toolchain (`riscv32-unknown-elf-gcc`) for the software build.
- **Part 10 (hardware run — optional):** A Terasic DE10-Nano board connected via
  USB-Blaster II. Even without hardware, you can follow the debug system script
  and Data Inspector steps offline.

---

**Series:** [Overview](index.md) · **Next:** [Part 2: Create the core →](02-create-the-core.md)
