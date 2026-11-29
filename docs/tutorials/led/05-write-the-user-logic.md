# Part 5: Write the User Logic

In this part you connect the generated `LED_PATTERN` register to the eight board
LEDs by adding a single concurrent assignment in the user-owned core file.

## Starting point

Continue from your generated project at the end of Part 4.

> **Starting from the checkpoint?** Copy
> `examples/tutorial/led/05-write-the-user-logic/` and run **IPCraft: Scaffold
> Project (RTL + EDA packaging + Testbench)** (VHDL, Quartus target, DE10-Nano)
> first so `rtl/` is generated on disk.

## Prerequisites

- VS Code with the IPCraft extension installed.

## 1. Open the user-owned core and inspect the package records

1. Expand `rtl/` in the Explorer and open `rtl/led_controller_avmm_core.vhd`.
   This is the one RTL file that belongs to you; IPCraft protects it during
   regeneration.
2. Open `rtl/led_controller_avmm_pkg.vhd` and inspect the aggregate register
   record types (around line 62):

    ```vhdl
    -- SW -> HW: Registers written by software, read by hardware
    type t_regs_sw2hw is record
      led_pattern : t_reg_led_pattern;
    end record;

    -- HW -> SW: Status registers (RO) + W1C/SC event pulses + hardware-driven value ports
    type t_regs_hw2sw is record
      version : t_reg_version;
    end record;

    constant C_REGS_HW2SW_RESET : t_regs_hw2sw := (
      version => C_REG_VERSION_RESET
    );
    ```

    Software writes to `LED_PATTERN` arrive in `led_controller_avmm_core` through
    `regs_in.led_pattern.pattern`, which is already an 8-bit `std_logic_vector`.

## 2. Drive the `led` output from `regs_in`

Switch back to `rtl/led_controller_avmm_core.vhd`. Right after `begin` (above
the `-- Main Process` banner), add the passthrough assignment:

```vhdl
begin

  -- LED passthrough: software writes to LED_PATTERN drive the LEDs directly.
  led <= regs_in.led_pattern.pattern;

  ----------------------------------------------------------------------------
  -- Main Process
  ----------------------------------------------------------------------------
```

## 3. Why `VERSION` needs no custom logic

Look at the reset branch of `p_main` in `rtl/led_controller_avmm_core.vhd`:

```vhdl
      if rst = '1' then
        -- Reset logic
        regs_out <= C_REGS_HW2SW_RESET;
```

In `rtl/led_controller_avmm_pkg.vhd`, `C_REGS_HW2SW_RESET` initializes
`version => C_REG_VERSION_RESET` (`MAJOR = 1`, `MINOR = 0`, i.e. `0x00000100`).
Because nothing overwrites `regs_out.version`, every software read of `VERSION`
automatically returns the reset values from your register map.

## 4. Save the core

Press `Ctrl+S` (`Cmd+S` on macOS) to save `rtl/led_controller_avmm_core.vhd`.

Because the `example-with-docs` scaffold pack marks `rtl/{{ name }}_core.vhd`
with `managed: false`, future regenerations default to **Keep** and preserve
your edits.

## What to check

- `rtl/led_controller_avmm_core.vhd` matches
  `examples/tutorial/led/06-verify-in-simulation/rtl/led_controller_avmm_core.vhd`.
- If you have GHDL installed, you can optionally confirm the RTL compiles
  cleanly before Part 6 (using a throwaway workdir so `tb/sim_build` stays clean
  for cocotb):

    ```bash
    mkdir -p build/ghdl-check && \
    ghdl -i --std=08 -frelaxed --workdir=build/ghdl-check \
      rtl/led_controller_avmm_pkg.vhd \
      rtl/led_controller_avmm_regs.vhd \
      rtl/led_controller_avmm_core.vhd \
      rtl/led_controller_avmm_avmm.vhd \
      rtl/led_controller_avmm.vhd && \
    ghdl -m --std=08 -frelaxed --workdir=build/ghdl-check -Pbuild/ghdl-check led_controller_avmm && \
    rm -rf build/ghdl-check
    ```

---

**Previous:** [← Part 4: Generate the RTL](04-generate-the-rtl.md) · **Series:** [Overview](index.md) · **Next:** [Part 6: Verify in simulation →](06-verify-in-simulation.md)
