# Version an IP Core and Its Registers

This tutorial takes a small AXI4-Lite peripheral from version `1.0.0` through
three releases, puts its version and a CRC-8 check byte into a hardware
register, verifies the generated RTL in simulation, and reads the recorded
register history back as a driver would.

You will learn how to:

- choose a numeric version scheme and expose `vlnv.version` in a read-only
  `VERSION` register using `$version` references;
- generate VHDL or SystemVerilog where the version register is compiled as a
  literal constant (never stored and never a hardware port);
- verify the generated hardware with the cocotb testbench;
- record a patch release without duplicating the register snapshot (`adopt`),
  evolve the register map for a minor release, and revise an unreleased
  version (`overwrite`);
- keep the specification and generated files in sync with `ipcraft verify`;
- check the version register's CRC-8 and look up the matching register layout
  in `versionHistory`.

For the full rule and option reference, see
[Versioning Register Sets](../how-to/versioning-register-sets.md).

## Prerequisites

- IPCraft 1.7.0 or newer (VS Code extension, the `ipcraft` CLI, or both; the
  migration prompt in **Start Register-Set Versioning** requires a release after
  1.7.0)
- Python 3.10 or newer with `cocotb`, `cocotbext-axi`, `pytest`, and `pyyaml`
- GHDL for VHDL simulation, or Icarus Verilog for SystemVerilog simulation

## 1. Create the IP core (`1.0.0`)

Create a working folder (for example `sensor_ctrl/`) with `sensor_ctrl.ip.yml`:

```yaml
apiVersion: '1.3'
vlnv:
  vendor: acme
  library: ip
  name: sensor_ctrl
  version: 1.0.0
  versionScheme: major.minor.patch
scaffold_pack: builtin-ipcraft
clocks:
  - name: clk
    logicalName: CLK
    direction: in
    associatedReset: reset_n
resets:
  - name: reset_n
    logicalName: RESET_N
    direction: in
    polarity: activeLow
    associatedClock: clk
busInterfaces:
  - name: S_AXI_LITE
    type: ipcraft:busif:axi4_lite:1.0
    mode: slave
    physicalPrefix: s_axil_
    associatedClock: clk
    associatedReset: reset_n
    memoryMapRef: CSR_MAP
    portWidthOverrides:
      AWADDR: 8
      ARADDR: 8
      WDATA: 32
      RDATA: 32
      WSTRB: 4
memoryMaps:
  import: sensor_ctrl.mm.yml
```

Three details matter here:

- `apiVersion: '1.3'` is required for any core whose memory map uses `$version`
  references or `versionHistory`. If you are adding versioning to an older
  core, upgrade it with `ipcraft migrate sensor_ctrl.ip.yml` (or **IPCraft:
  Migrate .ip.yml / .mm.yml to Latest Format** in VS Code; running **IPCraft:
  Start Register-Set Versioning** on a pre-`1.3` core also prompts to migrate
  it first).
- `versionScheme: major.minor.patch` declares three 8-bit numeric components
  (`0`–`255`). In the IP Core editor, select the core symbol and choose
  **MAJOR.MINOR.PATCH** under **VLNV → Version scheme**.
- `memoryMaps: { import: sensor_ctrl.mm.yml }` imports an external memory map.
  Only imported `.mm.yml` files can record a `versionHistory`.

## 2. Add the `VERSION` register with `$version` references

Create `sensor_ctrl.mm.yml` next to `sensor_ctrl.ip.yml`:

