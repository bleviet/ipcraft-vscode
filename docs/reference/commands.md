# Commands & Settings Reference

Use this page to look up every IPCraft command and setting. Start with the
common tasks below; the later tables are the complete reference.

## Common tasks

| Goal | Command |
|---|---|
| Create a core and linked register map | **IPCraft: New IP Core + Register Map** |
| Generate the complete project | **IPCraft: Scaffold Project (RTL + EDA packaging + Testbench)** |
| Check generated files against the specification | **IPCraft: Check Consistency** |
| Import an existing VHDL entity | **IPCraft: Import from VHDL (Experimental)** |
| Run the available vendor build | **IPCraft: Build** |
| Switch from the visual editor to YAML | **IPCraft: Open as Text Editor** |

All commands are in the Command Palette (`Ctrl+Shift+P` or `Cmd+Shift+P`). A
blank cell in the location tables means the command is not available there.

## Command map

The diagram groups every command by workflow stage. Follow the arrows from
creating or importing a specification to generating, validating, and building.
`Ctrl+Shift+V` (`Cmd+Shift+V` on macOS) is context-sensitive: on a VHDL,
Verilog, SystemVerilog, `_hw.tcl`, or `component.xml` file it opens a read-only
preview from which you can save an `.ip.yml`; on an `.ip.yml` or `.mm.yml` file
it switches between the text and visual editors; on a Vivado block design
`.tcl` script or `.bd` file, a Platform Designer `.qsys` file, or a Platform Designer system
script it opens or closes the read-only system diagram. The editable source is [`commands-map.drawio`](../images/commands-map.drawio).

![Map of IPCraft commands grouped by workflow stage: create or import, specification, generate, validate, build, and vendor tools](../images/commands-map-light.png)

## Workspace Trust and Restricted Mode

IPCraft has limited support for untrusted workspaces. In Restricted Mode, the
visual IP Core, Memory Map, and Data Inspector editors remain available for
local authoring. The following inspection features also remain available and
do not execute workspace content:

- view built-in bus definitions and scan workspace bus-definition files;
- run HDL and full consistency checks, which only parse project files;
- copy a component instance, switch between text and visual editors, and view
  existing build output;
- create or migrate IPCraft YAML files and open IPCraft help and settings.

Commands that render templates, generate output, invoke Git during import,
scan an installed vendor catalog, build a project, or launch Vivado, Quartus,
or Platform Designer are disabled until the workspace is trusted. Calls from
the Command Palette, extension API, and IPCraft webviews use the same trust
check. If a command is invoked programmatically in Restricted Mode, IPCraft
shows an error with an option to open VS Code's Workspace Trust management.

Workspace values for scaffold-pack selection and paths, vendor runners,
installation directories, and Docker images are ignored in Restricted Mode.
Trust the workspace only when you are comfortable allowing its templates,
generated scripts, and tool configuration to run on your machine.

## All commands

All commands are available in the Command Palette (`Ctrl+Shift+P`) under the **IPCraft** category. Many commands are also reachable from the **IPCraft** top-level application menu bar entry or from the editor title bar icon.

### Create

| Command | Palette | IPCraft Menu | Editor Title |
|---------|:-------:|:------------:|:------------:|
| `IPCraft: New IP Core` | Yes | Yes | |
| `IPCraft: New Register Map` | Yes | Yes | |
| `IPCraft: New IP Core + Register Map` | Yes | Yes | |

**New IP Core** — Creates a new `.ip.yml` file with a minimal VLNV skeleton and opens it in the IP Core visual editor.

**New Register Map** — Creates a new `.mm.yml` file with an empty address block and opens it in the Memory Map visual editor.

**New IP Core + Register Map** — Creates both files at once and links them via a `memoryMapRef` bus interface.

---

### Scaffold & Generate

These commands are available on `.ip.yml` files.

| Command | Palette | IPCraft Menu | Editor Title |
|---------|:-------:|:------------:|:------------:|
| `IPCraft: Scaffold Project (RTL + EDA packaging + Testbench)` | Yes | Yes | Yes |
| `IPCraft: Generate Top-Level HDL` | Yes | | |
| `IPCraft: Generate CocoTB Testbench` | Yes | Yes | Yes |
| `IPCraft: Generate Vivado Project` | Yes | Yes | Yes |
| `IPCraft: Generate Quartus Project` | Yes | Yes | Yes |
| `IPCraft: Generate Altera Platform Designer Component (_hw.tcl)` | Yes | Yes | Yes |
| `IPCraft: Generate Xilinx Vivado Component (component.xml)` | Yes | Yes | Yes |
| `IPCraft: Generate & Build (Vivado OOC)` | Yes | Yes | Yes |
| `IPCraft: Generate & Build (Quartus)` | Yes | Yes | Yes |
| `IPCraft: Generate Documentation` | Yes | Yes | Yes |

