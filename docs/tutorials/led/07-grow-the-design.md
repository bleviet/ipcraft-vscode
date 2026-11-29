# Part 7: Grow the Design

In this part you extend the peripheral with a third register — `EVENTS` — to
expose a hardware heartbeat level and a write-one-to-clear (W1C) change flag.
You regenerate the RTL while IPCraft preserves your existing user logic in
`rtl/led_controller_avmm_core.vhd`, verify consistency, and implement the 26-bit
heartbeat counter.

## Starting point

Continue from your project at the end of Part 6.

> **Starting from the checkpoint?** Copy
> `examples/tutorial/led/07-grow-the-design/` and run **IPCraft: Scaffold
> Project (RTL + EDA packaging + Testbench)** (VHDL, Quartus target, DE10-Nano)
> first, keeping `rtl/led_controller_avmm_core.vhd`.

## Prerequisites

- VS Code with the IPCraft extension installed.
- Optional (to re-run simulation at the end): GHDL, Python 3.10+, `cocotb`, and
  `pytest`.

## 1. Add the `EVENTS` register (offset `0x08`)

1. Open `led_controller_avmm.mm.yml` in the **Memory Map editor**. (Hiding the
   sidebar with `Ctrl+B` / `Cmd+B` gives the fields table more horizontal space.)
2. Select `LED_PATTERN` in the outline and press `o` to insert a new register
   at offset `0x08`.
3. Press `e`, rename it to `EVENTS`, and press `Enter`.
4. Double-click *No description* in the header strip, click into the input, type
   `Heartbeat status and event flags`, and press `Enter`.

## 2. Add `HEARTBEAT_ACTIVE` and `HEARTBEAT_TOGGLED`

1. Click **Toggle layout** in the register map editor toolbar to switch to the
   stacked layout so long field names fit comfortably.
2. Select `EVENTS`, press `ArrowRight` to move into the fields table, press `o`
   to add the first field, and enter:

    - **Name:** `HEARTBEAT_ACTIVE`
    - **Bits:** `[0:0]` (bit `0`)
    - **Access:** `read-only` (hardware drives it, software reads it)
    - **Reset:** leave at default (`0`)
    - **Description:** `Heartbeat level, toggles every 0.67 s`

3. Press `o` to add the second field (IPCraft assigns the next free bit,
   bit `1`), and enter:

    - **Name:** `HEARTBEAT_TOGGLED`
    - **Bits:** `[1]` (bit `1`)
    - **Access:** `read-write-1-to-clear` (software clears the flag by writing
      `1`)
    - **Description:** `Set on every HEARTBEAT_ACTIVE change, write 1 to clear`

4. Click the **pulse button** (**Set monitored field**) on the
   `HEARTBEAT_TOGGLED` row and select `HEARTBEAT_ACTIVE`.

Setting `monitorChangeOf: HEARTBEAT_ACTIVE` tells IPCraft's register-file
generator to synthesize edge detection directly inside
`led_controller_avmm_regs.vhd`: whenever `HEARTBEAT_ACTIVE` changes, the
register file latches `HEARTBEAT_TOGGLED = '1'` until software writes `1` to
bit 1 to clear it.

Press `Ctrl+S` (`Cmd+S` on macOS) to save `led_controller_avmm.mm.yml`. The new
register in YAML looks like:

```yaml
        - name: EVENTS
          offset: 8
          description: "Heartbeat status and event flags"
          fields:
            - name: HEARTBEAT_ACTIVE
              bits: "[0:0]"
              access: read-only
              description: "Heartbeat level, toggles every 0.67 s"
            - name: HEARTBEAT_TOGGLED
              bits: "[1]"
              access: read-write-1-to-clear
              description: "Set on every HEARTBEAT_ACTIVE change, write 1 to clear"
              monitorChangeOf: HEARTBEAT_ACTIVE
```

## 3. Regenerate while keeping your user logic

1. Switch to the `led_controller_avmm.ip.yml` visual editor tab.
2. Make sure **VHDL** is selected and **Toggle XILINX tools** is off (toolbar
   choices are stored in VS Code settings, not in `.ip.yml`).
