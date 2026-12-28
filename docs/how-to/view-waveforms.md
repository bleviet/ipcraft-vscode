# Viewing Waveforms

The waveform viewer shows the result of a simulation inside VS Code. It opens
`.vcd`, `.ghw`, and `.fst` files, groups the signals of a bus by channel, and can
show the data of a stream as the fields of its packets. It only reads the
waveform file and never changes it.

![Waveform viewer with an AXI4-Lite interface grouped by channel and two cursors](../images/waveform-viewer-light.png)

| Area | Shows |
|---|---|
| Signal panel, on the left | The modules and signals of the file, with a search box |
| Name and value columns | The signals you added, and their values at the active cursor |
| Waves | The signals over time, with the slider below them |
| Bottom line | The times of both cursors, the time and frequency between them, why a jump, a packet format, or collapsing did nothing, and the time step if the file does not name it |

The toolbar has a button for everything you do often. Its tooltip names the key, and for a
disabled button what to select first. Press `?`, or the button at the right end of the toolbar, for
the list of all keys and mouse actions, and type a word such as `edge` to search it. The same list is in
[Keyboard shortcuts](../reference/keyboard-shortcuts.md#waveform-viewer).

If you know ModelSim: `I`, `O`, `C`, `+`, `-`, `Tab`, and `Shift+Tab` work as there. `F` and `R` jump to
edges here, so the full time range is on `A`.

## Open a waveform

1. Open a `.vcd`, `.ghw`, or `.fst` file from the Explorer. The viewer starts by
   itself.
2. Double-click a module in the signal panel to add its signals.
3. Click in the waves to place a cursor. The value column shows the values at that
   time.
4. Press `C` to zoom in at the cursor, and `A` to see the whole run again.

Without a waveform of your own, use `bus_protocols.ghw` from
[examples/waveforms](https://github.com/bleviet/ipcraft-vscode/tree/main/examples/waveforms).
It has AXI4, AXI4-Lite, AXI4-Stream, Avalon-MM, and Avalon-ST traffic.

## Add signals

| Goal | Do this |
|---|---|
| Add one signal or the signals of one module | Double-click it, or select it and press `Enter` or `Space` |
| Add several | Select with `Shift` or `Ctrl` and click, then press `Enter` or **Add selected** |
| Add a module with everything below it | `Shift+Enter`, or right-click and **Add selected and everything below** |
| Add the whole file | **Add all signals** |
| Add signals at a certain place | Drag them from the panel into the waves; a line shows where they land |

In the panel, a check mark means that a signal, or every signal of a module and
the modules below it, is in the waves. A dot means that some of them are. Point at
the entry to see the numbers.

Press `B` to hide the panel and give the waves its room. Press `B` again to bring
it back as it was.

### Find a signal

Press `/` or `Ctrl+F` and type parts of the path, separated by spaces: `lite awvalid`
finds `s_axil_awvalid` in `u_axi4_lite`. When nothing matches, the viewer looks for
names with the same letters in the same order, so `axiawv` finds `m_axi_awvalid`. `Enter` adds
the selected result; **Add all results** adds all of them. In the search box, `Space` separates the parts and adds nothing.

To go to a signal that is already in the waves, press `S`. Every row in view gets a
label of one or two letters; type it to select that row.

## Move through time

| Goal | Keys | Mouse |
|---|---|---|
| Zoom in and out | `I`, `O` or `+`, `-` | `Ctrl` and wheel, the toolbar, or right-click and **Zoom in here** or **Zoom out here** |
| Zoom in at the cursor | `C` | Target button in the toolbar, or right-click |
| Show the whole run | `A` | Frame button in the toolbar, or right-click |
| Move left and right | `Left`, `Right` | Drag with the middle button, `Shift` and wheel, or the slider |
| Go to the start or the end | `Home`, `End` | Drag the slider |
| Next and previous change of the selected signal | `L`, `H` or `Tab`, `Shift+Tab` | Arrow buttons in the toolbar |
| Next and previous rising edge | `R`, `Shift+R` | Edge buttons in the toolbar |
| Next and previous falling edge | `F`, `Shift+F` | Edge buttons in the toolbar |

The keys act on the waves: click there first when the focus is in the signal panel.

### Measure a time

1. Click where the measurement starts. This places cursor 1.
2. Hold `Shift` and click where it ends. This places cursor 2.

You can also right-click and choose **Place cursor 1 here** or **Place cursor 2 here**. A
click near a change of the row under the pointer lands exactly on that change. Press
`1` or `2` to choose the cursor that clicks and jumps move.

A line in the ruler runs from one cursor to the other and shows the time between them. The bottom
line shows it too, with its frequency and the times of both cursors:

- Click cursor 1 or 2 there to choose it and bring it into view.
- Click the time between the cursors to see both.

### Set the time step of a GHW file

A `.ghw` file counts time in steps and often does not say how long a step is. The bottom
line then shows the list **Assumed time step**, and the viewer takes 1 fs, the default
of GHDL. cocotb runs GHDL with 1 ps, so its times are 1,000 times too small: choose **1 ps**
in the list. The viewer remembers the choice for this waveform, and a saved layout
contains it.

Makefiles that IPCraft generates for cocotb and GHDL simulate with steps of 1 fs, so
their times are right with **1 fs**. For an older Makefile, add this line
above its `include` line and simulate again:

```make
COCOTB_HDL_TIMEPRECISION ?= 1fs
```

If you chose **1 ps** for this waveform before, choose **1 fs** after the reload.

## Arrange the signals

Signals of one module arrive as a group with the name of the module. In it, bus
interfaces are recognized by their port names: an AXI4 or AXI4-Lite interface is
split into write address, write data, write response, read address, and read data,
and an Avalon-MM interface into address and control, write, and read.

A group has a bold name on a shaded row. The names of its signals start further to the
right, below a thin line that runs down from the arrow of the group.
While you scroll through a long group, its row stays in view below the time ruler, with
those of the groups around it. Click it to go back to the start of the group.

| Goal | Do this |
|---|---|
| Group the selected rows, or rename a group | `G`, then type the name |
| Dissolve a group | `Shift+G` |
| Fold or unfold a group | `Enter` or `Space`, or click its arrow |
| Fold or unfold several groups | Click the first name, `Shift`+click the last one, then press `Enter` or `Space` |
| Fold or unfold all groups | The buttons beside **Name**, or right-click and **Collapse all** or **Expand all** |
| Insert a divider above the active row | `D`, then type a name or leave it empty |
| Rename a group or divider | `F2`, or double-click its name |
| Move rows | Drag them, or press `Alt+Up` and `Alt+Down` |
| Remove rows | `Delete` |
| Show values as hexadecimal, binary, unsigned, signed, or ASCII | Select the rows and use the list in the toolbar |
| Give waves a color | Select the rows, right-click a name or a wave, and pick a swatch beside **Color**. **Clear color** takes it away |
| Take back or repeat a change | `Ctrl+Z`, `Ctrl+Y` |

While you drag, a line shows where the rows land and the group they go into is
highlighted. Below the last row of a group, move the pointer to the left to drop
them outside the group. `Escape` cancels.

Colors help to follow a few signals among many. The menu has six of them, and a bar at the
left edge marks each row that has one:

![The context menu of a signal with six color swatches, and rows with a pink, a cyan, and a magenta wave](../images/waveform-colors-light.png)

## See which clock a signal belongs to

Press `Shift+C`, or the clock button in the toolbar, to give each clock and its signals one color.
Press it again to get the usual colors back.

![Signals of two clocks in two colors, with the clock bar below the toolbar](../images/waveform-clock-domains-light.png)

A waveform file does not say which clock a signal belongs to. The viewer finds clocks by names
with `clk` or `clock`, or by their regular edges when no signal has such a name. It then compares
when each signal changes with the edges of the clocks. Point at the name of a signal to see the
result, for example `Clock: axi_aclk, 125 MHz, 98% of changes on its rising edges`. The bar below
the toolbar shows the same for the active row.

| Goal | Do this |
|---|---|
| Select the signals of a clock | Click the clock in the bar |
| Give another clock a color | Open **more** in the bar and choose the clock. It takes the color that has been in use the longest |
| Choose another clock for a signal | Select the rows, right-click, choose **Clock domain...** and pick the clock. **Automatic** goes back to what the viewer finds |

In a menu with many clocks, type the first letters of a name to go to it.

Only five clocks have a color at a time, and no two clocks have the same one. The first clocks
among your rows get them and keep them while you add and remove rows. Gray means a clock without a
color, or that the clock is not known: the signal changes never or only a few times, it fits several
clocks, or it fits none. The tooltip says which. In a file without any clock, waves keep their usual
colors. A [color you gave a wave](#arrange-the-signals) yourself stays.

!!! warning "This is no check of clock domain crossings"
    The colors help you read waves. They do not show whether a signal crosses from one clock
    to another safely, and they can be wrong: a signal that changed only a few times, or clocks
    with edges at the same times, leave little to compare. Use a CDC tool for that check.

The viewer cannot always find the right clock. Choose it with **Clock domain...** in these cases:

- **Signals change a fixed time after the edge.** This is so in gate level simulations with delays,
  and in models that assign with a delay such as `#1`.
- **A signal of a fast clock changes only in step with a slower one.** With an enable on every second
  edge of 200 MHz it looks like a signal of an aligned 100 MHz clock. The same happens beside a
  divided clock, such as with an enable on every 4th edge.
- **A clock from outside the module fits better.** A signal can be unsure even in a module with only
  one clock, when an aligned clock from elsewhere explains its changes better.
- **A signal changes only once.** In a module with one clock it is taken as a signal of that clock,
  which can be wrong for a reset from elsewhere.

## Show the packets of a stream

Long data words are hard to read in hexadecimal. With a
[packet format](describing-stream-packet-formats.md), the viewer shows the fields
of an AXI4-Stream or Avalon-ST interface below its data signal.

![Packets of an AXI4-Stream interface, with the fields of its header as rows of their own](../images/waveform-packets-light.png)

The first row below the data shows the sections of the packet, such as `header`,
`body 1`, and `body 2`. Each field has its own row with names, signs, and units as the
format describes them, and keeps its value until a later beat brings a new one.

A format is used without asking when an `.ip.yml` in the workspace names it with
`packetFormatRef` for an interface with the same prefix, bus, and data width. To
choose one yourself:

1. Select a signal of the stream and press `P`, use the packet format button in the toolbar, or
   right-click the signal and choose **Packet format...**.
2. Pick a format. The list has those from the `*.pkt.yml` files of the workspace that fit.
   **Browse...** opens another file, **None** removes the format, and **Automatic** goes back
   to the format that an `.ip.yml` names.
3. If the design has more streams like this one, choose whether they get the format too.

The viewer remembers the choice for this workspace, and rows follow the `.pkt.yml`
file when you save it. If it asks for a clock first, pick the clock of the stream: it
could not tell the clock from its name.

| The packet row says | Meaning |
|---|---|
| `truncated` | The packet ended before all sections of the format had come |
| `trailing` | The beat came after the last section of the format |

## Save the arrangement

A **layout** keeps the signals on show with their order, groups, dividers, colors,
number formats, packet formats, clocks and a time step you have chosen, and whether the colors of the
clock domains are on. It is the counterpart of a `wave.do` file in ModelSim.

- `Ctrl+S` saves it. The first time, the viewer suggests a file such as
  `sim.wave.yml` beside `sim.ghw`.
- `Ctrl+Shift+S` saves it to another file. Both have a button in the toolbar.
- **Load a layout** in the toolbar replaces the signals on show. `Ctrl+Z` takes that back.

The next time you open the waveform, its layout comes back by itself. Nothing is
saved until you ask for it. Zoom and cursors are not part of a layout.

The file is YAML that you can read, compare, and keep in version control:

```yaml
version: 1
rows:
  - group: u_video
    origin:
      module: bus_protocols.u_video
    rows:
      - signal: bus_protocols.u_video.clk
      - signal: bus_protocols.u_video.level[7:0]
        radix: unsigned
        color: magenta
  - divider: Output
```

`sim.vcd`, `sim.ghw`, and `sim.fst` share the layout `sim.wave.yml`. A layout also works for
another waveform: signals that the file does not have keep their row and say
**Not in this run**.

## Run the simulation again

When the simulator writes the file again, a bar above the waves says **The file has
changed**. The viewer never replaces the run you are looking at by itself.

Select **Reload**, or press `Ctrl+Shift+R`, to read the new run. Signals, groups,
colors, number formats, cursors, zoom, and undo steps stay as they are.

## Troubleshooting

| Problem | Check |
|---|---|
| The file opens as text or in another viewer | Right-click it, choose **Open With...**, then **IPCraft Waveform Viewer** |
| A key does nothing | Click in the waves first. For jumps to changes and edges, packet formats, and collapsing, the bottom line then says why, for example that `R` and `F` need a signal of one bit. Press `?` for all keys |
| All times are 1,000 times too small or too large | The `.ghw` file does not say how long its time steps are. [Set the time step](#set-the-time-step-of-a-ghw-file) |
| A signal is gray although it has a clock | Point at its name. If it names a clock without `perhaps`, choose that clock in the clock bar to give it a color. Otherwise choose the clock for the signal with [**Clock domain...**](#see-which-clock-a-signal-belongs-to) |
| The clock bar says **No clock found** | A clock needs at least 8 rising edges at regular times. Run the simulation longer, and check that the file contains the clock |
| The clock bar says **Not all possible clocks were compared** | The file has more clocks than the viewer can keep in memory, or no signal is named like a clock and the viewer looked at only a part of them. Some signals can then seem to belong to another clock |
| A row says **Reload to show** | The `.fst` file has changed, so the old run can load no more signals. Reload |
| A row says **Not in this run** | The file has no signal with this path. Remove the row, or load a file that has it |
| Reading the file again fails | The simulation may still be running. Reload when it has ended; the old run stays until then |
| Enumeration names are missing | GHDL does not write enumerations to VCD. Use GHW or FST |
| The last part of a run is missing | The simulation was stopped while it wrote the file. The viewer shows what is there |
| An `.fst` file does not open after a stopped simulation | The simulator writes the names of the signals last. End the simulation with `$finish` or a stop time, or write a VCD file |
| A port is missing in a `.ghw` file | GHDL writes some ports of partly constrained array types wrongly, and the viewer leaves those out. Give the type of the port all its bounds |
| A file is slow to open | Use FST: it is the smallest and opens fastest. VCD takes longest |
| `.wlf` files do not open | The ModelSim format is not supported. Write a VCD file in the simulator instead |

To decode single values against a register, use the
[Data Inspector](use-data-inspector.md).
