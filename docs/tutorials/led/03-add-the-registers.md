# Part 3: Add the Registers

In this part you create the register map for the LED controller, define the
`VERSION` and `LED_PATTERN` registers with their bit fields, inspect the layout
in the bit-field visualizer, and link the register map to the `S_AVMM` bus
interface.

## Starting point

Continue from your folder at the end of Part 2, or open
`examples/tutorial/led/03-add-the-registers/`, which contains
`led_controller_avmm.ip.yml` with no register map yet.

## Prerequisites

- VS Code with the IPCraft extension installed.

## 1. Create the register map file

1. Open `led_controller_avmm.ip.yml` in VS Code.
2. Open the Command Palette (`Ctrl+Shift+P` / `Cmd+Shift+P`) and run
   **IPCraft: New Register Map**.
3. Accept the suggested file name (`led_controller_avmm.mm.yml`) next to the
   `.ip.yml` file.

The **Memory Map editor** opens with a starter memory map, one address block,
and one register.

## 2. Name the map and address block

1. In the left outline, select the root memory map node, press `e` to rename it,
   type `LED_AVMM_CSR`, and press `Enter`.
2. Select the address block underneath it, press `e`, type `CSR` (for control
   and status registers), and press `Enter`.

## 3. Define the `VERSION` register (offset `0x00`)

1. Select the first register in the outline, press `e`, type `VERSION`, and
   press `Enter`.
2. Double-click the starter description (`Control register`) in the header
   strip, click into the input, select all (`Ctrl+A` / `Cmd+A`), replace it with
   `IP version`, and press `Enter`.
3. Edit the first bit field in the fields table (press `e` to edit, `Tab` to
   move between columns):

    - **Name:** `MINOR`
    - **Bits:** `[7:0]` (high bit `7`, low bit `0`)
    - **Access:** `read-only`
    - **Reset:** `0`
    - **Description:** clear the placeholder text

4. With the `MINOR` row selected, press `o` to insert a new field below it and
   enter:

    - **Name:** `MAJOR`
    - **Bits:** `[15:8]` (high bit `15`, low bit `8`)
    - **Access:** `read-only`
    - **Reset:** `1`

Together, `MAJOR=1` and `MINOR=0` give `VERSION` a reset value of `0x00000100`.

## 4. Add the `LED_PATTERN` register (offset `0x04`)

1. Select `VERSION` in the outline and press `o` to add a new register after it
   (IPCraft assigns offset `0x04` automatically).
2. Press `e`, type `LED_PATTERN`, and press `Enter`.
3. Select `LED_PATTERN`, double-click *No description* in the header strip,
   click into the input, type `LED output pattern`, and press `Enter`.
4. Move focus into the fields table (press `ArrowRight`) and press `o` to add a
   field:

    - **Name:** `PATTERN`
    - **Bits:** `[7:0]` (high bit `7`, low bit `0`)
    - **Access:** `read-write` (the default for new fields)
    - **Reset:** `0`
    - **Description:** `Bit N drives LED[N]`

## 5. Check the layout in the bit-field visualizer

Click `VERSION` and `LED_PATTERN` in the outline and hover over the segments in
the **bit-field visualizer** above the table:

- `VERSION` shows `MINOR` in bits `7:0` and `MAJOR` in bits `15:8` (bits `31:16`
  are reserved).
- `LED_PATTERN` shows `PATTERN` in bits `7:0` (bits `31:8` are reserved).

Hovering any segment highlights the corresponding row in the fields table.

## 6. Save and inspect the YAML

Press `Ctrl+S` (`Cmd+S` on macOS) to save `led_controller_avmm.mm.yml`, then
click **Open as Text Editor** in the editor title bar to review the plain YAML:

```yaml
- name: LED_AVMM_CSR
  description: Description of this memory map
  addressBlocks:
    - name: CSR
      offset: 0
      usage: register
      defaultRegWidth: 32
      registers:
        - name: VERSION
          offset: 0
          access: read-write
          description: "IP version"
          fields:
            - name: MINOR
              bits: "[7:0]"
              access: read-only
            - name: MAJOR
              bits: "[15:8]"
              access: read-only
              resetValue: 1
        - name: LED_PATTERN
          offset: 4
          description: "LED output pattern"
          fields:
            - name: PATTERN
              bits: "[7:0]"
              access: read-write
              resetValue: 0
              description: "Bit N drives LED[N]"
```

## 7. Link the register map to the `S_AVMM` bus

1. Switch back to the `led_controller_avmm.ip.yml` visual editor tab.
2. Click the `S_AVMM` bus bundle on the canvas.
3. In the inspector, click **Browse .mm.yml file** next to the memory map
   reference and pick `led_controller_avmm.mm.yml`.
4. Confirm that **Map Name** fills in with `LED_AVMM_CSR`.
5. Press `Ctrl+S` (`Cmd+S` on macOS) to save `led_controller_avmm.ip.yml`.

IPCraft adds `memoryMapRef: LED_AVMM_CSR` to `S_AVMM` and a `memoryMaps` import
entry at the bottom of `led_controller_avmm.ip.yml`:

```yaml
    memoryMapRef: LED_AVMM_CSR
memoryMaps:
  - name: LED_AVMM_CSR
    import: led_controller_avmm.mm.yml
```

## What to check

- `led_controller_avmm.mm.yml` defines `VERSION` at offset `0` (`MINOR[7:0]`
  reset `0`, `MAJOR[15:8]` reset `1`) and `LED_PATTERN` at offset `4`
  (`PATTERN[7:0]`).
- `led_controller_avmm.ip.yml` links `S_AVMM` to `LED_AVMM_CSR` via
  `led_controller_avmm.mm.yml`.
- Both files match `examples/tutorial/led/04-generate-the-rtl/`.

For more keyboard shortcuts in the register map editor, see
[Memory-mapped registers](../memory-mapped-registers.md) and
[Keyboard shortcuts](../../reference/keyboard-shortcuts.md).

---

**Previous:** [← Part 2: Create the core](02-create-the-core.md) · **Series:** [Overview](index.md) · **Next:** [Part 4: Generate the RTL →](04-generate-the-rtl.md)
