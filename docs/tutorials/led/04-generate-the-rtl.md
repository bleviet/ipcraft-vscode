# Part 4: Generate the RTL

In this part IPCraft scaffolds the full project from your two YAML files: the
VHDL RTL (package, register file, user-logic core skeleton, Avalon-MM wrapper,
and top-level entity), the cocotb + pytest testbench, the Quartus / Platform
Designer files, and the Markdown register documentation.

## Starting point

Continue from your folder at the end of Part 3, or open
`examples/tutorial/led/04-generate-the-rtl/`, which contains
`led_controller_avmm.ip.yml` linked to `led_controller_avmm.mm.yml`.

## Prerequisites

- VS Code with the IPCraft extension installed (or the `ipcraft` CLI for
  headless generation).

## 1. Choose the scaffold pack, language, and target

Open `led_controller_avmm.ip.yml` in the visual **IP Core editor**, then configure
the toolbar at the top of the editor:

1. In the **Scaffold pack** dropdown, choose **With Docs**
   (`example-with-docs`). This generates everything in the built-in pack plus a
   Markdown register reference (`docs/led_controller_avmm_registers.md`).
2. Keep **VHDL** selected as the HDL language.
3. Click **Toggle XILINX tools** to switch the Xilinx target off so only Quartus
   / Altera files are generated.

## 2. Scaffold the project and review staged files

1. Click **Scaffold Project (RTL + EDA packaging + Testbench)** in the toolbar
   (or run **IPCraft: Scaffold Project (RTL + EDA packaging + Testbench)** from
   the Command Palette).
2. When prompted to pick a Quartus board, choose **DE10-Nano** (Cyclone V
   `5CSEBA6U23I7`).
3. IPCraft computes every output in memory and opens the **staging review**
   overlay before writing anything to disk.
4. Review the list of new files across `rtl/`, `tb/`, `altera/`, `docs/`, and
   `.vscode/settings.json` (18 new files with the default `includeDocs` setting),
   then click **Create Files**.

    With the Quartus target enabled, IPCraft also runs a Quartus
    project-creation step after writing the files. If Quartus is not installed,
    IPCraft shows a notice (`Quartus project TCL written. Run manually to create
    the .qpf: quartus_sh -t led_controller_avmm_project.tcl`) — this is expected
    and can be ignored until Part 9. If Quartus is installed, extra Quartus
    project files (such as `altera/build/`) are created alongside the generated
    scripts.

> **CLI alternative:** You can run headless generation from a terminal with:
>
> ```bash
> ipcraft generate led_controller_avmm.ip.yml \
>   --out . \
>   --pack example-with-docs \
>   --lang vhdl \
>   --target quartus \
>   --quartus-device 5CSEBA6U23I7
> ```
>
> Note that the CLI writes 17 files (it omits the optional
> `docs/led_controller_avmm_datasheet.md` that VS Code's `ipcraft.generate.includeDocs`
> setting enables by default) and does not edit `scaffold_pack` or `fileSets` in
> `led_controller_avmm.ip.yml`.

## 3. Explore the generated project

Expand the folders in the VS Code Explorer:

```text
led-controller/
├── rtl/
│   ├── led_controller_avmm_pkg.vhd      # Register record types & reset constants
│   ├── led_controller_avmm_regs.vhd     # Register file behind Avalon-MM
│   ├── led_controller_avmm_core.vhd     # User-owned logic skeleton (managed: false)
│   ├── led_controller_avmm_avmm.vhd     # Avalon-MM slave protocol adapter
│   └── led_controller_avmm.vhd          # Top-level entity wiring bus, regs, core
├── tb/
│   ├── led_controller_avmm_test.py      # cocotb register-semantics test
│   ├── test_led_controller_avmm_sim.py  # pytest wrapper
│   ├── conftest.py                      # pytest/cocotb simulator setup
│   ├── register_model.py                # Python register model
│   ├── verification_manifest.json       # Generated register metadata for tests
│   └── Makefile                         # GHDL + cocotb Makefile
├── altera/
│   ├── led_controller_avmm_hw.tcl       # Platform Designer component definition
│   ├── led_controller_avmm_project.tcl  # Standalone Quartus project script
│   ├── led_controller_avmm.sdc          # Clock timing constraints
│   └── test.qsys                        # Smoke-test Platform Designer wrapper
├── docs/
│   ├── led_controller_avmm_datasheet.md # Generated IP datasheet (VS Code default)
│   └── led_controller_avmm_registers.md # Register reference table (managed: false)
└── .vscode/
    └── settings.json                    # Configures VS Code Testing view for tb/
```

Open two generated VHDL files to see how IPCraft separates bus plumbing from
your logic:

- **`rtl/led_controller_avmm_regs.vhd`** — scroll to the read decode (`case
  v_addr_index is`):

    ```vhdl
    case v_addr_index is
      when C_REG_VERSION_ADDR =>
        rd_data_int <= to_slv(regs_in.version);
      when C_REG_LED_PATTERN_ADDR =>
        rd_data_int <= to_slv(regs.led_pattern);
      when others =>
        rd_data_int <= (others => '0');
    ```

    `VERSION` and `LED_PATTERN`, their addresses, and their reset values are all
    generated directly from `led_controller_avmm.mm.yml`.

- **`rtl/led_controller_avmm_core.vhd`** — notice that this entity has no
  Avalon-MM ports at all. It only sees `clk`, `rst`, `regs_in`, `regs_out`, and
  your user port `led : out std_logic_vector(7 downto 0)`, with a clean
  `p_main : process(clk)` skeleton waiting for your logic.

## 4. Save `led_controller_avmm.ip.yml`

Switch back to the `led_controller_avmm.ip.yml` tab (it now shows an unsaved
dot) and press `Ctrl+S` (`Cmd+S` on macOS).

Open `led_controller_avmm.ip.yml` as text to see what IPCraft recorded at the
bottom:

- `scaffold_pack: example-with-docs` — remembers your chosen pack.
- `fileSets:` — lists the `RTL_Sources`, `Simulation_Resources`, and
  `Integration` files generated for this core.

## What to check

- All four output folders (`rtl/`, `tb/`, `altera/`, `docs/`) exist and contain
  the files listed above.
- `docs/led_controller_avmm_registers.md` lists `VERSION` (`0x00`) and
  `LED_PATTERN` (`0x04`) with their fields and reset values.
- `led_controller_avmm.ip.yml` records `scaffold_pack: example-with-docs` and
  `fileSets` (matching `examples/tutorial/led/05-write-the-user-logic/led_controller_avmm.ip.yml`).

For more on staging actions and scaffold packs, see
[Generating a Project](../../how-to/generating-a-project.md) and
[Scaffold packs](../../how-to/customizing-generated-files-with-scaffold-packs.md).

---

**Previous:** [← Part 3: Add the registers](03-add-the-registers.md) · **Series:** [Overview](index.md) · **Next:** [Part 5: Write the user logic →](05-write-the-user-logic.md)
