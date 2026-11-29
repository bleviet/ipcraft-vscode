# Part 2: Create the Core

In this part you create the IP core specification from scratch: its identity
(VLNV), a 50 MHz clock, an active-high reset, an 8-bit `led` output port, and
an Avalon-MM slave bus interface (`S_AVMM`).

## Starting point

Start from an empty folder (or copy `examples/tutorial/led/02-create-the-core/`
and open it in VS Code).

## Prerequisites

- VS Code with the IPCraft extension installed.

## 1. Create the `.ip.yml` file

1. Open your empty project folder in VS Code.
2. Open the Command Palette (`Ctrl+Shift+P` / `Cmd+Shift+P`) and run
   **IPCraft: New IP Core**.
3. When prompted for the file name, replace the suggested `new_ip_core.ip.yml`
   with `led_controller_avmm.ip.yml` (or simply `led_controller_avmm`) and press
   `Enter`.

The visual **IP Core editor** opens with a blank core block on the canvas.

## 2. Set the core identity and description

1. Click the center IP block on the canvas to open its properties in the
   inspector panel.
2. Set the VLNV fields (the **Name** `led_controller_avmm` is already filled in
   from the file name, and **Version** defaults to `1.0.0`):

    - **Vendor:** `ipcraft-examples`
    - **Library:** `peripherals`

3. In **Description**, enter:

    ```text
    Avalon-MM peripheral for the DE10-Nano LED demo. Drives 8 board LEDs from a software-writable pattern register.
    ```

    Click back on the block canvas so the text area commits the description. This
    description is carried into the generated HDL headers and documentation.

## 3. Add the 50 MHz clock and active-high reset

1. From the **Library** palette on the left, drag **Clock** onto the IP block.
2. In the inspector, set **Frequency** to `50MHz` and press `Enter`.
3. Drag **Reset** from the **Library** palette onto the IP block.
4. In the inspector for the reset:

    - Change **Physical Name** to `reset`.
    - Change **Polarity** from `activeLow` to `activeHigh`.
    - Set **Associated Clock** to `clk`.

5. Click the `clk` port on the canvas, and set its **Associated Reset** to
   `reset`.

Both clock and reset now reference each other, which lets the generator and
Platform Designer bind the bus and user logic cleanly to the same reset domain.

## 4. Add the 8-bit `led` output port

1. Drag **Port** from the **Library** palette onto the **right half** of the IP
   block. Dropping on the right half sets the direction to `out` automatically.
2. In the inspector:

    - Set **Name** to `led`.
    - Set **Width (bits)** to `8`.

## 5. Add the Avalon-MM slave bus (`S_AVMM`)

1. Drag **Avalon-MM** from the **Library** palette onto the **left half** of the
   IP block. Dropping on the left half sets the mode to `slave` and associates
   the bus with `clk` and `reset`.
2. In the inspector:

    - Set **Name** to `S_AVMM`.
    - Set **Physical Prefix** to `avs_`.

3. Click the expand toggle on the `S_AVMM` bus bundle on the canvas to show its
   optional signals, then double-click each of these six signals to enable them:

    - `read`
    - `write`
    - `writedata`
    - `readdata`
    - `address`
    - `byteenable`

4. In the inspector's signal widths section, set the width of `address` to `2`
   (2 word-address bits cover four 32-bit registers — enough for `VERSION`,
   `LED_PATTERN`, and the `EVENTS` register added in Part 7).

## 6. Save and inspect the YAML

Press `Ctrl+S` (`Cmd+S` on macOS) to save `led_controller_avmm.ip.yml`.

Click **Open as Text Editor** in the editor title bar to inspect the file
IPCraft wrote. It should match:

```yaml
vlnv:
  vendor: ipcraft-examples
  library: peripherals
  name: led_controller_avmm
  version: 1.0.0
apiVersion: '1.3'

description: Avalon-MM peripheral for the DE10-Nano LED demo. Drives 8 board LEDs from a software-writable pattern register.
clocks:
  - name: clk
    frequency: 50MHz
    associatedReset: reset
resets:
  - name: reset
    polarity: activeHigh
    logicalName: RESET
    associatedClock: clk
ports:
  - name: led
    direction: out
    width: 8
busInterfaces:
  - name: S_AVMM
    type: ipcraft:busif:avalon_mm:1.0
    mode: slave
    physicalPrefix: avs_
    associatedClock: clk
    associatedReset: reset
    useOptionalPorts:
      - read
      - write
      - writedata
      - readdata
      - address
      - byteenable
    portWidthOverrides:
      address: 2
```

## What to check

- The IP Core editor shows `clk`, `reset`, `S_AVMM` (with its 6 enabled
  signals) on the left and `led[7:0]` on the right.
- Your saved `led_controller_avmm.ip.yml` matches
  `examples/tutorial/led/03-add-the-registers/led_controller_avmm.ip.yml`.

For more on canvas interactions and port properties, see the
[IP Core editor reference](../../reference/ip-core-editor.md).

---

**Previous:** [← Part 1: What we'll build](01-what-we-build.md) · **Series:** [Overview](index.md) · **Next:** [Part 3: Add the registers →](03-add-the-registers.md)