**Scaffold Project** — The all-in-one command. Generates RTL files (VHDL or SystemVerilog, controlled by `ipcraft.generate.hdlLanguage`), a testbench, and vendor project files in a single step. Part number and device are read from settings (`ipcraft.vivado.defaultPart`, `ipcraft.quartus.defaultDevice`). The output is written next to the `.ip.yml` file.

**Generate Top-Level HDL** — Generates RTL source files only (package, top entity, core skeleton, bus wrapper, register file). Prompts for an output directory. Respects `ipcraft.generate.hdlLanguage`.

**Generate CocoTB Testbench** — Generates the testbench scaffold in the `tb/` directory. The framework and simulator engine are controlled by `ipcraft.testbench.framework` and `ipcraft.testbench.engine`. See [Run cocotb Simulations](../how-to/run-cocotb-simulation.md) for details.

**Generate Vivado Project** — Prompts for an FPGA part number, then generates `xilinx/<ip_name>_project.tcl` (OOC project creator), `xilinx/<ip_name>_run_ooc.tcl` (OOC synthesis runner), `xilinx/<ip_name>_run_xpr.tcl` (full implementation runner), and `xilinx/<ip_name>_ooc.xdc` (timing constraints).

**Generate Quartus Project** — Prompts for a device part number, then generates `altera/<ip_name>_project.tcl` and `altera/<ip_name>.sdc`.

**Generate Altera Platform Designer Component** — Exports `altera/<ip_name>_hw.tcl` for use in Quartus Platform Designer.

**Generate Xilinx Vivado Component** — Exports `xilinx/component.xml` and `xilinx/xgui/<ip_name>_v*.tcl` for use in the Vivado IP catalog.

**Generate Documentation** — Renders `docs/<ip_name>_datasheet.md`, a Markdown datasheet covering ports, generics, bus interfaces, and (if present) the linked register map. Same command run by scaffolding when `ipcraft.generate.includeDocs` is enabled.

---

### Scaffold Packs

| Command | Palette | Editor Title |
|---------|:-------:|:------------:|
| `IPCraft: Preview Template Output` | Yes | Yes (`.j2` files) |
| `IPCraft: Pin Preview IP Core` | Yes | No |
| `IPCraft: Export Built-in Scaffold Pack` | Yes | |

**Preview Template Output** — Opens a read-only, live-refreshing preview of a `.j2` template's rendered output next to the editor, evaluated against a pinned or auto-detected `.ip.yml` file. See [Scaffold Packs](../how-to/customizing-generated-files-with-scaffold-packs.md).

**Pin Preview IP Core** — Chooses the `.ip.yml` file that supplies data for
template previews until another file is pinned.

**Export Built-in Scaffold Pack** — Copies a built-in or example scaffold pack (and all its templates) into `.vscode/ipcraft/packs/<name>/` in the workspace as a starting point for customization.

---

### Validate

These commands are available on `.ip.yml` files.

| Command | Palette | IPCraft Menu | Editor Title |
|---------|:-------:|:------------:|:------------:|
| `IPCraft: Check Consistency` | Yes | Yes | Yes |
| `IPCraft: Check HDL Consistency (managed:false)` | Yes | Yes | |

**Check Consistency** — Cross-references the spec's declared ports, clocks, resets, generics, bus interfaces, and registers against the generated top-level HDL entity/module and, when scaffolded, the Platform Designer (`_hw.tcl`) and Vivado (`component.xml`) vendor artifacts. Reports drift in both directions: implementation-only items (extra port/parameter — a plausible adopt) and spec-only items (missing port/parameter — declared but gone from the implementation), plus property mismatches (direction/width/default) on items both sides declare.

**Check HDL Consistency (managed:false)** — The same cross-check restricted to the top-level HDL entity/module, regardless of the file's `managed:` flag.

---

### Build