```yaml
- name: CSR_MAP
  addressBlocks:
    - name: REGS
      baseAddress: 0x0
      range: 4K
      defaultRegWidth: 32
      usage: register
      registers:
        - name: VERSION
          offset: 0x0
          description: Read-only hardware version and CRC-8 check byte
          fields:
            - name: CRC8
              bits: "[31:24]"
              resetValue: $version.crc8
              description: CRC-8/I-432-1 over [major, minor, patch]
            - name: MAJOR
              bits: "[23:16]"
              resetValue: $version.major
            - name: MINOR
              bits: "[15:8]"
              resetValue: $version.minor
            - name: PATCH
              bits: "[7:0]"
              resetValue: $version.patch
        - name: CONTROL
          offset: 0x4
          description: Operating control
          fields:
            - name: ENABLE
              bits: "[0]"
              access: read-write
              resetValue: 0
            - name: MODE
              bits: "[2:1]"
              access: read-write
              resetValue: 0
        - name: STATUS
          offset: 0x8
          description: Live status and sticky error flag
          fields:
            - name: READY
              bits: "[0]"
              access: read-only
              resetValue: 0
            - name: ERR_STICKY
              bits: "[1]"
              access: read-write-1-to-clear
              resetValue: 0
```

Each component reference (`$version.major`, `$version.minor`, `$version.patch`)
and `$version.crc8` must sit in an 8-bit field (`$version.crc16` needs 16 bits,
and a full `$version` under `major.minor.patch` needs 24 bits).

If you open `sensor_ctrl.mm.yml` in the Memory Map editor in VS Code, IPCraft
finds `sensor_ctrl.ip.yml` automatically and displays the resolved value beside
each field (`= 0x3E`, `= 0x01`, `= 0x00`, `= 0x00`) and `3E010000` in the
Value bar. The YAML itself keeps the symbolic `$version.*` tokens, so raising
`vlnv.version` never requires editing the register definitions.

> **Tip:** In the Memory Map editor you can enter `$version.major` directly in
> a field's **Reset** cell (or `$version` in the Value bar of a register with
> no fields). Constant fields are read-only, so clicking their bits in the
> visualizer does not change them.

## 3. Generate `1.0.0` and record the initial history

Because `CSR_MAP` contains `$version` references, versioning is active
automatically.

### In VS Code

1. Open `sensor_ctrl.ip.yml` in the IP Core editor.
2. Run **IPCraft: Scaffold Project (RTL + EDA packaging + Testbench)** (or
   click **Generate** in the toolbar).
3. On the first run there is no history yet, so IPCraft records `1.0.0` into
   `sensor_ctrl.mm.yml` without a prompt and opens the staged file review.
4. Accept the generated files into `gen/`.

### From the command line

Running `ipcraft generate` without a policy never modifies `sensor_ctrl.mm.yml`
and tells you what is missing:

```bash
ipcraft generate sensor_ctrl.ip.yml --out gen --lang vhdl
```

```text
Generation failed: CSR_MAP: no version recorded yet; re-run with --register-set-policy adopt
```

Pass `--register-set-policy adopt` to record `1.0.0` and generate the project:

```bash
ipcraft generate sensor_ctrl.ip.yml --out gen --lang vhdl --register-set-policy adopt
```

```text
Register set: CSR_MAP: recorded version 1.0.0
Generated 12 file(s) into .../gen
  .vscode/settings.json
  rtl/sensor_ctrl.vhd
  rtl/sensor_ctrl_axil.vhd
  rtl/sensor_ctrl_core.vhd
  rtl/sensor_ctrl_pkg.vhd
  rtl/sensor_ctrl_regs.vhd
  tb/Makefile
  tb/conftest.py
  tb/register_model.py
  tb/sensor_ctrl_test.py
  tb/test_sensor_ctrl_sim.py
  tb/verification_manifest.json
```

Now that `1.0.0` is recorded, generating SystemVerilog for the same version
needs no policy flag at all:

```bash
ipcraft generate sensor_ctrl.ip.yml --out gen_sv --lang systemverilog
```

### Inspect the generated RTL

Open `gen/rtl/sensor_ctrl_regs.vhd` (or `gen_sv/rtl/sensor_ctrl_regs.sv`) and
check how `VERSION` was generated:

- **VHDL (`gen/rtl/sensor_ctrl_regs.vhd`):**
  ```vhdl
  -- constant: resolved $version, not stored and not a hardware input
  when C_REG_VERSION_ADDR =>
    rd_data_int <= "00111110000000010000000000000000";
  ```