3. Click **Scaffold Project (RTL + EDA packaging + Testbench)** and select
   **DE10-Nano**.
4. In the **staging review** panel, managed generated files (including the
   updated RTL, testbench manifest, and `docs/led_controller_avmm_datasheet.md`)
   default to **Overwrite**. Inspect the actions for the two protected
   (`managed: false`) files (hover a row to see its action choices):

    - **`rtl/led_controller_avmm_core.vhd`** — defaults to **Keep**. Leave it on
      **Keep** so your LED passthrough logic stays untouched.
    - **`docs/led_controller_avmm_registers.md`** — also protected by default
      (**Keep**). Switch it to **Overwrite** so the Markdown register table is
      updated with `EVENTS`.

5. Click **Confirm & Apply**.
6. Open `docs/led_controller_avmm_registers.md` and confirm that `EVENTS`
   (`0x08`) now appears alongside `VERSION` and `LED_PATTERN`.

## 4. Save and run Consistency Check

1. Return to `led_controller_avmm.ip.yml` and press `Ctrl+S` (`Cmd+S` on macOS)
   to save any updated metadata.
2. Click **Check Consistency** in the toolbar.
3. Confirm the consistency badge reports **Consistent** — the generated RTL and
   `_hw.tcl` match the updated specification.

For details on what Consistency Check verifies, see
[Checking Consistency](../../how-to/check-consistency.md).

## 5. Implement the 26-bit heartbeat counter in the core

Open `rtl/led_controller_avmm_core.vhd`. Your `led <= regs_in.led_pattern.pattern;`
line is still right where you left it. Now wire up `HEARTBEAT_ACTIVE`:

1. Under `-- Internal Signals`, replace `-- Add your internal signals here`
   with the counter constant and signal:

    ```vhdl
    -- Heartbeat: the top bit of a 26-bit counter at 50 MHz toggles every 0.67 s.
    -- The register file sets EVENTS.HEARTBEAT_TOGGLED on every change.
    constant C_HEARTBEAT_DIV_BITS : natural := 26;
    signal heartbeat_counter : unsigned(C_HEARTBEAT_DIV_BITS-1 downto 0) := (others => '0');
    ```

    At 50 MHz, bit 25 flips every `2^25 / 50 MHz ≈ 0.671 s`.

2. In `p_main`, clear the counter in the `if rst = '1' then` branch and replace
   the example comments + `null;` in the `else` branch with the counter
   increment and register-out assignment:

    ```vhdl
    p_main : process(clk)
    begin
      if rising_edge(clk) then
        if rst = '1' then
          -- Reset logic
          regs_out <= C_REGS_HW2SW_RESET;
          heartbeat_counter <= (others => '0');
        else
          heartbeat_counter <= heartbeat_counter + 1;
          regs_out.events_val.heartbeat_active <= heartbeat_counter(heartbeat_counter'high);
        end if;
      end if;
    end process;
    ```

3. Press `Ctrl+S` (`Cmd+S` on macOS) to save `rtl/led_controller_avmm_core.vhd`.

Notice you only drive `regs_out.events_val.heartbeat_active` — the generated
register file (`rtl/led_controller_avmm_regs.vhd`) handles change detection and
write-1-to-clear latching for `HEARTBEAT_TOGGLED` automatically.

## 6. Optional: re-run the simulation

If you have GHDL and cocotb installed, run:

```bash
make -C tb
```

The regenerated `tb/verification_manifest.json` now includes `EVENTS` (and its
W1C semantics), and the test finishes with `TESTS=1 PASS=1 FAIL=0 SKIP=0`.

## What to check

- `led_controller_avmm.mm.yml` and `rtl/led_controller_avmm_core.vhd` match
  `examples/tutorial/led/08-into-a-system/`.
- `docs/led_controller_avmm_registers.md` lists all three registers (`VERSION`,
  `LED_PATTERN`, `EVENTS`).
- Consistency status in the IP Core editor is **Consistent**.

---

**Previous:** [← Part 6: Verify in simulation](06-verify-in-simulation.md) · **Series:** [Overview](index.md) · **Next:** [Part 8: Into a system →](08-into-a-system.md)