These commands are available on `.ip.yml` files and require vendor tools installed and reachable (see Settings below).

| Command | Palette | IPCraft Menu | Editor Title | Status Bar |
|---------|:-------:|:------------:|:------------:|:----------:|
| `IPCraft: Build` | Yes | Yes | Yes | |
| `IPCraft: Build: Vivado OOC Synthesis` | Yes | Yes | | |
| `IPCraft: Build: Quartus Compile` | Yes | Yes | | |
| `IPCraft: Show Build Output` | Yes | Yes | | Yes (click) |

**Build** — Detects available build targets by checking for `xilinx/<ip_name>_run_ooc.tcl`, `xilinx/<ip_name>_run_xpr.tcl`, and `altera/<ip_name>_project.tcl`. When multiple targets exist, a QuickPick is shown. The selected tool runs in batch mode; output streams live to the *IPCraft Build* Output Channel. On completion, the *IPCraft Build* sidebar panel updates with parsed timing and utilization metrics.

**Build: Vivado OOC Synthesis** — Directly runs the Vivado OOC synthesis target without a QuickPick prompt.

**Build: Quartus Compile** — Directly runs the Quartus compile target without a QuickPick prompt.

Available build targets:

| Target | Tool | Reports written to |
|--------|------|--------------------|
| Vivado OOC Synthesis | `vivado -mode batch` | `xilinx/build/ooc/` |
| Vivado Full Implementation (XPR) | `vivado -mode batch` | `xilinx/build/xpr/` |
| Quartus Compile | `quartus_sh --flow compile` | `altera/build/output_files/` |

**Show Build Output** — Opens the *IPCraft Build* Output Channel. The status bar item also triggers this command on click.

---

### Import

| Command | Palette | IPCraft Menu | Editor Title |
|---------|:-------:|:------------:|:------------:|
| `IPCraft: Import from VHDL (Experimental)` | Yes | Yes | Yes (`.vhd`, `.vhdl`) |
| `IPCraft: Import from Altera Platform Designer (Experimental)` | Yes | Yes | Yes (`_hw.tcl`) |
| `IPCraft: Import from Xilinx Component XML (Experimental)` | Yes | Yes | Yes (`component.xml`) |

**Import from VHDL** — Parses a `.vhd` or `.vhdl` file and extracts entity name, generics, clock/reset/port signals, and bus interfaces (AXI4-Full, AXI4-Lite, AXI-Stream, Avalon-MM, Avalon-ST). Creates `<entity_name>.ip.yml` in the same directory.

**Import from Altera Platform Designer** — Parses a `_hw.tcl` file (Altera IP specification language) and creates an `.ip.yml` spec.

**Import from Xilinx Component XML** — Parses a Vivado IP-XACT `component.xml` and creates `.ip.yml`. If register data is present (memory maps), a `.mm.yml` is also created.

> **Note:** Import commands are experimental. Complex or non-standard files may not parse correctly.

---

### Vivado Integration

| Command | Palette | IPCraft Menu | Editor Title |
|---------|:-------:|:------------:|:------------:|
| `IPCraft: Edit in IP Packager` | | Yes | Yes (`component.xml`) |
| `IPCraft: Open in Platform Designer` | | Yes | Yes (`_hw.tcl`) |
| `IPCraft: Scan Vivado IP Catalog` | Yes | | |
| `IPCraft: Scan Vivado Interface Catalog` | Yes | | |
| `IPCraft: Open in Vivado` | Yes | Yes | Yes (`.ip.yml`) |
| `IPCraft: Open in Quartus` | Yes | Yes | Yes (`.ip.yml`) |
| `IPCraft: Select Vivado Version` | Yes (`.xpr`) | | Yes (`.xpr`) |
| `IPCraft: Select Quartus Version` | Yes (`.qpf`) | | Yes (`.qpf`) |

**Select Vivado Version** / **Select Quartus Version** — With a Vivado `.xpr` or Quartus `.qpf` project open, choose which installed version opens and builds it, and pin that choice for the workspace (`ipcraft.vivado.pinnedVersion` / `ipcraft.quartus.pinnedVersion`).

**Edit in IP Packager** — Launches Vivado in GUI mode with the selected `component.xml`, opening it directly in the IP Packager. Requires Vivado to be configured (see `ipcraft.vivado.runner` and `ipcraft.vivado.installDirs`).

