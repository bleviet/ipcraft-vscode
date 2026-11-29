# Build an FPGA IP with IPCraft

This ten-part tutorial series builds a complete Avalon-MM LED controller IP core
from an empty folder to a running Cyclone V FPGA on a Terasic DE10-Nano board.

You start with two readable YAML files — an IP core specification (`.ip.yml`)
and a register map (`.mm.yml`) — and let IPCraft generate the VHDL, the register
file, the Avalon-MM bus wrapper, the cocotb testbench, the Platform Designer
component, and the register documentation. You only write the user logic.

## Series roadmap

Each part adds one focused step and has a matching starting checkpoint under
`examples/tutorial/led/` in the repository, so you can start from Part 1 or jump
straight into any part.

| Part | Title | Starting checkpoint | Extra tools needed |
|---|---|---|---|
| 1 | [What we'll build](01-what-we-build.md) | — | None |
| 2 | [Create the core](02-create-the-core.md) | `examples/tutorial/led/02-create-the-core/` | VS Code + IPCraft |
| 3 | [Add the registers](03-add-the-registers.md) | `examples/tutorial/led/03-add-the-registers/` | VS Code + IPCraft |
| 4 | [Generate the RTL](04-generate-the-rtl.md) | `examples/tutorial/led/04-generate-the-rtl/` | VS Code + IPCraft |
| 5 | [Write the user logic](05-write-the-user-logic.md) | `examples/tutorial/led/05-write-the-user-logic/` | VS Code + IPCraft |
| 6 | [Verify in simulation](06-verify-in-simulation.md) | `examples/tutorial/led/06-verify-in-simulation/` | GHDL, Python 3.10+, `cocotb`, `pytest` |
| 7 | [Grow the design](07-grow-the-design.md) | `examples/tutorial/led/07-grow-the-design/` | VS Code + IPCraft (GHDL/cocotb optional to re-simulate) |
| 8 | [Into a system](08-into-a-system.md) | `examples/tutorial/led/08-into-a-system/` | VS Code + IPCraft |
| 9 | [Build with Quartus](09-build-with-quartus.md) | `examples/tutorial/led/09-build-with-quartus/` | Quartus Prime 24.x+ (or Docker); `make`, CMake, and RISC-V GCC for Nios V software |
| 10 | [On the board](10-on-the-board.md) | `examples/tutorial/led/10-on-the-board/` | DE10-Nano board with USB-Blaster II, Quartus Prime + System Console |

## How the checkpoints work

Each checkpoint folder in `examples/tutorial/led/` contains the project as it
stands at the **start** of that part. Only hand-written files are committed
(spec files, user logic in `rtl/led_controller_avmm_core.vhd`, system scripts,
board files, software, and debug scripts). Generated files (`rtl/` other than
`_core.vhd`, `tb/`, `docs/`, and `altera/led_controller_avmm_hw.tcl`) are
omitted.

If you jump directly into Part 5 or later from its checkpoint folder, run
**IPCraft: Scaffold Project (RTL + EDA packaging + Testbench)** (with VHDL and
the Quartus target) first so the generated files exist on disk. From Part 6
onward, keep the existing `rtl/led_controller_avmm_core.vhd` when the staging
review prompts you — IPCraft protects it (`Keep`) by default.

## Related documentation

- [Install and first steps](../../introduction/install.md)
- [Case study: DE10-Nano](../de10-nano-case-study.md) — high-level overview of
  the finished reference design in `examples/led_avmm/`
- [Generating a Project](../../how-to/generating-a-project.md)
- [Running a Cocotb Simulation](../../how-to/run-cocotb-simulation.md)
- [Viewing a System Design](../../how-to/view-a-system-design.md)
- [Using the Data Inspector](../../how-to/use-data-inspector.md)

---

**Start the series:** [Part 1: What we'll build →](01-what-we-build.md)
