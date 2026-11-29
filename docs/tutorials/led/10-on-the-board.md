# Part 10: On the Board

In this final part you build the debug variant of the DE10-Nano system, program
the Cyclone V FPGA over JTAG, read and write your registers directly through
System Console, decode a live `EVENTS` register value in IPCraft's **Data
Inspector**, and download the Nios V program to watch the running light on the
board.

## Starting point

Open `examples/tutorial/led/10-on-the-board/` inside your `ipcraft-vscode`
checkout (like Part 9, the project references `examples/common/`). It adds the
System Console scripts under `altera/debug/` on top of Part 9:

- `altera/debug/read_all_registers.tcl` — reads `VERSION`, `LED_PATTERN`, and
  `EVENTS` from base address `0x00010010` and decodes their fields
- `altera/debug/write_led_pattern.tcl` — writes a pattern to `LED_PATTERN`,
  reads it back, and verifies the match
- `altera/debug/debug_console.py` — Python CLI driving `system-console --cli`
  using register names directly from `led_controller_avmm.mm.yml`

> **Starting from the checkpoint?** Run **IPCraft: Scaffold Project (RTL + EDA
> packaging + Testbench)** (VHDL, Quartus target, DE10-Nano) first and leave
> `rtl/led_controller_avmm_core.vhd` set to **Keep** so `rtl/` and
> `altera/led_controller_avmm_hw.tcl` exist on disk.

## Prerequisites

- Terasic DE10-Nano board connected over USB-Blaster II (verify with
  `jtagconfig`; device index `2` is the Cyclone V FPGA)
- Intel/Altera Quartus Prime 24.x or newer (with `quartus_sh`, `quartus_pgm`,
  `system-console`, `niosv-download`, and `juart-terminal`)
- CMake, GNU `make`, and the Nios V RISC-V GNU toolchain
  (`riscv32-unknown-elf-gcc`) on `PATH` for the firmware build and download
- VS Code with the IPCraft extension (for the Data Inspector step)

> **No board attached?** You can still inspect `led_avmm_system_debug.tcl`,
> compile the debug bitstream with `make debug-build`, inspect
> `python3 ../debug/debug_console.py list`, and decode sample values (such as
> `0x00000003`) in the Data Inspector completely offline.

## 1. Inspect the debug system script

Open `altera/qsys/led_avmm_system_debug.tcl`. It is identical to
`led_avmm_system.tcl`, except that it instantiates an `altera_jtag_avalon_master`
(`jtag_debug_master`) as a second Avalon-MM master connected to
`led_ctrl.S_AVMM` (at base address `0x00010010`), `onchip_mem.s1`, and
`sysid.control_slave`:

```tcl
add_instance jtag_debug_master altera_jtag_avalon_master
```

Platform Designer automatically inserts Avalon-MM arbitration so both the Nios V
processor and System Console can access `led_ctrl` safely.

## 2. Build and program the debug bitstream

