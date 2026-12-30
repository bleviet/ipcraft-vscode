# Generator Reference

IPCraft can generate HDL, tests, documentation, and files for Vivado or Quartus.
The selected scaffold pack controls the exact file list and directory layout.

![Flow diagram: IP core, Generator, Linked memory maps, RTL, Tests, Documentation, Vivado files, Quartus files](../images/diagrams/reference-generator-1.drawio.svg)

The commands that run the generator, and the staging review that shows every
file before it is written, are described in
[Generating a project](../how-to/generating-a-project.md).

## Common output layout

A complete built-in pack may produce:

```text
generated-core/
├── rtl/
│   ├── <name>_pkg.vhd
│   ├── <name>.vhd
│   ├── <name>_core.vhd
│   ├── <name>_<bus>.vhd
│   └── <name>_regs.vhd
├── tb/
│   ├── <name>_test.py
│   ├── test_<name>_sim.py
│   ├── register_model.py
│   ├── verification_manifest.json
│   └── Makefile
├── docs/
│   └── <name>_datasheet.md
├── xilinx/
│   ├── component.xml
│   └── ...
└── altera/
    ├── <name>_hw.tcl
    └── ...
```

SystemVerilog output uses `.sv` files and normally includes a package, top
module, core module, bus wrapper, and register module.

Smaller packs intentionally produce fewer files. See
[scaffold packs](../how-to/customizing-generated-files-with-scaffold-packs.md).

## Cocotb verification source of truth

For generated cocotb tests, `tb/verification_manifest.json` replaces
`memmap.yml` as the machine-readable test input. IPCraft derives the manifest
once from the normalized memory-map model and records the origin of every kind
of fact:

- register layout, reset values, access types, and array bounds come from the
  specification;
- readable and writable masks, write effects, reserved/unmapped read behavior,
  and hardware/software arbitration come from generator policy;
- bus type, data width, and byte-enable support come from the resolved bus
  binding.

`tb/register_model.py` is the transport-independent scoreboard. The generated
AXI4-Lite and Avalon-MM adapters drive that same model. The
`memmap.yml.j2` template remains available to scaffold packs as a
driver/documentation projection, but generated cocotb tests neither load nor
interpret it. It is therefore not a second verification oracle.

## Generation options