- **SystemVerilog (`gen_sv/rtl/sensor_ctrl_regs.sv`):**
  ```systemverilog
  // constant: resolved $version, not stored and not a hardware input
  REG_VERSION_ADDR: rd_data_int <= 32'h3E010000;
  ```

Notice that `VERSION` has no field in `t_regs_sw2hw` or `t_regs_hw2sw`
(`regs_sw2hw_t` / `regs_hw2sw_t` in SystemVerilog): it uses no flip-flops and
adds no ports to `sensor_ctrl_core`. Bus writes to offset `0x0` are accepted by
AXI4-Lite and have no effect.

### Inspect `versionHistory`

Open `sensor_ctrl.mm.yml`. IPCraft appended a `versionHistory` block at the end
of `CSR_MAP`:

```yaml
  versionHistory:
    registerSets:
      rs1-12b139bae337b3d2:
        addressBlocks:
          - name: REGS
            ...
    versions:
      - version: 1.0.0
        registerSet: rs1-12b139bae337b3d2
        crc8: 62
        crc16: 64428
```

`62` is `0x3E`, the CRC-8/I-432-1 over `[1, 0, 0]`, matching the top byte of
`0x3E010000`.

## 4. Verify the generated hardware in simulation

Before running simulation, confirm that the generated directory matches the
specification with `ipcraft verify`:

```bash
ipcraft verify sensor_ctrl.ip.yml gen --lang vhdl
```

Then run the generated cocotb testbench (GHDL for VHDL, Icarus Verilog for
SystemVerilog):

```bash
pytest -v gen/tb/
pytest -v gen_sv/tb/
```

Expected result for both languages:

```text
tb/test_sensor_ctrl_sim.py::test_register_semantics PASSED               [100%]
```

The testbench loads `tb/verification_manifest.json` (which contains the
resolved `0x3E010000` constant), reads `VERSION` after reset, exercises
directed and randomized writes across writable registers, and checks that
read-only and unmapped addresses behave as specified.

> **Note:** Running `pytest` writes `tb/sim_build/`, `tb/__pycache__/`, and
> `tb/results.xml` into the generated directory. Remove those simulation
> artifacts before running `ipcraft verify` again, or `verify` will report them
> as extra files in `tb/`.

## 5. Release a patch (`1.0.1`) with no register changes

Suppose you fix an internal bug in `sensor_ctrl_core.vhd` without touching the
register map.

1. Change `vlnv.version` in `sensor_ctrl.ip.yml` from `1.0.0` to `1.0.1`.
2. Clean the simulation artifacts from `gen/tb/` and run `ipcraft verify`:
   ```bash
   rm -rf gen/tb/__pycache__ gen/tb/sim_build gen/tb/results.xml
   ipcraft verify sensor_ctrl.ip.yml gen --lang vhdl
   ```
   `verify` catches the unrecorded release:
   ```text
   Verification failed: CSR_MAP: version 1.0.1 is not recorded yet; re-run with --register-set-policy adopt
   ```
3. Regenerate with `adopt` (in VS Code, clicking **Generate** records `1.0.1`
   automatically without a modal because the register layout did not change):
   ```bash
   ipcraft generate sensor_ctrl.ip.yml --out gen --lang vhdl --register-set-policy adopt
   ```
4. Check `versionHistory` in `sensor_ctrl.mm.yml`: `1.0.0` and `1.0.1` point to
   the **same** `rs1-12b139bae337b3d2` snapshot because only `vlnv.version`
   changed (`$version` tokens are hashed symbolically). The hardware literal in
   `gen/rtl/sensor_ctrl_regs.vhd` updates to `0x39010001` (`crc8 = 57 = 0x39`).

## 6. Evolve the register map (`1.1.0`)

Now add a new register for a minor release.