**Open in Platform Designer** — Launches Quartus Platform Designer (qsys-edit) with the selected `_hw.tcl` component. Requires Quartus to be configured (see `ipcraft.quartus.runner` and `ipcraft.quartus.installDirs`).

**Scan Vivado IP Catalog** — Invokes Vivado in batch mode to enumerate the installed IP catalog and caches the result in the IPCraft config directory. Used for bus-library suggestions.

**Scan Vivado Interface Catalog** — Invokes Vivado in batch mode to enumerate the installed bus/abstraction interface definitions and caches the result, so the canvas can suggest Vivado-native interface types.

**Open in Vivado** — Generates the Vivado project if it does not yet exist, then launches Vivado GUI pointing at the project. Prompts for a board/part if no default is configured.

**Open in Quartus** — Generates the Quartus project if it does not yet exist, then launches Quartus GUI pointing at the project. Prompts for a device if no default is configured.

---

### Browse

| Command | Palette | Editor Title |
|---------|:-------:|:------------:|
| `IPCraft: View Bus Definitions` | Yes | |
| `IPCraft: Scan Workspace Bus Definitions` | Yes | |
| `IPCraft: Copy Component Instance` | Yes | Yes (`.vhd`, `.vhdl`, `.v`, `.sv`) |

**View Bus Definitions** — Shows a QuickPick of the built-in bus definition YAML files (AXI4-Lite, AXI4, AXI-Stream, Avalon-MM, Avalon-ST, and custom definitions). Selecting one opens the file in a read-only editor.

**Scan Workspace Bus Definitions** — Re-scans the workspace for standalone bus/abstraction definition files (YAML files with a top-level `ports` array, or IP-XACT busDefinition/abstractionDefinition XML pairs) and refreshes the set of known interfaces available in the canvas Inspector.

**Copy Component Instance** — Copies a VHDL/Verilog instantiation template for the selected source file's entity/module to the clipboard.

---

### Walkthroughs

| Command | Palette |
|---------|:-------:|
| `IPCraft: Open Walkthrough...` | Yes |
| `IPCraft: Get Started with Scaffold Packs` | Yes |
| `IPCraft: Design Your First IP Core` | Yes |
| `IPCraft: IP Core with a Register Map` | Yes |
| `IPCraft: Bring Your VHDL into IPCraft` | Yes |
| `IPCraft: Import from Xilinx or Intel Tools` | Yes |
| `IPCraft: Synthesize and Check Timing` | Yes |

**Open Walkthrough...** — Shows a QuickPick of all IPCraft walkthroughs. The other commands each jump directly to one.

---

### Editor Mode

| Command | Palette | Editor Title |
|---------|:-------:|:------------:|
| `IPCraft: Open as Text Editor` | Yes | Yes (`.ip.yml`, `.mm.yml`) |
| `IPCraft: Open as Visual Editor` | Yes | Yes (`.ip.yml`, `.mm.yml`) |
| `IPCraft: Preview in IPCraft (Experimental)` | Yes | |
| `IPCraft: Open as System Diagram` (`fpga-ip-core.openSystemDiagram`) | Yes (system design files) | Yes (system design files) |
| `IPCraft: Export Diagram as Image` (`fpga-ip-core.exportDiagramImage`) | Yes (IP core and system diagram editors) | |
| `IPCraft: Compare System Design with...` (`fpga-ip-core.compareSystemDesign`) | Yes (system diagram editor) | |
| `IPCraft: Attach Resource Report...` (`fpga-ip-core.attachResourceReport`) | Yes (system diagram editor) | |

**Open as Text Editor** — Reopens the current `.ip.yml` or `.mm.yml` file in the default VS Code text editor.

**Open as Visual Editor** — Reopens the current file in the IPCraft visual editor. Useful after opening a file with the text editor.

**Preview in IPCraft** — Opens a `_hw.tcl`, `component.xml`, VHDL, Verilog, or SystemVerilog file as a read-only IP core preview, from which you can save an `.ip.yml`. The same as `Ctrl+Shift+V` (`Cmd+Shift+V`) on those files. Experimental.

