# Part 6: Verify in Simulation

In this part you inspect the generated cocotb testbench and run it with GHDL to
verify that your register map and Avalon-MM wrapper behave as specified.

## Starting point

Continue from your project at the end of Part 5.

> **Starting from the checkpoint?** Copy
> `examples/tutorial/led/06-verify-in-simulation/` and run **IPCraft: Scaffold
> Project (RTL + EDA packaging + Testbench)** (VHDL, Quartus target, DE10-Nano)
> first. Leave `rtl/led_controller_avmm_core.vhd` set to **Keep** in the staging
> review so the LED passthrough logic is preserved.

## Prerequisites

- GHDL with VHDL-2008 support (`ghdl` on `PATH`)
- Python 3.10 or newer with `cocotb` and `pytest` installed (`python3 -m pip
  install cocotb pytest`)

## 1. Inspect the generated `tb/` folder

Expand `tb/` in the Explorer:

- **`tb/led_controller_avmm_test.py`** — the cocotb testbench. It defines
  `@cocotb.test()` `test_register_semantics`, which drives Avalon-MM reads and
  writes and checks reset values, writable masks, read-only fields, reserved
  bits, and byte enables against the register model.
- **`tb/verification_manifest.json`** — a machine-readable summary generated
  from `led_controller_avmm.mm.yml`. The test loads this manifest so it always
  knows the exact offsets, bit masks, access modes, and reset values (`VERSION`
  at offset `0` with `resetValue: 256` / `0x100`, `LED_PATTERN` at offset `4`
  with `writableMask: 255`).
- **`tb/register_model.py`** — the software reference model that compares every
  bus read against the expected state.
- **`tb/Makefile`** — compiles the five VHDL files with GHDL (`--std=08
  -frelaxed`) and launches cocotb.
- **`tb/test_led_controller_avmm_sim.py`** and **`tb/conftest.py`** — a `pytest`
  wrapper around the same cocotb test, also used by VS Code's **Testing** view.

## 2. Run the simulation with `make`

Open an integrated terminal (``Ctrl+` ``) in the project root and run:

```bash
make -C tb
```

GHDL analyzes and elaborates the five VHDL files into `tb/sim_build`, loads the
cocotb VPI module, runs `led_controller_avmm_test.test_register_semantics`, and
writes a waveform file (`tb/led_controller_avmm.ghw`).

Expected summary at the end of the run:

```text
   910.00ns INFO     cocotb.regression                  led_controller_avmm_test.test_register_semantics passed
   910.00ns INFO     cocotb.regression                  **********************************************************************************************************
                                                        ** TEST                                              STATUS  SIM TIME (ns)  REAL TIME (s)  RATIO (ns/s) **
                                                        **********************************************************************************************************
                                                        ** led_controller_avmm_test.test_register_semantics   PASS         910.00           0.00     391949.28  **
                                                        **********************************************************************************************************
                                                        ** TESTS=1 PASS=1 FAIL=0 SKIP=0                                    910.00           0.00     336605.18  **
                                                        **********************************************************************************************************
```

## 3. Optional: run the same test with `pytest`

You can also run the generated `pytest` wrapper from the project root (or from
VS Code's **Testing** view):

```bash
pytest -v tb/
```

Expected output:

```text
tb/test_led_controller_avmm_sim.py::test_register_semantics PASSED       [100%]

============================== 1 passed in 1.33s ===============================
```

## What to check

- `make -C tb` finishes with `TESTS=1 PASS=1 FAIL=0 SKIP=0`.
- `VERSION` reads back `0x00000100` (`MAJOR=1`, `MINOR=0`) and ignores writes;
  `LED_PATTERN` accepts writes to bits `[7:0]` and reads them back cleanly.
- This generated testbench verifies the register map semantics across the
  Avalon-MM bus; you will see the physical LEDs light up on the board in Part
  10.

For tips on adding custom tests or viewing waveforms, see
[Running a Cocotb Simulation](../../how-to/run-cocotb-simulation.md).

---

**Previous:** [← Part 5: Write the user logic](05-write-the-user-logic.md) · **Series:** [Overview](index.md) · **Next:** [Part 7: Grow the design →](07-grow-the-design.md)
