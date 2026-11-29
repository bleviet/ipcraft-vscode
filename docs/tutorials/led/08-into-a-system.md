# Part 8: Into a System

In this part you inspect the Platform Designer component (`_hw.tcl`) that
IPCraft generated for your core, then open a complete Nios V system script as an
interactive diagram in IPCraft's **System Viewer** — completely offline, without
running Quartus.

## Starting point

Open `examples/tutorial/led/08-into-a-system/`, which holds the finished core
and register map from Part 7 plus two Platform Designer system scripts under
`altera/qsys/`:

- `altera/qsys/led_avmm_system.tcl` — the Nios V/m processor system
- `altera/qsys/led_avmm_system_debug.tcl` — the same system with an extra
  JTAG-to-Avalon-MM master (used in Part 10)

> **Starting from the checkpoint?** Run **IPCraft: Scaffold Project (RTL + EDA
> packaging + Testbench)** (VHDL, Quartus target, DE10-Nano) first and keep
> `rtl/led_controller_avmm_core.vhd`, so `altera/led_controller_avmm_hw.tcl` and
> `rtl/` exist on disk.

## Prerequisites

- VS Code with the IPCraft extension installed (Quartus is **not** required for
  this part).

## 1. Inspect the generated Platform Designer component

Expand `altera/` in the Explorer and open `altera/led_controller_avmm_hw.tcl`.

IPCraft generated four Platform Designer interfaces directly from your `.ip.yml`:

- `add_interface clk clock end` — 50 MHz clock sink (`clk`)
- `add_interface reset reset end` — active-high reset (synchronous deassert,
  associated with `clk`)
- `add_interface S_AVMM avalon end` — Avalon-MM slave (`addressUnits WORDS`,
  ports `avs_address[1:0]`, `avs_read`, `avs_write`, `avs_byteenable[3:0]`,
  `avs_writedata[31:0]`, `avs_readdata[31:0]`)
- `add_interface led conduit end` — 8-bit LED output conduit (`led[7:0]`)

Scroll to the bottom (`# File Sets`): both `QUARTUS_SYNTH` and `SIM_VHDL` list
all five RTL files in compilation order, with `../rtl/led_controller_avmm.vhd`
marked `TOP_LEVEL_FILE`.

## 2. Open the Nios V system as a diagram

1. Expand `altera/qsys/` and open `altera/qsys/led_avmm_system.tcl`.
2. Press `Ctrl+Shift+V` (`Cmd+Shift+V` on macOS), or run **IPCraft: Open as
   System Diagram** from the Command Palette.
3. Press `Ctrl+B` (`Cmd+B` on macOS) to hide the sidebar and click **Fit** in
   the diagram toolbar.

IPCraft parses the `qsys-script` Tcl file statically and draws the entire system
without invoking Quartus:

- `clk_0` (`altera_clock_bridge`, 50 MHz) and `reset_bridge`
  (`altera_reset_bridge`, active-high)
- `niosv` (`intel_niosv_m` RISC-V soft processor)
- `onchip_mem` (`altera_avalon_onchip_memory2`, 48 KB for instructions and data)
- `jtag_uart` (`altera_avalon_jtag_uart`)
- `sysid` (`altera_avalon_sysid_qsys`)
- `led_ctrl` (`led_controller_avmm` — your IPCraft core, resolved from
  `altera/led_controller_avmm_hw.tcl` and `led_controller_avmm.ip.yml`)

All peripherals share the `niosv.data_manager` Avalon-MM bus, while
`led_ctrl.led` is exported to the top-level conduit `led_external_connection`.

## 3. Inspect `led_ctrl` details

1. Click **Toggle Details** in the diagram toolbar.
2. Click the `led_ctrl` block on the canvas.

The **Details** panel shows the instance type (`led_controller_avmm`), every
pin (`clk`, `reset`, `S_AVMM`, `led`) with its connected net, and a direct link
to `led_controller_avmm.ip.yml` and the line in `led_avmm_system.tcl` that
instantiates it.

## 4. Check the address map

Click **Toggle Bottom Panel** to open the **Address map** tab. Hover or click
the `led_ctrl.S_AVMM` row to highlight it on the canvas.

The address map on `niosv.data_manager` places the peripherals at:

| Base address | Instance / interface | Purpose |
|---|---|---|
| `0x00000000` | `onchip_mem.s1` | 48 KB on-chip instruction + data RAM |
| `0x00010010` | `led_ctrl.S_AVMM` | `VERSION` (`+0x00`), `LED_PATTERN` (`+0x04`), `EVENTS` (`+0x08`) |
| `0x00010100` | `jtag_uart.avalon_jtag_slave` | JTAG UART console |
| `0x00010108` | `sysid.control_slave` | System ID |
| `0x00010140` | `niosv.timer_sw_agent` | Software timer and interrupt agent |
| `0x00020000` | `niosv.dm_agent` | Nios V debug module |

The base address `0x00010010` is what the Nios V software (Part 9) and System
Console scripts (Part 10) use to access your registers.

## 5. Check clocks, resets, and unconnected pins

1. Click **Clocks and resets** in the toolbar and switch between the **Clocks**
   and **Resets** tabs:

    - Every block — including `led_ctrl` and `niosv` — runs in the single 50 MHz
      `clk_0.out_clk` domain and shares `reset_bridge.out_reset`.
    - IPCraft reports **zero** clock-domain or reset-domain crossings.

2. Click **Unconnected pins** in the toolbar:

    - `led_ctrl` has **zero** unconnected pins: `clk`, `reset`, and `S_AVMM` are
      wired internally, and its `led` conduit reaches the exported
      `led_external_connection` port at the top level.
    - The six vendor IP blocks (`altera_*` / `intel_*`) are marked unchecked
      because their internal pin definitions live inside Quartus rather than the
      workspace.

## What to check

- `altera/led_controller_avmm_hw.tcl` defines `clk`, `reset`, `S_AVMM`, `led`,
  and lists all five RTL files.
- The System Viewer renders `altera/qsys/led_avmm_system.tcl` cleanly offline,
  shows `led_ctrl.S_AVMM` at `0x00010010`, reports no clock/reset crossings,
  and shows zero unconnected pins on `led_ctrl`.

For all System Viewer capabilities (isolation, signal tracing, diffing), see
[Viewing a System Design](../../how-to/view-a-system-design.md).

---

**Previous:** [← Part 7: Grow the design](07-grow-the-design.md) · **Series:** [Overview](index.md) · **Next:** [Part 9: Build with Quartus →](09-build-with-quartus.md)