**Compare System Design with...** — Asks what to compare the open system diagram (the current side) with, as the base: another open design, HEAD, the merge base with the default branch, a commit that changed the file, a branch or tag, a typed revision, or another file, and lists the differences in the **Changes** tab of the bottom panel. The same as the **Compare** button in the toolbar. See [Viewing a System Design](../how-to/view-a-system-design.md#compare-with-another-revision).

**Attach Resource Report...** — Turns on **Resources** in the open system diagram and opens a file dialog to attach a Vivado or Quartus utilization report, for example one downloaded from a CI build. The same as **Attach Report...** in the Resources tab. See [Viewing a System Design](../how-to/view-a-system-design.md#attach-a-report).

**Export Diagram as Image** — Opens the export options of the active IP core editor or system diagram (the same popover as the camera button in the toolbar) to save the diagram as an SVG, PNG or JPG file. See [Viewing a System Design](../how-to/view-a-system-design.md#export-an-image).

**Open as System Diagram** — Opens a system design file in a read-only system diagram with hierarchy, details, and address map. Supported files are Vivado `write_bd_tcl` block design scripts (`.tcl`), Vivado block design files (`.bd`, Vivado 2018.3 and later), Platform Designer `.qsys` systems (Standard), and Platform Designer system scripts (`qsys-script` `.tcl`). The file is read statically and never executed. A `_hw.tcl` file keeps its own preview. See [Viewing a System Design](../how-to/view-a-system-design.md). Press `Ctrl+Shift+V` (`Cmd+Shift+V` on macOS) again to return to the text editor.

---

### Migrate

| Command | Palette |
|---------|:-------:|
| `IPCraft: Migrate Legacy IP Cores (vendor: → targets:)` | Yes |

**Migrate Legacy IP Cores** — Scans the workspace for `.ip.yml` files that use the old `vendor:` field and rewrites them to the new `targets:` array format used by `ipcraft.generate.targets`.

---

### Register-set versioning

| Command | Palette | Explorer |
|---|:---:|:---:|
| `IPCraft: Start Register-Set Versioning` | Yes | Yes |

**Start Register-Set Versioning** — Records the IP core's `vlnv.version` and the current register layout as the initial `versionHistory` of every imported memory map that has none. Run it on an `.ip.yml` (its imported `.mm.yml` files are used) or on an `.mm.yml` (the IP core that imports it supplies the version; no owner or several owners is an error). Maps that already have a history are left alone. It versions the maps generation loads from each file (the first map for an array-entry import) and refuses a `vlnv.version` that is not valid for the core's version scheme. It applies one edit per file and saves it, except a file that already had unsaved changes, which is edited but not saved. Inline memory maps cannot hold a history and are skipped. The command needs a trusted workspace. See [Versioning Register Sets](../how-to/versioning-register-sets.md) for the full workflow.

Once a map has a `versionHistory` or a `$version` reference, every generate command (Generate HDL, Scaffold Project, exports, Vivado/Quartus projects and the IP Core editor's Generate button) checks it first. Generation reads memory maps from disk, so a `.mm.yml` with unsaved changes that is versioned (in the editor or in the saved file) first asks to **Save and Continue** (dismissing cancels and writes nothing). Then the same `$version` checks generation runs are applied to the saved files: when they report an error, nothing more is prompted or recorded and generation fails with those errors. A versioned map with no history yet, or with an unchanged layout and a new IP core version, is recorded without a prompt. When the layout changed since the version it is compared against (the entry recorded for the current IP core version, or the latest entry when the current version is not recorded yet), a modal asks to **Adopt** the current layout as a new version (asking for a new IP core version when the current one is already recorded; the `.ip.yml` is then edited and saved, again asking first when it has unsaved changes) or, only when the current IP core version is already recorded in every changed map, to **Overwrite** the layout recorded for that version. Dismissing the dialog cancels generation and writes nothing. A `vlnv.version` that is not valid for the core's version scheme is never recorded. If an edit or save fails part-way, the error names the files that were changed and are still unsaved. The `ipcraft generate --register-set-policy` equivalent is described under [Generate and verify](command-line.md#generate-and-verify) in the command-line reference.

The maps that are versioned are the ones generation loads: an array-entry import (`- import: regs.mm.yml`) versions the first map of the file, named as the entry overrides it; the `memoryMaps: { import: ... }` shortcut versions every map of a list file.

---

### Help and settings

| Command | Palette | Toolbar |
|---|:---:|:---:|
| `IPCraft: Open Extension Settings` | Yes | Yes |
| `IPCraft: Report Issue / Send Feedback` | Yes | Yes |

**Open Extension Settings** filters VS Code Settings to IPCraft options.

**Report Issue / Send Feedback** opens the project's issue and feedback page.

---

## Settings

Configure via **File → Preferences → Settings** and search for `IPCraft`, or edit `settings.json` directly.

### Vivado

| Setting | Type | Default | Description |
|---------|------|---------|-------------|
| `ipcraft.vivado.runner` | `"local"` \| `"docker"` | `"local"` | How IPCraft executes Vivado. `local` uses a native install; `docker` runs every command in a container. |
| `ipcraft.vivado.installDirs` | string[] | `[]` | *(local)* Vivado installation directories, one per version installed side by side (e.g. `/tools/Xilinx/Vivado/2024.2`). IPCraft detects each version and, for an existing project, uses the version it was created with. Leave empty to rely on `vivado` being in `PATH`. |
| `ipcraft.vivado.dockerImages` | object[] | `[]` | *(docker)* Docker images, one per version. Each entry needs `label` (the version shown in pickers) and `image`. |
| `ipcraft.vivado.pinnedVersion` | string | `""` | Version or label to use in this workspace without detecting or asking. Also set by **Select Vivado Version**. |
| `ipcraft.vivado.installDir`, `ipcraft.vivado.dockerImage` | string | `""` | Deprecated single-version forms of `installDirs` and `dockerImages`. |
| `ipcraft.vivado.defaultPart` | string | `"xc7z020clg484-1"` | Fallback FPGA part when no board has been selected. |
| `ipcraft.customBoards.vivado` | object[] | `[]` | Custom Vivado boards shown under **My Boards** in the board picker. Each entry requires `label` (string) and `part` (Xilinx part number). |
| `ipcraft.vivado.pinnedPart` | string | `""` | Part chosen and pinned for the current workspace via the board picker; takes precedence over `defaultPart` when set. Written by the board picker, not usually edited by hand. |

### Quartus

| Setting | Type | Default | Description |
|---------|------|---------|-------------|
| `ipcraft.quartus.runner` | `"local"` \| `"docker"` | `"local"` | How IPCraft executes Quartus. `local` uses a native install; `docker` runs every command in a container. |
| `ipcraft.quartus.installDirs` | string[] | `[]` | *(local)* Top-level Quartus installation directories, one per version (e.g. `/opt/intelFPGA_pro/23.1`). IPCraft locates `quartus_sh` and `qsys-edit` inside each and detects its version. |
| `ipcraft.quartus.dockerImages` | object[] | `[]` | *(docker)* Docker images, one per version. Each entry needs `label` and `image`. |
| `ipcraft.quartus.pinnedVersion` | string | `""` | Version or label to use in this workspace without detecting or asking. Also set by **Select Quartus Version**. |
| `ipcraft.quartus.installDir`, `ipcraft.quartus.dockerImage` | string | `""` | Deprecated single-version forms of `installDirs` and `dockerImages`. |
| `ipcraft.quartus.defaultDevice` | string | `"5CSEBA6U23I7"` | Fallback device part when no board has been selected. |
| `ipcraft.customBoards.quartus` | object[] | `[]` | Custom Quartus boards shown under **My Boards** in the board picker. Each entry requires `label` (string) and `device` (Intel/Altera part number). |
| `ipcraft.quartus.pinnedDevice` | string | `""` | Device chosen and pinned for the current workspace via the board picker; takes precedence over `defaultDevice` when set. Written by the board picker, not usually edited by hand. |

### Build

| Setting | Type | Default | Description |
|---------|------|---------|-------------|
| `ipcraft.build.jobs` | number | `4` | Number of parallel jobs passed to Vivado `launch_runs` and Quartus compilation. |

### GUI / X11

| Setting | Type | Default | Description |
|---------|------|---------|-------------|
| `ipcraft.gui.display` | string | `""` | `DISPLAY` environment variable to use for GUI tools (Vivado, Quartus, Platform Designer). Falls back to the process `DISPLAY` when unset. Useful for Remote SSH / X11 forwarding. |
| `ipcraft.gui.xauthority` | string | `""` | `XAUTHORITY` environment variable to use for GUI tools, for X11 forwarding setups that need an explicit auth file. |

### Generation

| Setting | Type | Default | Description |
|---------|------|---------|-------------|
| `ipcraft.generate.targets` | string[] | `[]` | Synthesis vendor targets to include when scaffolding (e.g. `["vivado"]`, `["vivado","quartus"]`). Empty array generates HDL and testbench only. |
| `ipcraft.generate.hdlLanguage` | `"vhdl"` \| `"systemverilog"` | `"vhdl"` | HDL language for RTL file generation. |
| `ipcraft.generate.includeTestbench` | boolean | `true` | Include a testbench when scaffolding a project. |
| `ipcraft.generate.includeDocs` | boolean | `true` | Generate a Markdown IP datasheet (`docs/<ip_name>_datasheet.md`) when scaffolding a project. |
| `ipcraft.generate.registerArrayStyle` | `"flat"` \| `"indexed"` | `"flat"` | HDL shape of register arrays in the generated register file; `indexed` emits array types indexed by the bus address. See [Register arrays](generator.md#register-arrays). |
| `ipcraft.generate.scaffoldPack` | string | `""` | Scaffold pack used for RTL/testbench generation. See [Scaffold Packs](../how-to/customizing-generated-files-with-scaffold-packs.md). |

### Testbench

| Setting | Type | Default | Description |
|---------|------|---------|-------------|
| `ipcraft.testbench.framework` | `"cocotb"` \| `"vunit"` | `"cocotb"` | Testbench framework. `cocotb` generates a Python/pytest test + Makefile; `vunit` generates a `run.py` + VHDL testbench entity. |
| `ipcraft.testbench.engine` | `"ghdl"` \| `"icarus"` \| `"verilator"` \| `"questa"` | `"ghdl"` | Simulation engine used by the generated testbench. |

### Toolbar

| Setting | Type | Default | Description |
|---------|------|---------|-------------|
| `ipcraft.toolbar.targets` | string[] | `["vivado","quartus"]` | Which vendor toolchain sections to display in the IP Core editor toolbar. |

### Import

| Setting | Type | Default | Description |
|---------|------|---------|-------------|
| `ipcraft.import.vendor` | string | `"user"` | Vendor name to assign when importing IP cores. `"user"` auto-detects from the git `user.email` domain. |
| `ipcraft.import.library` | string | `"ip"` | Default library name assigned when importing. |
| `ipcraft.import.version` | string | `"1.0.0"` | Default version string assigned when importing. |

### Paths

| Setting | Type | Default | Description |
|---------|------|---------|-------------|
| `ipcraft.busLibraryPaths` | string[] | `[]` | Additional directories to search recursively for custom bus definition YAML files (`.yml`/`.yaml`). |
| `ipcraft.ipRepositoryPaths` | string[] | `[]` | Additional directories to scan for IP cores (directories containing `.ip.yml` or `component.xml` files). |
| `ipcraft.scaffoldPackPaths` | string[] | `[]` | Additional directories to scan recursively for custom Scaffold Packs. See [Scaffold Packs](../how-to/customizing-generated-files-with-scaffold-packs.md). |

---

## IPCraft Build Sidebar Panel

The **IPCraft Build** panel in the Explorer sidebar shows the result of the last `IPCraft: Build` invocation. It has four states:

| State | Display |
|-------|---------|
| Idle | *No build yet — run IPCraft: Build* |
| Running | Spinner with *Building…* |
| Failed | Error icon with *Build failed — check Output Channel* |
| Success | Expandable tree of timing and utilization results |

When a build succeeds, the tree shows:

```
Vivado — OOC          PASS
├── Timing            PASS
│   ├── WNS +1.234 ns PASS
│   ├── WHS +0.456 ns PASS
│   └── Failing paths: 0
└── Utilization
    ├── LUT: 1,234 / 53,200 (2.3%)
    ├── FF:  2,891 / 106,400 (2.7%)
    └── BRAM: 4 / 140 (2.9%)
```

Clicking **Timing** or a CDC node opens the corresponding report file in the editor.

---

## Status Bar Item

The `$(circuit-board) IPCraft` item appears in the left status bar throughout the session.

| State | Display |
|-------|---------|
| Idle | `$(circuit-board) IPCraft` |
| Building | `$(loading~spin) Building…` |
| Passed (Vivado) | `$(pass) WNS +1.23ns` |
| Passed (Quartus) | `$(pass) Fmax 156 MHz` |
| Failed | `$(error) Build failed` (red background) |

Clicking the item opens the *IPCraft Build* Output Channel.