Open an integrated terminal (``Ctrl+` ``), change into `altera/quartus/`, and
build the debug system:

```bash
cd altera/quartus
make debug-build
```

Platform Designer generates the debug `.qsys` system and Quartus runs Analysis
& Synthesis, the Fitter, the Assembler, and Timing Analysis:

- **Fitter:** ~6% Cyclone V logic utilization (~2,672 / 41,910 ALMs, ~3,618
  registers)
- **Timing:** all 40 slacks positive across all corners
- **Output:** `de10_nano.sof`

Program the FPGA over JTAG (volatile SRAM configuration — flash and HPS are
untouched):

```bash
make debug-program
```

> **WSL2 note:** If Quartus runs inside WSL2 and the USB-Blaster II is shared
> via `usbipd-win`, pass `USBIPD_BUSID=<id>` (from `usbipd.exe list`) to any
> JTAG target.

Confirm the programmer ends with:

```text
Info: Quartus Prime Programmer was successful. 0 errors, 0 warnings
```

## 3. Write `LED_PATTERN` and read all registers

Write `0xA5` (`10100101` in binary) to `LED_PATTERN`:

```bash
make debug-write-led VALUE=0xA5
```

System Console writes `0xA5` to `0x00010014`, reads it back, and confirms:

```text
@@WROTE LED_PATTERN 0xA5
@@READBACK RAW: 0x000000a5
@@READBACK LED_PATTERN 0xA5
@@VERIFY PASS
```

Look at the DE10-Nano board: four of the eight LEDs (`LED[7]`, `LED[5]`,
`LED[2]`, `LED[0]`) light up, matching `0xA5`.

Now read all three registers:

```bash
make debug-read-all
```

Expected output:

```text
@@RESULT VERSION 0x00000100
@@DECODE VERSION MAJOR=1 MINOR=0
@@RESULT LED_PATTERN 0x000000a5
@@DECODE LED_PATTERN PATTERN=0xA5 (binary: 10100101)
@@RESULT EVENTS 0x00000003
@@DECODE EVENTS HEARTBEAT_ACTIVE=1 HEARTBEAT_TOGGLED=1
```

## 4. Poll `EVENTS` and test write-one-to-clear

Poll `EVENTS` eight times:

```bash
make debug-poll REG=EVENTS COUNT=8 INTERVAL=0.5
```

Example output:

```text
Polling EVENTS 8 times, every 0.5s:
  [  1/8] EVENTS = 0x00000002
  [  2/8] EVENTS = 0x00000003
  [  3/8] EVENTS = 0x00000003
  [  4/8] EVENTS = 0x00000002
  [  5/8] EVENTS = 0x00000003
  [  6/8] EVENTS = 0x00000002
  [  7/8] EVENTS = 0x00000003
  [  8/8] EVENTS = 0x00000002
```

Bit 0 (`HEARTBEAT_ACTIVE`) alternates between `0` and `1` as the 26-bit counter
toggles every ~0.67 s, while bit 1 (`HEARTBEAT_TOGGLED`) stays latched at `1`
(so values alternate between `0x2` and `0x3`).

Now write `0x2` to `EVENTS` to clear the W1C `HEARTBEAT_TOGGLED` bit, then read
`EVENTS` again a moment later. Because calling `debug_console.py` directly
bypasses the `Makefile`'s environment wrapper, make sure `system-console`
(`<quartus>/sopc_builder/bin`) is on `PATH` first — for example,
`export PATH="$(dirname "$(command -v quartus_sh)")/../sopc_builder/bin:$PATH"`
(or `"$QUARTUS_ROOTDIR/sopc_builder/bin"` if you use `QUARTUS_ROOTDIR`; with
`USE_DOCKER=1`, run `debug_console.py` inside the Quartus container instead):

```bash
python3 ../debug/debug_console.py --timeout 60 write EVENTS 0x2
python3 ../debug/debug_console.py --timeout 60 read EVENTS
```

Example output:

```text
Wrote EVENTS = 0x00000002, readback = 0x00000000 [PASS]
```

and on the subsequent read:

```text
EVENTS = 0x00000003 (3)
```

Because bit 0 (`HEARTBEAT_ACTIVE`) toggles every ~0.67 s, it can be either `0`
or `1` on any read — only bit 1 (`HEARTBEAT_TOGGLED`) is fixed by this check:
immediately after writing `0x2`, the same System Console session reads bit 1
back as `0` (`readback = 0x00000000` or `0x00000001`, `[PASS]`). By the next
command, another heartbeat edge has already occurred and re-latched bit 1 to `1`
(`0x00000002` or `0x00000003`).

## 5. Decode the captured value in the Data Inspector

1. Copy the hex value printed by the `read EVENTS` command (for example,
   `0x00000003`).
2. Open the Command Palette (`Ctrl+Shift+P` / `Cmd+Shift+P`) and run
   **IPCraft: Open Register or Port in Data Inspector**.
3. Type `EVENTS` and press `Enter`.
4. Paste `0x00000003` into the **Literal** input and press `Enter`.
5. Click the **Fields** tab in the inspector.

The Data Inspector decodes every bit by name straight from
`led_controller_avmm.mm.yml`:

- `HEARTBEAT_ACTIVE` (`[0:0]`): `1`
- `HEARTBEAT_TOGGLED` (`[1:1]`): `1`

For more on decoding captured hardware values, see
[Using the Data Inspector](../../how-to/use-data-inspector.md).

## 6. Run the Nios V LED animation

1. Split the integrated terminal (`Ctrl+Shift+5` / `Cmd+\`, or **Terminal:
   Split Terminal**) so you have two terminal panes side by side, both in
   `altera/quartus/`.
2. In the right pane, start the JTAG UART console first so you capture the
   earliest log lines:

    ```bash
    make terminal
    ```

    Wait for `juart-terminal: connected to hardware target using JTAG UART`.

3. In the left pane, download and start the Nios V ELF (pass
   `DOWNLOAD_FLAGS="-o -g"` when using OpenOCD + `riscv32-unknown-elf-gdb`
   instead of Ashling RiscFree):

    ```bash
    make download-elf DOWNLOAD_FLAGS="-o -g"
    ```

    In the JTAG UART pane, `led_demo.c` prints (example output — `EVENTS` may be
    `0x2` or `0x3` depending on bit 0 at startup):

    ```text
    led_demo VERSION 0x100
    led_demo LED_PATTERN 0xa5
    led_demo running light, EVENTS 0x2
    ```

    On the DE10-Nano, the LEDs hold `0xA5` for one second and then sweep a single
    lit LED back and forth across `LED[0]`–`LED[7]`.

4. While the Nios V program is running, read all registers from the left pane:

    ```bash
    make debug-read-all
    ```

    `LED_PATTERN` now shows whichever single LED bit is lit at that instant (for
    example, `0x40`, binary `01000000`), while `VERSION` remains `0x00000100`
    and `EVENTS` continues tracking the hardware heartbeat.

> **Returning to the non-debug build:** `make debug-build` overwrites
> `altera/qsys/led_avmm_system.qsys`. Run `make clean` before running `make`
> again if you want to rebuild the non-debug system from Part 9.

## Series complete

From an empty folder and two YAML files, you created an Avalon-MM IP core,
defined and grew its register map, verified it in GHDL + cocotb simulation,
inspected its Nios V system diagram and resource breakdown in IPCraft, compiled
a timing-clean Cyclone V bitstream, and exercised the live hardware registers on
a DE10-Nano board.

## Where to go next

- [Case study: DE10-Nano](../de10-nano-case-study.md) — reference architecture
  summary of `examples/led_avmm/`
- [Tutorial: version an IP core and its registers](../version-an-ip-core.md) —
  automate hardware version fields with `$version` and `versionHistory`
- [Tutorial: build and verify a scaffold pack](../build-and-verify-a-scaffold-pack.md)
  — customize generated templates for your team

---

**Previous:** [← Part 9: Build with Quartus](09-build-with-quartus.md) · **Series:** [Overview](index.md)