| Option | Default | Meaning |
|---|---|---|
| `targets` | `[]` | Vendor outputs such as `vivado` or `quartus` |
| `hdlLanguage` | `vhdl` | `vhdl` or `systemverilog` |
| `includeVhdl` | `true` | Include RTL files, in VHDL or SystemVerilog despite the name |
| `includeRegs` | `true` | Include generated register logic |
| `includeTestbench` | `true` | Include test files |
| `includeDocs` | `true` | Include generated Markdown documentation |
| `includeVivadoProject` | `false` | Include Vivado project and build scripts |
| `targetPart` | Setting value | Vivado FPGA part |
| `includeQuartusProject` | `false` | Include Quartus project files |
| `quartusDevice` | Setting value | Quartus device part |
| `indentStyle`, `indentSize` | Pack or setting value | Indentation of generated HDL, Tcl, XDC, and SDC files |
| `registerArrayStyle` | `flat` | HDL shape of register arrays: `flat` or `indexed` (see [Register arrays](#register-arrays)); the setting is `ipcraft.generate.registerArrayStyle` |
| `framework`, `engine` | Setting value | Testbench framework (`cocotb`, `vunit`) and simulator |

The IP Core toolbar writes the common choices to the current file or workspace
settings. Commands may ask for a missing part or device.

## Vendor targets

| Target | Packaging output |
|---|---|
| None | HDL, tests, and documentation only |
| `vivado` | `component.xml` and Vivado XGUI metadata |
| `quartus` | Platform Designer `_hw.tcl` component |
| Both | Both vendor packages |

Project creation is a separate choice. For example, Vivado packaging can be
generated without creating an out-of-context synthesis project.

Platform Designer stops with `Missing required signal(s): awprot, arprot` when
an AXI interface lacks a signal that it requires:

| Interface | Signals | Quartus 21.1.1 | Quartus 25.1 | IPCraft |
|---|---|---|---|---|
| AXI4-Lite slave | `AWPROT`, `ARPROT` | Required | Optional | Optional |
| AXI4-Lite master | `AWPROT`, `ARPROT` | Required | Required | Required |
| AXI4 master | `AWPROT`, `ARPROT`, `WLAST` | Required | Required | Required |

IPCraft shows a warning when it generates a `_hw.tcl` for an AXI4-Lite slave
without them. To use the core in an older version, add the signals to the slave
in the `.ip.yml` and generate the core again:

```yaml
useOptionalPorts: [AWPROT, ARPROT]
```

The signals are then ports of the top level, too. The generated register
interface does not use them.

A master always has the signals, as the Arm AXI specification requires. Your
HDL has to drive them, like the other outputs of the master. The value `000` of
`AWPROT` and `ARPROT` means an unprivileged, secure data access. Set bit 1 to
`1` for a non-secure access. To leave a signal out, for example because the
master only reads, list it in `absentPorts` of the interface.

### Several reads or writes on the way (Avalon-MM)

An Avalon-MM interface with `readdatavalid` can start a read before the data of
the last one has arrived. The `_hw.tcl` tells Platform Designer how many
transactions can be on the way. Set the numbers in the `.ip.yml`:

```yaml
- name: mem
  type: ipcraft:busif:avalon_mm:1.0
  mode: master
  useOptionalPorts: [address, read, readdata, readdatavalid, waitrequest]
  interfaceProperties:
    maximumPendingReadTransactions: 32
```

| Property | Without it, the `_hw.tcl` has |
|---|---|
| `maximumPendingReadTransactions` | `1` with `readdatavalid`, `0` without |
| `maximumPendingWriteTransactions` | No line, so Platform Designer uses its own default |

Both work for masters and slaves. A value is a whole number from 0, or an
expression with the parameters of the core, such as `FIFO_DEPTH * 2`.

Set the number of reads for a master that does not wait for each answer. With
the value `1`, Platform Designer does not build the logic that keeps the read
data in order when the master changes from one slave to another. Data can then
arrive in the wrong order.

The `_hw.tcl` importer reads both properties. A value that it cannot read, such
as a calculation in Tcl, is left out with a warning.

## Bus selection

The generator connects the registers to the first memory-mapped slave in
`busInterfaces`. If the core has several, list the one with the `memoryMapRef`
of the registers first. IPCraft has register wrappers for two buses:

| Bus | Wrapper |
|---|---|
| AXI4-Lite | `<name>_axil` |
| Avalon-MM | `<name>_avmm` |

For a register interface with another bus, such as AXI4, generating stops with
an error. Change the type of the interface to `ipcraft:busif:axi4_lite:1.0`:
Vivado and Platform Designer connect an AXI4-Lite slave to AXI4 masters by
themselves. Or use a [scaffold pack](../how-to/customizing-generated-files-with-scaffold-packs.md)
with a wrapper of your own. The error names the template that the pack needs, for
example `bus_axi4.sv.j2`.

Use a full interface identity when possible, such as
`ipcraft:busif:axi4_lite:1.0`. IPCraft normalizes supported short names before
choosing templates.

### Addresses outside the registers (AXI4-Lite)

The AXI4-Lite wrapper answers an address after the last register with `SLVERR`.
A write there changes no register, and a read returns 0.

The wrapper compares the lowest 12 bits of the address (4 KB), or more if the
registers need more. It does not compare the bits above, because Vivado connects
the full address with the base address of the core. This has two limits:

- **Addresses 4 KB or more away.** If the address port has more bits than the
  wrapper compares, such an address still reaches a register. For example, with
  two registers and a 32-bit port, `0x1000` is register `0x0` again.
- **Offsets that are not a multiple of 4 KB.** For registers of more than 4 KB
  it is the next power of two, for example 8 KB. A core at such an offset answers
  with `SLVERR`, unless its address port is so narrow that it does not get the
  offset. Vivado does not choose such an offset by itself, but accepts one for a
  range of less than 4 KB (down to 128 bytes) that you set by hand. Platform
  Designer passes only the address inside the core, so it is not affected.

### Registered AXI4-Lite writes (VHDL)

The VHDL register bank `<name>_regs` has the generic `G_REG_WRITE`:

| `G_REG_WRITE` | Register write | Used by |
|---|---|---|
| `false` (the default of the bank) | In the cycle of `wr_en` | The Avalon-MM wrapper, and your own wrappers unless you set it |
| `true` | One cycle after `wr_en`, from one registered write select per register (`wr_sel_q`) | The generated AXI4-Lite wrapper |

The AXI4-Lite wrapper registers the write enable (`wr_en_q`) and sets
`G_REG_WRITE => true`. Each register enable then comes from a single select
flip-flop instead of an address decoder, which lets the bank close timing at
high clock rates (400 MHz in the reference build). `BVALID` comes with the
register write, two cycles later than with an unregistered write.

The address, data and strobe latches of the wrapper (`awaddr_int`,
`wdata_latch`, `wstrb_latch`) stay stable until the B handshake. A core that
runs at such clock rates can relax the paths from them with a scoped
multicycle constraint.

A wrapper of your own that sets `G_REG_WRITE => true` must hold `wr_addr`,
`wr_data` and `wr_strb` stable until the register write and must account for
the extra cycle.

## Clocks and resets

The top level has a port for every clock and reset of the `.ip.yml`, with its
name and polarity. The core (`<name>_core`) gets all of them:

| In the `.ip.yml` | Port of the core |
|---|---|
| First clock | `clk` |
| First reset | `rst`, always active-high: the top level inverts an active-low reset |
| Every further clock | Its own name |
| Every further reset | Its own name and polarity: an active-low reset stays active-low |

The first clock and the first reset also drive the bus wrapper and the
registers. Signals between the registers and logic with another clock need a
clock domain crossing, which you write in the core.

A further clock must not be named `clk`, and a further reset must not be named
`rst`, because the core has these ports already. In VHDL this includes `CLK` and
`Rst`. Generation stops with an error then, also if the core is a file of your
own (see [Reserved words](#reserved-words)).

In VHDL, the top level has no core at all if the IP core has a memory-mapped
slave and ports of its own, but no registers. So further clocks and resets are
not connected either. The ports are connected to the bus wrapper instead. With
AXI4-Lite, the wrapper only sets the outputs to 0 until you write its logic. With
Avalon-MM, this VHDL does not compile yet.

If you add a clock or a reset to a core whose `<name>_core` file is your own
(`managed: false`), add the port there, too. Otherwise the generated top level
does not compile.

### Cores without a clock or a reset

The built-in templates write a clock or reset only if the `.ip.yml` declares it.
Otherwise the top level, the core, `_hw.tcl` and the tests have no port or
interface for it. Without a clock, the generated test only waits for some time.
Templates of your own in a scaffold pack have to check `has_clock` and
`has_reset` for this (see [Template data](#template-data)).

IPCraft's bus wrapper, registers and core for a memory-mapped slave need a clock
and a reset. If one of them is missing, generation stops with an error that shows
the lines to add, for example:

```yaml
resets: [{ name: rst, direction: in, polarity: activeHigh }]
```

There is no error if IPCraft generates no HDL for the core except test benches:
if all its files are your own (`managed: false`), or with the pack
`builtin-minimal`, which generates only a top level without logic.

Platform Designer has rules of its own. It rejects an Avalon-MM, AXI4-Lite or
AXI4-Stream interface without a clock or a reset, and gives a warning for
Avalon-ST. So declare both for a core with such an interface, also if your HDL
does not use the reset.

## Reserved words

Names from the YAML that are reserved words of the generated language (VHDL-2008
or SystemVerilog-2017) are handled by what they name:

| Name | Result |
|---|---|
| Field, or register outside an indexed or banked array | Gets the suffix `_reg` in the HDL: field `INPUT` is `regs_in.ctrl.input_reg` in SystemVerilog, and stays `input` in VHDL, where it is not reserved |
| Field named like one of the methods below, in SystemVerilog only | Gets the suffix `_reg`, too: field `FIRST` is `regs_in.ctrl.first_reg` |
| Array and the registers inside it, when generated with array types | Gets the suffix `_reg` for a word of either language (see [Register arrays](#register-arrays)) |
| Core, clock, reset, port, parameter | Generation stops with an error that has all such names, because they are the interface of the core |

Quartus Prime does not compile a struct whose field has the name of one of these
methods, although the name is legal in SystemVerilog: `first`, `last`, `next`,
`prev`, `num`, `name`, `len`, `putc`, `getc`, `toupper`, `tolower`, `compare`,
`icompare`, `substr`, `atoi`, `atohex`, `atobin`, `atoreal`, `itoa`, `octtoa`,
`bintoa`, `realtoa`, `sum`, `product`. Registers, ports and parameters may have
these names. Only `next` is also a reserved word, in VHDL, so the rules of the
table for reserved words apply to it there and in arrays.

Names with a prefix or suffix, such as `input_pulse` or `C_REG_SELECT_ADDR`, are
valid and stay. Documentation, vendor files and tests keep the names of the YAML.
Generation also stops when a new name is already taken, for example with the
fields `INPUT` and `INPUT_REG` in one register.

A name that one entity, module, record or struct declares twice also stops
generation. VHDL ignores the case of names, SystemVerilog does not. The
generated HDL has ports of its own, which count, too:

- In the core (`<name>_core`), the first clock is `clk` and the first reset is
  `rst`, whatever they are named in the `.ip.yml`. The core also has `regs_in`
  and `regs_out` for its registers.

Give a signal with such a name a prefix or another name, for example the `clk` of
a conduit without a prefix.

IPCraft reads these names from the HDL files it generates for the selected
language, so a scaffold pack whose templates change a name decides what is valid.
Hand-written HDL, also a file marked `managed: false` in `fileSets`, is not
checked and can still be packaged. But a generated top level that connects two
signals to the same port of a hand-written core is an error. In a template of
your own, a SystemVerilog port list or struct with macros or `ifdef` is not
checked either, and in a Verilog file (`.v`, `.vh`) only names declared twice
are reported.

## Register arrays

A register array (`count` greater than 1) is a group of registers or a single
register that repeats every `stride` bytes. The generated register file has two
shapes for it, chosen with the setting `ipcraft.generate.registerArrayStyle`,
the generation option `registerArrayStyle` or, on the command line,
`--register-array-style <flat|indexed>`. The software-visible address map is
the same in both shapes: every instance of every register is at the same
address, and addresses between the element registers (padding inside the
stride) are unmapped, so a write is ignored and a read returns 0.

| Style | Generated HDL |
|---|---|
| `flat` (default) | Every instance is a register of its own: `CHANNEL_0_GAIN`, `CHANNEL_1_GAIN`, ... in the package, one record member, one write select and one block of logic per instance |
| `indexed` | Array types, one write select and one block of logic per element register; the instance index is derived from the bus address |

For a group array `CHANNEL` (4 instances) with the registers `GAIN` and
`STATUS`, the indexed package declares an element record per direction, an
array of it and one member of each aggregate:

```vhdl
constant C_ARR_CHANNEL_BASE   : natural := 64;  -- address of instance 0
constant C_ARR_CHANNEL_COUNT  : natural := 4;
constant C_ARR_CHANNEL_STRIDE : natural := 16;  -- bytes between instances

type t_arr_channel_sw2hw is record
  gain : t_reg_channel_gain;
end record;
type t_arr_channel_sw2hw_array is array (0 to C_ARR_CHANNEL_COUNT-1) of t_arr_channel_sw2hw;

type t_regs_sw2hw is record
  ctrl    : t_reg_ctrl;
  channel : t_arr_channel_sw2hw_array;
end record;
```

Core logic reads `regs_in.channel(i).gain` instead of `regs_in.channel_2_gain`
and can loop over the instances. A flat array (`SAMPLE_CNT`, no child
registers) becomes an array of the register type instead, with no wrapper
record: `regs_in.sample_cnt(i).<field>`, and likewise `sample_cnt_pulse(i)`,
`sample_cnt_clear(i)` and `sample_cnt_val(i)` for event pulses and hardware
values. `C_REG_<name>_ADDR` of an element register is its address in instance 0.

The register file keeps one write select per element register. It derives the
instance from the write address (`(address - base) / stride`), registers the
index together with the selects when `G_REG_WRITE` is `true`. A read derives
its own index and the register inside the element from the read address and
selects the same register of instance 0. W1C, self-clearing and change-of-state arbitration run every
clock for every instance. Only the outermost array is indexed: an array inside
an array element is unrolled in the element (`CHANNEL_TAP_0`, `CHANNEL_TAP_1`).
Registers that are not in an array are the same in both styles, and a core
without arrays generates identical files in both.

The element record types and their reset constants of a group array are named
`t_arr_<name>_sw2hw`, `t_arr_<name>_hw2sw` (arrays: `..._array`) and
`C_ARR_<NAME>_SW2HW_RESET`, `C_ARR_<NAME>_HW2SW_RESET`, so an array named
`REGS` does not clash with `t_regs_sw2hw`.

In SystemVerilog the same shape is built from packed structs. The aggregate
structs keep their names. A group array is a packed array of an element struct
per direction (`arr_<name>_sw2hw_t`, `arr_<name>_hw2sw_t`), a flat array is a
packed array of the register struct, and the address constants are localparams:

```systemverilog
localparam int C_ARR_CHANNEL_BASE   = 64;  // address of instance 0
localparam int C_ARR_CHANNEL_COUNT  = 4;
localparam int C_ARR_CHANNEL_STRIDE = 16;  // bytes between instances

typedef struct packed {
  channel_gain_t gain;
} arr_channel_sw2hw_t;

typedef struct packed {
  ctrl_t ctrl;
  arr_channel_sw2hw_t [C_ARR_CHANNEL_COUNT-1:0] channel;
} regs_sw2hw_t;
```

Core logic reads `regs_in.channel[i].gain`. The SystemVerilog register file does
not index with a variable: it uses a generate loop per array, so each instance
has its own write process whose write address is `REG_<element>_ADDR + k *
C_ARR_<array>_STRIDE` and its own read word, and the read process selects the
instance from the read address. The interface, the address map and the behavior
are the same as in VHDL, and the generate loops are not visible to the core.
In a banked array the write address is the window address and the write
condition compares the selector field with `k`.

A register without fields is the whole bus word. In SystemVerilog its struct has
the one member `value`, for example `regs_in.scratch.value`; in VHDL the register
itself is a `std_logic_vector`, `regs_in.scratch`.

A register inside a group array whose name is a reserved word of VHDL or
SystemVerilog, such as `PARAMETER`, becomes the record member `parameter_reg`.
Its fields follow the rule for fields in [Reserved words](#reserved-words).

An array is indexed only when the indexed shape describes the same address map
as the flat one. It stays unrolled, with the flat names (`CHANNEL_0_GAIN`, ...)
and no entry in `register_arrays`, when an element register starts at or beyond
the stride, when a register outside the array (a scalar, or an instance of
another array) has an address inside the span `[offset, offset + count * stride)`
of the array, or when a name the indexed shape introduces clashes with another
register name, also with the suffixes the generated records, types and signals
add to a name, or, for the members of one element, after the reserved-word
mapping above. Other arrays of the same core are indexed
independently.

### Banked arrays

An array with a `selector` (needs `apiVersion: "1.4"`, see
[Specification Schemas](specification-schemas.md#banked-register-arrays)) has one
address window. Generation treats it as follows:

- The flat register list holds the registers of the array once, at the window,
  named without an instance index (`CHANNEL_GAIN`, or `SAMPLE_CNT` for a flat
  array). The register map of `component.xml`, the datasheet and the
  verification manifest list it the same way.
- The HDL always uses array types for it, whatever `registerArrayStyle` is: the
  style only decides how direct arrays are generated. Hardware sees every
  instance (`regs_in.channel(i).gain`, `regs_in.channel[i].gain`), and the
  constants `C_ARR_<NAME>_BASE`, `_COUNT`, `_STRIDE` and `_END` (the end of the
  window) describe it.
- Software reads and writes the instance whose index is the value of the
  selector field. A write goes to that instance only. A value of `count` or more
  selects no instance: reads return 0 and writes are ignored, as for padding
  inside the window. Hardware events (W1C pulses, self-clearing, change of state)
  still reach every instance every clock.
- The VHDL register file reads the selector from the stored register at the
  register write, not registered with the write selects, so with `G_REG_WRITE`
  a transfer that writes the selector takes effect for the next transfer.
- In the generated cocotb tests the registers of a banked array are marked
  `banked` in `verification_manifest.json`, together with where the selector
  field sits (`selectorOffset`, `selectorBitOffset`, `selectorBitWidth`). The
  generic reset, access and random checks skip them, and their addresses stay
  mapped. A separate test, `test_banked_register_arrays`, checks each banked
  array by selecting first: it reads the reset values of every instance through
  the window, writes a different value to every instance and reads each one back
  (an instance that ignores the selector fails), and, when the selector field can
  hold values of `count` or more, checks that those read 0 and ignore writes.
  The expected values come from a per-instance copy of the register model
  (`BankedArrays` in `tb/register_model.py`), which applies writes with the same
  `apply_write` as every other register.

Generation fails, with the issues listed, when a `selector` breaks a rule (code
`selector.*`: not an array, nested, malformed, selector register or field
missing or unsuitable, field too narrow, an element register that does not end
inside the stride window: its offset plus its size in bytes must be at most
`stride`), when the core declares an `apiVersion` older than `1.4` (`selector.formatVersion`),
or when the window cannot be generated (`selector.notIndexable`): another
register lies inside the window, or the names generated for the array clash with
another register. A banked array has no unrolled form, so unlike a direct array
it never falls back to flat registers.

The release gate (the check before a release is created) runs the same
`selector.*` checks for both register array styles, `flat` and `indexed`,
because it does not know the style a design is generated in later. A banked
array that cannot be generated in one of the two styles therefore blocks a
release even though generating with the other style succeeds.

## Template data

Templates use Nunjucks and have a `.j2` suffix. IPCraft searches the selected
scaffold pack first, then the built-in template library.

![Flow diagram: Output rule, Condition passes?, Skip file, Custom template found?, Render custom template, Render built-in template, Stage output](../images/diagrams/reference-generator-2.drawio.svg)

Templates do not read the YAML directly. IPCraft first validates the IP core and
its memory maps and converts them into one versioned object, so every template
sees the same calculated values: resolved widths and parameters, the primary
clock and reset with their polarity, the bus type and its expanded signals,
registers sorted by address with their software and hardware access behavior,
and the address width. Editor-only state such as `rowId`, selected cells, or
unfinished drafts is never part of it. Templates should use these calculated
values instead of interpreting raw access strings or bus aliases themselves.

Common template values:

| Value | Meaning |
|---|---|
| `name`, `display_name` | Core names suitable for files and headings |
| `is_systemverilog` | Whether SystemVerilog is selected |
| `bus_type` | Short bus name used by templates |
| `has_memory_mapped_slave` | Whether register-bus output is needed |
| `has_endian_swap` | Whether top-level endian reflow logic is needed |
| `registers` | Registers sorted by address, with every instance of a register array as a register of its own |
| `register_array_style` | `flat` or `indexed`: the style of direct arrays. A banked array is always rendered with array types |
| `register_arrays` | One entry per register array rendered with array types (one that stays unrolled has none): `name` (the prefixed array name, without `_<i>`), `count`, `stride`, `offset` (byte address of instance 0, or of the window of a banked array), `kind` (`group` or `flat`) and `selector` (`{ register, field, width }` of a banked array, else `null`) |
| `indexed` | The same lists as the top-level `registers`, `sw_registers`, `hw_registers`, `w1c_registers`, `sc_registers`, `cos_registers` and `mixed_registers`, but with one register per element register of an array (carrying `array`: `name`, `member`, `count`, `stride`, `offset`) instead of one per instance. Scalar registers are unchanged. Equal to the flat lists when `register_arrays` is empty |
| `address_word_addressed` | Whether the Avalon-MM `address` port is word-addressed, that is narrower than `addr_width` (also set on each expanded bus interface, always `false` for a master) |
| `address_shift` | `log2` of the bytes per data word when `address_word_addressed`, else 0; the wrapper shifts the port value left by it, and a testbench drives byte offset `>>` it |
| `bus_ports`, `user_ports` | Physical interface and standalone ports |
| `interrupt_ports` | Interrupt signals with resolved bus-interface and clock associations |
| `endian_swap_ports`, `endian_swap_widths` | Ports and fixed widths used by endian reflow logic |
| `generics` | Core parameters |
| `xgui_pages` | Parameter `uiPage`/`uiGroup` layout as a page-group-parameter tree, for the Vivado xGUI |
| `display_items` | The same layout flattened into Platform Designer `add_display_item` records |
| `has_clock`, `has_reset` | Whether the `.ip.yml` declares at least one clock or reset |
| `clock_port`, `reset_port` | Primary clock and reset names. Without a declared one they are `clk` and `rst`, so check `has_clock` and `has_reset` before you use them |
| `secondary_clocks`, `secondary_resets` | All further clocks and resets, which are ports of the top level and of the core |

A scaffold pack can declare the template-data version it needs with
`apiVersion` in `scaffold.yml`, for example `^1.0`. IPCraft checks that range
before rendering and rejects a pack that needs an incompatible version, instead
of rendering files with missing values. A pack without `apiVersion` is
accepted. The data contract does not guarantee that every generated file is
valid for every tool: compile the output and run the relevant vendor tests
before publishing a pack.

The versioned template-data schema is
`src/generator/contract/template_context.schema.json`. Template variables use
snake case by design; TypeScript and IPCraft schema properties use camel case.
The current contract version is 1.10.0. Version 1.10.0 adds `has_clock` and
`has_reset`. A pack pinned to `~1.9` is rejected and must update its range.
Version 1.9.0 adds `register_array_style`,
`register_arrays` and `indexed` for register arrays rendered with array types (the
indexed style, and banked arrays). The existing register
lists are unchanged, but a pack pinned to `~1.8` is rejected and must update its range.
Version 1.8.0 adds `extensions` on the registers and
fields of `memory_maps`: the vendor extension keys (`x-...`) of the `.mm.yml` entry, verbatim,
e.g. `reg.extensions['x-readSideEffect']`, `version_ref` on those registers and fields, and per map
`versions`: each version of the map's `versionHistory` (oldest first) with `version`, `register_set`,
`crc8`, `crc16` and the layout it shipped with as `address_blocks`, `$version` references resolved
for that version. Version 1.7.0 adds `is_constant` and
`version_ref` on fields, `is_constant` and `version_ref` on registers, the `constant` value of
`read_source`, and the top-level `version_scheme`, `version_history` and
`version_file_suffix` for `$version` register references. Version 1.6.0 adds
`address_word_addressed` and `address_shift`, and flags each expanded bus
interface with `address_word_addressed`. Packs pinned to `~1.5` are rejected by
1.6.0 and must update their range. Version 1.5.0 adds per-register
`write_fields`, `needs_write_branch` and `read_source`, and register `access`
is derived from field accesses when a register has fields. Version 1.3.0 adds
`display_items`, display labels and Tcl-safe renderings for parameter metadata
and defaults.
Platform Designer group entries use stable internal IDs with their authored
`uiPage`/`uiGroup` text in `display_name`; templates should not treat the ID as
the visible label. Packs pinned to `~1.2` or an earlier minor must update their
range after validating the additive parameter layout context; built-in packs
use the compatible `^1.0` range.

## Testbench selection

| Framework | Supported simulator choices | Main output |
|---|---|---|
| Cocotb | GHDL, Icarus Verilog, Verilator, Questa | Python tests and simulator runner |
| VUnit | GHDL | `run.py` and VHDL testbench |

The framework controls how tests are written. The simulator choice controls how
the generated HDL is compiled and run.

See [Running a Cocotb simulation](../how-to/run-cocotb-simulation.md).

## Vendor build output

Vivado builds write reports under `xilinx/build/`; Quartus builds write output
under `altera/build/`. IPCraft parses timing and resource-use reports for the
Build view.

For commands, configuration, and report states, see
[Building a project](../how-to/building-a-project.md).

## Command line

The `ipcraft` command runs the same generator outside VS Code. See
[Command line](command-line.md).

## Contributor implementation

Implementation details belong in [generator architecture](../architecture/generator-backbone.md).
Source templates are under `src/generator/templates/`; copied files under
`dist/templates/` must not be edited.