1. Change `vlnv.version` in `sensor_ctrl.ip.yml` to `1.1.0`.
2. Add a `THRESHOLD` register at offset `0xC` under `addressBlocks[0].registers`
   in `sensor_ctrl.mm.yml`:
   ```yaml
        - name: THRESHOLD
          offset: 0xC
          description: Alarm threshold
          fields:
            - name: LIMIT
              bits: "[15:0]"
              access: read-write
              resetValue: 100
   ```
3. Try generating without a policy (or click **Generate** in VS Code):
   ```bash
   ipcraft generate sensor_ctrl.ip.yml --out gen --lang vhdl
   ```
   ```text
   Generation failed: CSR_MAP: register layout changed since version 1.0.1; re-run with --register-set-policy adopt
   ```
   In VS Code, a modal asks **Adopt as version 1.1.0** (because `1.1.0` is not
   recorded yet).
4. Adopt the new layout:
   ```bash
   ipcraft generate sensor_ctrl.ip.yml --out gen --lang vhdl --register-set-policy adopt
   ```
   `sensor_ctrl.mm.yml` now holds two frozen snapshots under `registerSets`:
   `rs1-12b139bae337b3d2` (for `1.0.0` and `1.0.1`) and a second snapshot for
   `1.1.0`.

## 7. Revise an unreleased version (`overwrite`)

While `1.1.0` is still under development, suppose you decide `THRESHOLD.LIMIT`
should reset to `256` instead of `100`.

1. Change `resetValue: 100` to `resetValue: 256` in `THRESHOLD.LIMIT` (keeping
   `vlnv.version: 1.1.0`).
2. Trying `--register-set-policy adopt` is refused because `1.1.0` is already
   recorded:
   ```bash
   ipcraft generate sensor_ctrl.ip.yml --out gen --lang vhdl --register-set-policy adopt
   ```
   ```text
   Generation failed: CSR_MAP: version 1.1.0 is already recorded; bump vlnv.version or use --register-set-policy overwrite
   ```
   In VS Code, the modal offers **Adopt as new version...** (which prompts for
   a new version and updates `vlnv.version`) and **Overwrite version 1.1.0**.
3. Overwrite `1.1.0`:
   ```bash
   ipcraft generate sensor_ctrl.ip.yml --out gen --lang vhdl --register-set-policy overwrite
   ```
   IPCraft re-points `1.1.0` to the updated snapshot `rs1-d901bf7e3a974209` and
   removes the unreferenced previous `1.1.0` snapshot automatically.
4. Confirm everything is consistent and passes simulation:
   ```bash
   ipcraft verify sensor_ctrl.ip.yml gen --lang vhdl
   pytest -v gen/tb/
   ```

At this point `versionHistory.versions` in `sensor_ctrl.mm.yml` contains all
three releases:

```yaml
    versions:
      - version: 1.0.0
        registerSet: rs1-12b139bae337b3d2
        crc8: 62
        crc16: 64428
      - version: 1.0.1
        registerSet: rs1-12b139bae337b3d2
        crc8: 57
        crc16: 60301
      - version: 1.1.0
        registerSet: rs1-d901bf7e3a974209
        crc8: 43
        crc16: 51357
```

## 8. Look up the register layout from hardware (driver example)

A driver or bring-up script reads `VERSION` at its fixed address `0x0`, checks
its CRC-8, and looks up the matching register layout in `sensor_ctrl.mm.yml`.

Save this script as `check_driver_lookup.py` in `sensor_ctrl/` and run it:

```python
import json
import yaml
from pathlib import Path


def crc8_i432(data: bytes) -> int:
    crc = 0x00
    for byte in data:
        crc ^= byte
        for _ in range(8):
            crc = ((crc << 1) ^ 0x07) & 0xFF if (crc & 0x80) else (crc << 1) & 0xFF
    return crc ^ 0x55


# Simulate reading offset 0x0 from hardware (taken from the verified 1.1.0 build)
manifest = json.loads(Path("gen/tb/verification_manifest.json").read_text())
hw_word = next(r["resetValue"] for r in manifest["registers"] if r["name"] == "VERSION")

crc_read = (hw_word >> 24) & 0xFF
major = (hw_word >> 16) & 0xFF
minor = (hw_word >> 8) & 0xFF
patch = hw_word & 0xFF

expected_crc = crc8_i432(bytes([major, minor, patch]))
assert crc_read == expected_crc, f"CRC mismatch: got 0x{crc_read:02X}, expected 0x{expected_crc:02X}"

version_str = f"{major}.{minor}.{patch}"
mm = yaml.safe_load(Path("sensor_ctrl.mm.yml").read_text())[0]
history = mm["versionHistory"]
entry = next(v for v in history["versions"] if v["version"] == version_str)
registers = history["registerSets"][entry["registerSet"]]["addressBlocks"][0]["registers"]

print(f"Hardware word: 0x{hw_word:08X}")
print(f"Detected version: {version_str} (CRC-8 0x{crc_read:02X} valid)")
print(f"Register set: {entry['registerSet']}")
print("Registers:", [r["name"] for r in registers])
```

Run it:

```bash
python3 check_driver_lookup.py
```

Output:

```text
Hardware word: 0x2B010100
Detected version: 1.1.0 (CRC-8 0x2B valid)
Register set: rs1-d901bf7e3a974209
Registers: ['VERSION', 'CONTROL', 'STATUS', 'THRESHOLD']
```

If the same driver connects to an older board running `1.0.0` (which reads back
`0x3E010000`), it verifies CRC-8 `0x3E`, looks up `rs1-12b139bae337b3d2`, and
knows `THRESHOLD` is not present on that hardware.

## 9. Package for Vivado and Platform Designer

To include vendor packaging for `1.1.0`, pass `--target vivado --target quartus`
(or choose **Both** in the IP Core editor toolbar):

```bash
rm -rf gen/tb/__pycache__ gen/tb/sim_build gen/tb/results.xml
ipcraft generate sensor_ctrl.ip.yml --out gen --lang vhdl --target vivado --target quartus
ipcraft verify sensor_ctrl.ip.yml gen --lang vhdl --target vivado --target quartus
```

Check the generated vendor files:

- **`gen/xilinx/component.xml`** declares `VERSION` read-only with the resolved
  reset value `<spirit:value spirit:format="long">0x2B010100</spirit:value>`
  and references `xgui/sensor_ctrl_v1_1_0.tcl`.
- **`gen/altera/sensor_ctrl_hw.tcl`** sets `set_module_property VERSION 1.1.0`.

## Keep the `VERSION` register stable

Try moving `VERSION` from offset `0x0` to `0x10` in `sensor_ctrl.mm.yml`:

- In the **Memory Map editor**, IPCraft immediately warns that `VERSION` moved
  since version `1.0.0`, because a driver built for `1.0.0` would read the
  wrong address.
- On the **CLI**, running `ipcraft generate` (or `ipcraft verify`) without a
  policy fails because the register layout changed:
  ```text
  CSR_MAP: register layout changed since version 1.1.0; re-run with --register-set-policy adopt|overwrite
  ```
  If you proceed with `--register-set-policy overwrite` (or bump `vlnv.version`
  and pass `adopt`), generation prints the stability warning
  (`Version register REGS.VERSION moved from 0x0 to 0x10 since version 1.0.0`)
  because stability checks are warnings, not errors.

Move `VERSION` back to `0x0` to clear the warning.

## What to do next

- Read [Versioning Register Sets](../how-to/versioning-register-sets.md) for
  all four version schemes, free-text versions with `$version.crc8` /
  `$version.crc16`, mixed constant/writable registers, and all diagnostic rules.
- Generate multi-version headers or metadata tables from
  `memory_maps[].versions` in a custom scaffold pack — see
  [Build and Verify a Scaffold Pack](build-and-verify-a-scaffold-pack.md) and
  the [Generator Reference](../reference/generator.md).
- Add `ipcraft verify sensor_ctrl.ip.yml gen --lang vhdl` to CI so unrecorded
  register-map changes or stale generated RTL fail the build.
