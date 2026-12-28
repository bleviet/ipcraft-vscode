# Waveform viewer prototype

Status: prototype, for trying speed and controls. Branch `feat/waveform-viewer-prototype`.
The readers around `wellen` have been replaced since, see
[Own readers for VCD, GHW and FST](2026-12-28-waveform-readers-design.md).

## Goal

Open `.vcd`, `.ghw` and `.fst` files in a read-only VS Code editor that handles
like ModelSim's Wave window and stays smooth on large files.

In scope: searchable signal tree; name, value and wave columns; radix per
signal; removing signals; keyboard and mouse zoom and pan; edge jumping; two
cursors with the time between them; progress and errors while opening.

Out of scope: WLF, saved layouts, reload after a rerun, register and bus
decoding, dividers, nested groups, reordering, undo, analog rendering, files outside
the local file system of the extension host. Later parts add some of these.

## Architecture

```text
WaveformViewerProvider   vscode.CustomReadonlyEditorProvider, one panel per file
  WaveformSession        owns one worker thread, promise API
    waveformWorker       worker_threads entry, separate bundle dist/waveformWorker.js
      WaveformReader     binds resources/waveform.wasm, reads the file synchronously
        wasm/waveform    Rust crate around wellen (BSD-3-Clause)
webview (src/webview/waveform)
```

- Parsing runs in a worker thread: opening a large VCD takes seconds and must
  not block the extension host. The file is read in chunks and never as a
  `TextDocument` or as one string.
- The contract is `src/shared/messages/waveform.ts`. The webview asks for the
  signals whose rows are in view; each signal's full change list is sent once as typed
  arrays. Zoom, pan and cursors need no message.
- The WASM file is checked in as `resources/waveform.wasm`, so building the
  extension needs no Rust toolchain. `npm run build:waveform-wasm` rebuilds it.
- The webview keeps the visible time range outside React state. Zoom and pan
  redraw the canvas, at most once per animation frame, without rendering React.

## Part A: extension side

Files: `wasm/waveform/{Cargo.toml,Cargo.lock,src/lib.rs}`,
`scripts/build-waveform-wasm.js`, `resources/waveform.wasm`,
`src/services/waveform/{WaveformReader,waveformWorker,WaveformSession}.ts`,
`src/providers/WaveformViewerProvider.ts`, `src/services/HtmlGenerator.ts`,
`src/extension.ts`, the view type constants file, `package.json`,
`scripts/check-vsix.js`, `THIRD_PARTY_NOTICES.md`, `.vscodeignore`,
`.gitignore` (`wasm/**/target`), fixtures and tests.

- Crate: latest `wellen` release from crates.io, pinned exactly, plus
  `serde_json` for the hierarchy. Plain C ABI, no wasm-bindgen. File reads go
  through a host import, so the file is not copied into WASM memory.
  `opt-level=3`, LTO, one codegen unit, `panic=abort`; a panic hook passes its
  message to the host.
- `WaveformReader` implements exactly the data shapes of the contract. States
  above two are sent as `logic`. A signal without changes yields empty arrays.
  Times above 2^53 are an error at open. Time steps without a timescale in the
  file count as 1 ns.
- Delta cycles are collapsed: of several changes at one time only the last value
  is sent, and a value equal to the one before it is dropped. Events keep one
  entry per time.
- WASM memory can grow and detach views: create views after each call. Copy
  values into tight buffers before posting and transfer them.
- FST value data is read on demand. When a load reads from a file that changed on
  disk since it was opened (size or modification time), it fails with "The file
  changed on disk. Reload it.", as it would mix two runs. VCD and GHW values are
  in memory after opening, so their loads go on. Any error ends the session.
- Released signals: a signal is unloaded from WASM memory after it is copied.
- `WaveformSession`: `open(onProgress)`, `loadSignals(ids)`, `dispose()`
  (terminates the worker). Worker crash or trap rejects pending and later
  calls. Progress at most every 100 ms.
- Provider: view type `ipcraft.waveformViewer`, patterns `*.vcd`, `*.ghw`,
  `*.fst`, priority `default`, `retainContextWhenHidden`. Opens on `ready`,
  disposes the session with the panel, posts nothing after that. A non-`file`
  URI gives an `error` message.
- Tests: reader against small VCD, GHW and FST fixtures with the real WASM file
  (two-state and multi-state vectors, scalars, real, VHDL enum, aliases, a
  truncated or non-waveform file); provider lifecycle with a mocked session.
  Keep each fixture below 20 KB.

## Part B: webview

Files: `src/webview/waveform/**`, `src/test/suite/webview/waveform/**`,
`src/test/browser/waveform.html`, `src/test/browser/waveform.spec.ts`,
`scripts/perf/waveform-viewer.spec.ts`.

Pure modules with unit tests: viewport math; change lookup and next/previous
edge; per-pixel drawing segments; value formatting; time and ruler formatting;
tree flattening and search. Canvas painting, hooks and components stay separate.
No module over about 400 lines.

Layout, left to right: signal tree with a search box (resizable), name column,
value column (value at the active cursor), waves with a time ruler on top and
the cursor readout below. The three wave columns share one vertical scroll. Rows
have one fixed height. The tree renders only visible rows; it must work with
100 000 variables.

| Input | Action |
|---|---|
| `i` / `o` | Zoom in / out by 2 around the active cursor, or the center if it is not visible |
| `c` | Center the active cursor and zoom in by 2, also when it is out of view; without a cursor like `i` |
| `a` | Show the full time range (`f` is a falling edge, see Part G) |
| `Tab` / `Shift+Tab`, `l` / `h` | Move the active cursor to the next / previous change of the selected signal, scrolling it into view |
| `ArrowLeft` / `ArrowRight` | Pan by a tenth of the visible range |
| `ArrowUp` / `ArrowDown`, `k` / `j` | Select the previous / next row; with `Shift` extend the selection |
| `h` / `l` on a group header, `h` `j` `k` `l` in the signal tree | Like the arrow keys |
| `Delete` / `Backspace` | Remove the selected row |
| `1` / `2` | Make cursor 1 / 2 active, placing it in the center when unset |
| `Ctrl+F` or `/` | Focus the search box |
| `Escape` | From the waves, move focus to the toolbar, so Tab is no trap; from the search box, clear it, then return to the waves |
| Click or drag in the waves | Place the active cursor; it snaps to a change of the row under the pointer within 6 px |
| `Shift` + click | Place the other cursor |
| `Ctrl` + wheel, pinch | Zoom around the pointer |
| Wheel | Scroll rows; horizontal delta or `Shift` + wheel pans |

Keys act while focus is in the wave area and never while typing in an input.
Toolbar buttons with tooltips naming the key cover zoom, fit, edge jumps, active
cursor and radix. In the tree: arrows move, left/right collapse and expand,
Enter or double-click adds a variable (a scope adds its direct variables).
Search is a case-insensitive match of space-separated terms, in order, against
the full dotted path; it shows matches as a flat list with their paths.

- Drawing: scalars as lines at high, low and mid level (`x` and `u` in the error
  color, `z` in the warning color, at mid level); vectors as hexagonal lanes with
  their value when it fits; a pixel column with several changes as one filled
  block; reals and strings as lanes with text; events as ticks. Colors come from
  `--vscode-*` variables and follow theme changes. Honor `devicePixelRatio`.
- Cost per frame is bounded by visible rows times pixels, not by the number of
  changes: use binary search on `times`.
- Dense blocks never hide unknown states: a block or narrow piece that covers an
  `x` or `z` is drawn in that state's color, at least one pixel wide, and only
  blocks of the same state merge. States are indexed once when a signal arrives;
  cost per frame does not depend on vector width.
- Radix: hex (default), binary, unsigned, signed, ASCII. Any non-0/1 bit in a
  hex digit shows as that state if all four agree, else `x`; decimal and ASCII
  fall back to binary. Values wider than 53 bits must be exact. A variable with
  an enum shows its literal in every radix except binary.
- Viewport: never outside 0..`endTime`, never narrower than 10 time steps (or
  `endTime` if shorter); `endTime` 0 must not divide by zero.
- Readout: both cursor times in a fitting unit, and `2 - 1` with its frequency
  when both are set and differ.
- Scopes without any variable below them are not listed.
- In a narrow editor the tree and columns start narrower, so the waves keep at
  least about half of the width.
- States: opening with progress, error, empty wave area with a hint on how to add
  signals, signal data still loading.
- Accessibility: tree and rows have roles, names and visible focus; the canvas is
  labeled and the value column carries the values as text.
- Browser tests drive the page through `window.postMessage` like the host does:
  open, search, add by keyboard, edge jump, zoom keys, two cursors, Escape out of
  the waves, pinned geometry between name rows and wave rows while scrolled.
- Perf script (not a CI gate): 50 signals with 30 000 changes each and one with
  1 000 000, viewport 1920 x 1080; prints median and p95 time of the animation
  frame callback for zoom, pan and cursor drag. Target: below 16 ms.

## Part C: selecting, adding many, grouping

Webview only; the message contract does not change.

### Loading on demand

A row asks for its data when it first comes into view (with a small margin), in
one request per animation frame, and never twice for one signal. So adding every
signal of a design with 100 000 variables is cheap. Work per frame, per scroll
step and per arriving `signals` message is bounded by the rows in view, not by
the number of rows. A row removed before its data arrives does not break.

### Selecting in the signal tree and in search results

| Input | Action |
|---|---|
| Click | Select one entry, also a scope without expanding it |
| Click on the arrow of a scope | Expand or collapse it; the selection stays, except for rows that get hidden |
| `Shift` + click, `Shift` + `ArrowUp` / `ArrowDown` | Select the range from the anchor in the visible list |
| `Ctrl`/`Cmd` + click | Add or remove one entry |
| `Ctrl`/`Cmd` + `A` | Select every entry of the visible list (outside the search box) |
| `Enter`, double-click, "Add selected" button | Add the selection in tree order; a double-click does not expand or collapse |
| `Shift` + `Enter` | Add the selection and everything below the selected scopes |

A selected scope adds its direct variables, without repeating variables that are
selected themselves. A scope without any, such as a generate block, adds those of
the scopes inside it, down each branch to the first scope that has variables. So
`g_channel(1)` adds the signals of its entity, but not of the modules in there. In search results only variables can be selected. The
selection survives scrolling and is cleared when the search text changes.
Variables that already have a row are skipped; if all have one, the first is
selected in the wave window.

### Adding all

- "Add all signals" button above the tree: every variable of the file in tree
  order; while a search is active it is "Add all results" and adds the matches.
- Context menu of any entry, for the whole selection: "Add selected" (`Enter`),
  and with a scope in the selection "Add selected and everything below"
  (`Shift+Enter`). A right click outside the selection selects that entry. The menu
  opens with a right click, `Shift+F10` and the menu key, and works by keyboard.
- The first added row becomes active and scrolls into view.

### Selecting and grouping in the wave window

Click, `Shift` + click, `Ctrl`/`Cmd` + click, `Shift` + arrows and `Ctrl`/`Cmd` +
`A` select rows in the name and value columns as in the tree. In the waves a
click still places a cursor and `Shift` + click the other one. One row of the
selection is active: edge jumps and snapping use it.

| Input | Action |
|---|---|
| `g`, "Group" button | Put the selected signals into a new group and edit its name; if they are one whole group already, only edit its name |
| `Shift` + `g`, "Ungroup" button | Dissolve the selected groups, keeping the signals in place |
| `F2`, double-click on a group name | Rename the group; `Enter` accepts, `Escape` cancels |
| `Enter` / click on the arrow, `ArrowLeft` / `ArrowRight` with a group active | Collapse or expand (arrows pan when a signal is active, as before) |
| `Delete` | Remove all selected rows; a group goes with its signals |

- A group is a header row with its name and number of signals; its signals are
  indented below. Groups can hold groups, see Part F. Grouping rows out of another
  group moves them. The new group stands where its first row stood; signals keep
  their order. A group left without signals disappears. An empty name keeps the
  previous one; the default is "Group 1", "Group 2" and so on, the first unused.
- `Ctrl` + click that deselects a row leaves the scroll position alone.
- Selecting a group header stands for its signals in Group, Delete and radix, so
  its visible signals are drawn as selected too.
- `Delete` never removes what the user cannot see coming, also with undo (Part I):
  a held key deletes once; when no selected row is in view, the first press only
  scrolls to the selection; after a delete the next signal becomes active, and a
  group header only when no signal row is left.
- Collapsing hides the rows; hidden rows ask for no data. If the active row gets
  hidden, the header becomes active.
- Newly added signals go to the end; Part E says which of them get a group.
- Radix applies to all selected signals; with different radixes the control says
  "Mixed".
- The header row shows no waves. Names and waves stay aligned with groups open
  and collapsed.
- The same actions are in a context menu on the rows, usable by keyboard.
- Row order, grouping and selection are pure functions with unit tests, with one
  range-selection implementation for tree, results and rows.

## Part D: moving through time

Webview only. All gestures go through `WaveView`, redraw at most once per
animation frame and render no React.

| Input | Action |
|---|---|
| Slider below the waves | Shows where the visible range lies in the whole file. Dragging the thumb pans; pressing beside it centers the range there and goes on as a drag |
| Middle button drag in the waves or on the ruler | Grabs the waves: the time under the pointer stays under it |
| Wheel over the ruler or the slider | Pans, without `Shift` |
| `Home` / `End` | Shows the start / the end of the file, at the same zoom |
| `Shift` + wheel, horizontal wheel, `ArrowLeft` / `ArrowRight` | Pan, as before |

- The slider is always there, exactly as wide as the waves, and stays in place
  while rows scroll. With the full range visible the thumb fills it and cannot
  be dragged. The thumb is at least 24 px wide; at that width the thumb still
  reaches both ends exactly when the range does. Colors are
  `--vscode-scrollbarSlider-*`; it is as thick as a VS Code scroll bar.
- The slider follows every change of the range: zoom, fit, edge jumps, pan,
  resize.
- A middle button drag places no cursor, selects no row, keeps the focus rules of
  a click, shows a grabbing pointer, goes on outside the waves until the button
  is released, and starts neither the browser's autoscroll nor a paste on Linux.
- A drag that hits an end stops there. Moving back starts to pan only when the
  grabbed time is under the pointer again.
- The mapping between range and thumb is a pure function with unit tests, for
  very small ranges, `endTime` 0 and times near 2^52.
- The slider has the role and values of a scroll bar for assistive technology.

A right click never opens VS Code's own menu with Cut, Copy and Paste, anywhere
in the viewer. The viewer's own menus on scopes, signals and rows stay. In text
fields the keyboard shortcuts for copy and paste keep working.

## Part E: groups by module, and dividers

Webview only; the message contract does not change.

### Signals of a module arrive as a group

Applies to every way of adding: a scope, a selection, search results, all signals.

- When one request names two or more variables of the same scope, the new ones of
  that scope go into one group. A scope with a single variable in the request
  adds a plain row, so a search for `clk` over ten modules gives ten rows, not
  ten groups. Variables that already have a row count for the "two or more" but
  stay where they are.
- The groups and plain rows go to the end in tree order. When the group made for
  the scope still exists, also renamed, the new signals go to its end instead,
  and it opens if it was collapsed.
- The name is the name of the scope. When another scope of the file with
  variables has the same name, parents go in front until the name is unique:
  `u_video.u_axi4_stream` and `u_audio.u_axi4_stream`. It depends on the file
  only, not on what is shown. Variables outside any scope never get a group.
- The name is not put into editing. The full path is the tooltip of the header.
- Rows in the group of their own scope do not repeat its path; their tooltip
  still has it.
- After adding, the first new signal is active. The header of its group and as
  many of the new rows as fit are in view, the header first; the active signal is
  in view in any case.
- `g` still makes groups by hand as in Part C, also out of these.
- Adding all 100 000 signals of a file stays as fast as in Part C.

### Dividers

A divider is a row that separates other rows, with an optional name. It can stand
between groups and signals and inside a group, for example between the channels
of an AXI interface.

| Input | Action |
|---|---|
| `d`, "Insert divider" button, context menu | Insert a divider above the active row (at the end without one), and edit its name |
| `F2`, double-click on the row, context menu "Rename" | Edit the name; `Enter` accepts, `Escape` cancels |
| `Delete` | Remove it like any selected row |

- Above a group header it stands outside the group; above a signal of a group,
  inside it.
- Without a name it is a plain line. An empty name is accepted, unlike for groups.
- Look: the name in the name column, and a thin line in the middle of the row
  through the value column and the waves, also in high-contrast themes. It has
  no value and asks for no data. Cursors and grid lines run through it.
- It is selected, moved over by the arrow keys and covered by a selected group
  header like a signal. With a divider active, edge jumps do nothing and the
  arrows pan.
- Group moves selected dividers along with the selected signals; dividers alone
  cannot be grouped. Ungroup leaves them in place. Radix ignores them. A group
  left without signals disappears with its dividers. The number in a group
  header counts signals only.
- The key `d` types a letter while a name is edited or in the search box.

## Part F: bus interfaces and their channels

Extends Part E and takes precedence over it. Webview only.

### Groups inside groups

- A group holds signals, dividers and groups, to any depth; each level is
  indented further. Its header counts the signals of all levels.
- Collapsing hides everything below; inner groups keep their own state.
- A selected header covers all visible rows below it, at every level.
- Group moves the selected rows into one new group, where the first of them
  stood and in the same parent. A selected header moves as a whole group, so
  grouping two groups gives a group that holds both. If the selection is exactly
  one whole group, only its name is edited, as before.
- Ungroup dissolves the outermost selected groups by one level: their rows,
  inner groups included, move up into the parent.
- A group without signals at any level below disappears.

### Recognizing interfaces

When signals of a module arrive as a group (Part E), its bus interfaces and
their channels become groups inside it.

- An interface is a set of variables of one scope whose names are a common prefix
  and a port name of the bus. Case does not matter, a trailing `_i`, `_o`, `_in`
  or `_out` is ignored, and the prefix may be empty. The port name must start a
  word: at the start, after a character that is not a letter, or with a capital
  after a small letter. So `outdata` and `outvalid` are no `tdata` and `tvalid`.
- What a prefix needs to count as an interface, checked in this order; a variable
  belongs to the first match only:

| Bus | Needs |
|---|---|
| AXI4, AXI4-Lite | `awaddr`, `awvalid`, `awready`, or `araddr`, `arvalid`, `arready` |
| AXI4-Stream | `tdata`, `tvalid` |
| Avalon-MM | `address`, and `read` with `readdata` or `write` with `writedata` |
| Avalon-ST | `data`, `valid`, and `ready` or `startofpacket` |

- Channels:

| Bus | Channel groups |
|---|---|
| AXI4, AXI4-Lite | "Write address" (`aw*`), "Write data" (`w*`), "Write response" (`b*`), "Read address" (`ar*`), "Read data" (`r*`) |
| Avalon-MM | "Address and control" (`address`, `byteenable`, `burstcount`, `beginbursttransfer`, `lock`, `debugaccess`, `waitrequest`, `response`), "Write" (`write`, `writedata`, `writeresponsevalid`), "Read" (`read`, `readdata`, `readdatavalid`) |
| AXI4-Stream, Avalon-ST | None: a stream is one channel |

- The port names are those of `ipcraft-spec/bus_definitions`, plus the optional
  AXI4 ports missing there: `qos`, `region` and `user` of the address channels,
  `wid`, `wuser`, `buser`, `ruser`. A unit test reads the definitions and fails
  when a port other than clock and reset has no place in the table.
- Clock and reset belong to the module, not to an interface.

### The groups that result

- With several interfaces in the module, each gets a group named by its prefix
  without `_` or `.` at its end (`s_axil`, `m_axis`), and the channels are inside it.
  With an empty prefix the name is that of the bus. A module with one interface
  has no such level: the channels are directly in the group of the module.
- Which interfaces a module has depends on the file only, not on the request.
- The "two or more" rule holds at each level: an interface or channel of which the
  request names a single variable gets no group; the variable goes one level up.
  So searching for `valid` gives one group per module with plain rows inside.
- In each group the plain rows come first, then the inner groups in the order of
  the file. Signals that arrive later go into the inner group made for them, if
  it still exists, or else into a new one at its place in this rule.
- Example: `u_axi4` holds `aclk`, `aresetn`, `done`, then "Write address", "Write
  data" and so on.
- Recognition runs in near-linear time over the variables, once per file or per
  scope on first use; 100 000 variables stay as fast as in Part C.

## Part G: edges, fuzzy search, row labels

Webview only; the message contract does not change.

### Rising and falling edges

| Input | Action |
|---|---|
| `r` / `Shift+R` | Move the active cursor to the next / previous rising edge of the active signal |
| `f` / `Shift+F` | The same for falling edges |

- For signals of one bit. With another row active the keys do nothing.
- Rising: the value becomes `1` or `H` and was something else before, `X` and `Z`
  included. Falling: the same with `0` or `L`. The first value of a signal is no
  edge. `1` to `H` and `0` to `L` are none either.
- Otherwise like `Tab`: same start without a cursor, and the cursor scrolls into
  view. Without a further edge nothing moves.
- With Caps Lock on, `r` and `f` still go forward; only `Shift` goes back.
- Fast on a clock with millions of changes; it does not scan from the start.
- "Show the full time range" moves from `f` to `a`; its button says so.

### Fuzzy search

- The search first works as before: the terms, in order, as parts of the full
  path. Only when nothing matches are the letters of the query (without spaces)
  looked for in order with gaps, so `axiawv` finds `m_axi_awvalid`. A search that
  has exact matches keeps exactly those, so "Add all results" stays precise.
- Fuzzy results are ordered best first, ties in the order of the file. Better
  are: letters in the name rather than in the scopes, letters at the start of a
  word (after `_`, `.`, a digit or a bracket, or a capital after a small letter),
  letters next to each other, and shorter names. The best is selected, so `/`,
  typing and `Enter` adds it, or goes to its row if it has one.
- A note above or below the results says that they are similar, not exact, also
  for assistive technology. "Add all results" adds in tree order as before.
- A bit range at the end of the query is ignored when nothing matches with it, so
  a pasted `awaddr[31:0]` is found.
- With 100 000 variables a keystroke takes no longer than about 50 ms in usual
  files.

### Row labels

- `s` shows a label on every row in view, group headers and dividers included.
  Typing a label makes its row active and selects it alone, without scrolling.
- Labels use the letters, those of the home row first, one letter each as long
  as they are enough. With more rows, some labels have two letters; no label is
  the start of another. After the first of two letters only the labels that
  still match remain.
- `Escape`, a key that fits no label, a click, scrolling and leaving the waves
  end it without a change; that key does nothing else. `Shift` or Caps Lock make
  no difference.
- While labels show, no other key of the waves acts. `Ctrl+F` still opens the
  search, as it does everywhere.
- The labels stand at the names, readable in dark, light and high-contrast
  themes, and do not move the names. Assistive technology hears that labels are
  shown and that a letter is expected.
- `s` types a letter in the search box and while a name is edited.

## Part H: packet formats on streams

Shows the data of an AXI4-Stream or Avalon-ST interface as the fields of a packet
format (`*.pkt.yml`, see `ipcraft-spec/docs/packet_format_spec.md`). Extension
side and webview; the message contract grows.

### What the user sees

- The data row (`tdata`, `data`) of a stream with a format gets an arrow. Below
  it, indented, are:
  1. a packet row named after the format: one box per beat with the name of its
     section, with the beat number when the section has several (`header`,
     `body 1`, `body 2`);
  2. one row per field, in the order of the format, also those of other signals
     such as `TUSER`. A field with sub-fields or an array expands further and
     starts collapsed. Fields of type `reserved` are left out.
- A field behaves like a signal: it takes its value at the start of a beat of its
  section and holds it until a beat brings another value. Equal values in a row are
  one box. It is empty only before its first beat.
- The packet row holds the section of a beat until the next beat of the packet, also
  while the stream waits. It is empty only between two packets.
- Values are shown as the format says: enum names, sign, `scale` with `unit`,
  booleans, bytes. Without any of that, decimal. Scaled values are rounded to the
  digits that the scale can produce (0.574, not 0.5740000000000001). The radix control changes a
  field row to its raw bits. Unknown bits show as in other rows.
- A box of the packet row starts when the beat is offered, so it lines up with the
  value of the data row. The last box of a packet ends at the clock edge that accepts
  the beat.
- A damaged frame is marked in the packet row: `truncated` when it ends early,
  `trailing` for beats after its last section. Its fields are not marked: red in a
  field row means unknown bits.
- Selecting, jumping between changes, dividers, labels, collapsing and removing
  work on these rows as on others. A jump goes from beat to beat of
  the packet row, and from change to change of a field.

### Beats

- A beat is accepted at a rising clock edge with valid high and, if the interface
  has it, ready high. Values are those just before the edge: a change at the time
  of the edge belongs to the next beat.
- The frame ends with `tlast` or `endofpacket`. Without such a signal it ends when
  the sections of the format are complete. Reset ends it without a mark.
- Clock and reset are variables of the same module, with or without the prefix.
  Clocks are named `clk`, `aclk` or `clock`; resets `reset`, `rst`, `areset` or
  `arst`, and active low with `n` or `_n` at the end. Outputs (`_o`, `_out`) do
  not count. When there is no clock or more than one, the user picks it.
- Beats are found in the worker, not in the webview. It sends, per beat, the time
  span, the section, the position in the frame and the words of the signals; the
  webview takes the fields out of the words for the rows and the time in view
  only. A stream with a million beats must not stall the view.

### Which format

1. The choice made earlier for this interface in this workspace, also "none".
2. Automatically, from an `.ip.yml` of the workspace: a streaming interface with
   `packetFormatRef` whose physical prefix is the prefix of the interface, and
   whose bus and data width agree. If several name different formats, the one
   whose IP name is part of the instance name, the longest name first; else none
   is taken.
3. Otherwise none. The formats that fit the bus and the width are offered.

- `p` with a row of the stream active, or "Packet format..." in its context menu
  and that of its group, opens a VS Code pick list: the formats of all `*.pkt.yml`
  of the workspace that fit, those named by an `.ip.yml` first, then "None" and
  "Browse...". After a choice there is also "Automatic", which goes back to the
  format that an `.ip.yml` names. The choice applies to this interface and is remembered for the
  workspace. "Apply to all streams like this" covers instances with the same
  prefix, bus and width.
- The tooltip of the packet row names the file, the format and why it was chosen.
- Editing the `.pkt.yml` updates the rows. An invalid file keeps the last good
  state and shows the error at the packet row.
- Resolving uses `src/shared/packetFormat`; no second resolver or decoder rules.
  The conformance vectors of the specification must decode the same here.

### Contract

The webview recognizes the streams (Part F) and shows the rows. The host finds,
picks, remembers and resolves formats. The worker finds the beats. New messages
in `src/shared/messages/waveform.ts`; names may follow the code, the content is
binding:

| Direction | Message | Content |
|---|---|---|
| to host | `streams` | Once after `opened`, only if there are any: per stream the dotted scope path, the prefix as written without its separator, the bus (`axi_stream`, `avalon_st`) and the data width. Later messages name a stream by its index here |
| to webview | `packetFormats` | For some or all streams: the resolved format with its file, name and reason (`chosen`, or the `.ip.yml` that names it), or none; an error text beside it when the file is invalid now |
| to host | `pickPacketFormat` | A stream and the streams like it; the host shows the pick list, stores the choice and answers with `packetFormats` |
| to host | `pickClock` | A stream and the candidate variables; answered with `clockPicked`, remembered like the format |
| to host | `loadPackets` | A stream, and the signals of its clock, reset with polarity, valid, ready, last and the other ports by logical name |
| to webview | `packets` | The stream, the format it was made with, and the beats |

Beats are typed arrays, one entry per beat: start and end time, index of the
section (a marker for beats after the last one), position in the section, flags
(last beat of the frame, frame truncated), and per port one word in the encoding
of `WaveSignalData` (`binary` or `logic`). They are transferred, not copied.

- A new or edited format makes the host answer the last `loadPackets` of the
  stream again without being asked. An answer for a format that is no longer the
  current one is dropped.
- The count of a section that depends on a field with unknown bits is 0.
- Choices are stored in the workspace state under the path of the waveform
  relative to its workspace folder, the scope path and the prefix, so they
  survive a new simulation run.
- The `.pkt.yml` and `.ip.yml` files are watched while a viewer with streams is
  open, and searched once, not per stream.

Left out for now: `*.pktmap.yml` (a format per producer on a shared stream),
memory-mapped interfaces, checking `constraints`, and reassembling words by
`tkeep` or `empty`.

## Part I: undo and redo

`Ctrl+Z` takes back the last change of the rows, `Ctrl+Y` or `Ctrl+Shift+Z` does
it again (`Cmd` on macOS). Two toolbar buttons do the same and are disabled when
there is nothing to undo or redo.

### What is a step

| A step each | Not a step |
|---|---|
| Adding signals, with the groups made for them | Selecting, scrolling, zooming, cursors |
| Removing rows | Collapsing and expanding |
| Changing the radix of the selection | Choosing a packet format or a clock |
| Grouping, with the name typed right after | An action that changes nothing: the same name or radix, adding signals that are all shown |
| Inserting a divider, with the name typed right after | |
| Ungrouping | |
| Renaming | |

- A new step drops what could be redone. What is not a step does not.
- The last 100 steps are kept, for as long as the editor is open.
- Canceling the name of a new group or divider keeps it; it is one step.
- Renaming later, also directly after naming a new group, is a step of its own.

### What comes back

- The rows as before the step: order, groups, names, dividers, radixes, and the
  selection from that moment, so removed rows come back selected. Redo gives the
  rows and the selection from right after the step. The view scrolls to the
  active row only when that is out of view. Zoom and cursors stay.
- Groups, signals and fields that the user has collapsed or expanded since stay
  so, except that groups around a row that comes back selected open.
- Packet formats stay as they are now: rows that come back get the format that
  their stream has at that moment, also when it was changed or removed in between.
  A step that did not touch the packet rows of a stream leaves them as they are.
  An undo of a change to rows of a format that is gone can thus show nothing.

### Controls

- The keys work everywhere in the viewer, also with the focus in the signal tree
  or on a button, and leave the focus where it is. In the search field and while a
  name is edited they undo and redo the typing there, and only there. They do
  nothing while a menu is open.
- A held key repeats.
- An undo button pressed while a name is edited accepts the name first, as all
  buttons do.
- Undo in the viewer must never change the text of the search field, nor another
  editor.

## Part J: reload after a new simulation

When the simulator has written the file again, the viewer says so. The user
reloads, and everything they have set up is kept. It never reloads by itself, so
a run under examination is not replaced.

### What the user sees

- Once the file has stopped changing for a second, a bar above the waves says
  "The file has changed" with a "Reload" button. It moves no focus, is announced
  to screen readers once, and stays until the reload.
- The toolbar button "Reload" and `Ctrl+Shift+R` (`Cmd+Shift+R`) read the file
  again at any time, with or without the bar.
- The old run stays on screen and usable until the new one is open; the bar shows
  the progress. A second reload meanwhile does nothing.
- When the new run cannot be read (a run in progress, an empty file, the file is
  gone), the old one stays, and the bar says why and offers "Reload" again.
- An FST file is read on demand. After it has changed, signals that were not
  loaded before cannot come from the old run: their rows say "reload to show".
  This is no error.
- When the first opening failed, the error page has the "Reload" button too, and
  says when the file has changed.

### What stays

| Kept | How |
|---|---|
| Rows, groups, dividers, names, radixes, collapsed state, selection, scroll position, undo history | By the full path of a signal; of several with one path, by their order |
| Zoom and position | As times. If the full range was on show, the full range of the new run |
| Cursors | As times, also behind the end of a shorter run |
| Packet formats, clocks, the arrangement of their rows | By scope and prefix of the stream |
| Tree: expanded modules, selection, search text | By the full path of the module |

- With another timescale the times are converted.
- A packet format that has an error at the time of the reload, or does not fit the
  new width, keeps its rows as they were and shows the error at the packet row.
- The row of a signal that the new run does not have stays, says "not in this
  run", and shows waves again after a run that has it. The tree does not list it.
- A signal with another width or type keeps its row and radix.

### Extension side

- Changes are found by polling size and modification time (`fs.watchFile`, 500
  ms): that also works on network drives and Windows drives under WSL, and when
  the simulator replaces the file. "Stopped changing" is the same result for one
  second.
- The new run opens in a second session; the old one ends when the new one is
  open. If that fails, the old one goes on.
- A file that changes while it is being opened counts as changed again, so the bar
  comes back after the reload.
- One class per panel in `src/providers/waveform/`; the provider only creates it.

### Contract

- `opened` carries `run`, a number that differs for each opening. `loadSignals`,
  `streams`, `loadPackets`, `pickPacketFormat` and `pickClock` carry the `run` they
  were made for, and the host drops those of another run: signal ids of one run
  mean something else in the next.
- `fileChanged` says that the file differs from the run on show, and whether that
  run can still load signals. `reloadFailed` has the reason; the old run goes on.
  `progress` also comes during a reload. `reload` asks for one.

### Webview

- The new hierarchy is renumbered once when it arrives: scopes and variables that
  the run before had keep their index, new ones follow, and those that are gone
  stay marked as missing. Rows, selection and undo history hold these indices, so
  nothing in them has to change. Signal ids are those of the new file.
- Streams keep their index in the same way.
- Signal data and beats of the old run are dropped with it; what is in view is
  asked for at once.
- With an unchanged hierarchy of 100 000 variables the renumbering stays below
  100 ms.

## Part K: signal layouts

A layout is what `wave.do` is in ModelSim: the signals on show with their groups,
names, dividers and radixes. It is a YAML file that people can read, edit, compare
and keep in version control.

### What the user sees

- `Ctrl+S` (`Cmd+S`) or the toolbar button "Save" saves the layout. The first time
  a dialog asks for the file and suggests `<waveform>.wave.yml` beside the
  waveform; afterwards it saves without a question. `Ctrl+Shift+S` always asks.
  The status bar says where it was saved.
- The toolbar button "Load layout" asks for a file. Its rows replace those on show,
  as one step that `Ctrl+Z` takes back. The keys work wherever the focus is.
- When a waveform is opened, its layout comes back by itself: the file of the
  layout last on show for this waveform in this workspace, else `<waveform>.wave.yml` beside
  it. This is no undo step. `sim.ghw` and `sim.fst` share `sim.wave.yml`.
- A layout can be loaded for another waveform. The row of a signal that the file
  does not have says "Not in this run", as after a reload, and is saved again.
- A file that cannot be read or is no layout: a message with the reason and the
  place. At the opening, the waveform then opens without a layout.
- A reload does not read the layout again; the rows on show stay.
- Nothing is saved without the user asking for it.

### What is saved

| Saved | Not saved |
|---|---|
| Signals by full path with range, in order | Values |
| Groups with name, collapsed state, and what they were made for, so signals added later still join them | Selection, scroll position, undo history |
| Dividers | Zoom and cursors, as they belong to one run |
| Radixes other than hexadecimal | Column widths, search text, state of the tree |
| Arranged packet rows: fields, their radixes, groups between them | Packet rows as the format gives them |
| Packet formats and clocks that the user has chosen | Those found by name or by an `.ip.yml` |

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
  - divider: Output
streams:
  - scope: bus_protocols.u_video.u_axi4_stream
    prefix: axis
    format: streams.pkt.yml#sample_block
```

### Rules

- `src/shared/waveLayout.ts` is the format. The page makes rows from the entries and
  entries from the rows; the host reads, checks and writes the file, and handles
  `streams`.
- A signal is looked up by path and range, then by path alone (another width). Of
  several with the same path each is used once.
- Formats and clocks of the streams: the layout file counts, and the workspace state
  holds only what the user has chosen since the layout was last saved or loaded, which
  goes before the file. Saving writes both into the file and clears the state; loading
  clears it for what the file names. So a change of the file by someone else counts at
  the next opening. Without a layout file the state keeps the choices as before.
- A layout is one unit: its rows, its file, and the formats and clocks chosen for its
  streams. Undo and redo over a load change all of them together, so `Ctrl+S` after the
  undo of a load writes the layout from before it, complete, to its own file, or asks if
  it had none. This is the exception to Part I, where an undo leaves formats alone. A
  save that was asked for before a load was on show belongs to the layout before it.
  "Save as" changes the file of the layout on show only.
- What the next opening brings back is the layout that was on show last, as far as it
  was saved, with the choices made since.
- A layout can come from someone else: text of the file, and file names, never become a
  link in a message, and no file keeps the waveform from opening.
- Arranged packet rows apply when the stream has a format of the name they were
  saved for. Until then, and while the signal is missing, they are kept as they were
  read and saved again unchanged. Fields that the format no longer has are left out.
- Saving over a file whose content is not what the viewer last read or wrote asks
  first, since it may have been edited by hand.
- The file is written as a whole; comments in it are not kept. Unknown keys are
  ignored when reading. `version` above 1 is refused with a message.
- With the big design (175 000 signals all shown) saving and loading each take less
  than about 3 s and do not freeze the page for more than 0.5 s.

## Part L: the signal panel: hiding it, and what is on show

### Hiding

- The first toolbar button "Hide the signal panel (B)" / "Show the signal panel (B)",
  and the key `B` in the waves and in the tree, hide and show the panel with its
  divider. (`Ctrl+B` stays with the side bar of VS Code.) The button shows its state.
- The waves get the room; the time range on show stays, as with any other resize.
- `Ctrl+F`, `/` and anything else that goes to the search box show the panel first.
- Search text, expanded modules, selection, scroll position and width of the panel are
  the same when it comes back.
- If the focus was in the panel, hiding moves it to the waves; showing with the button
  or `B` leaves the focus where it is.
- It is visible in a newly opened viewer, and keeps its state over a reload.

### What is on show

- The tree and the search results mark what is in the wave window, with a sign at the
  right edge of the entry. A color alone would not do.

| Entry | Sign | Name | Tooltip adds |
|---|---|---|---|
| Signal with a row | check mark | highlighted | "In the waves" |
| Module with all signals at every level below | check mark | highlighted | "All 40 signals in the waves" |
| Module with some of them | dot | as before | "12 of 40 signals in the waves" |

- What counts is the row of this very signal, not of another name for it. Signals in
  collapsed groups count, those that are "Not in this run" do not, nor do modules
  without any signal.
- The marks follow every change at once: adding, removing, undo, redo, loading a
  layout, reload.
- The sign stays visible in a narrow panel; the name or the path is shortened instead.
  Screen readers read the text of the tooltip with the name.
- The color is that of the theme for highlights in lists. On selected rows with the focus
  it is that of the text, as the highlights of some themes are hard to read there.
- With all 175 000 signals of the big design shown, an update takes less than about
  20 ms, and nothing is computed while the panel is hidden.

## Part M: moving rows by drag and drop

### What the user sees

- Rows of the name and value columns can be dragged with the primary button: signals,
  groups with all they have, dividers, and packet rows. A drag starts after 4 pixels;
  until then it is a click.
- Dragging a selected row takes the whole selection along, in display order and as one
  block. Another row is selected by the press and dragged alone. So pressing a selected
  row without a modifier key selects it alone only on release, when nothing was dragged.
- When the selection is one group, a row inside it is dragged alone too, as a group stays
  selected after it was added or moved. The header moves the group.
- While dragging, the dragged rows are dimmed, a label at the pointer names the row or
  says "3 rows", and a line over the whole width shows where they will land. The line
  starts at the indent of the new place, and the header of the group they go into is
  highlighted. Without a line, a release changes nothing.
- Near the upper and lower edge the rows scroll, faster toward the edge. The wheel
  scrolls too.
- `Escape` cancels, and so does losing the pointer or the focus of the window. The other
  keys for the rows and the waves do nothing during a drag. Saving the layout, which is
  that from before the drop, and reloading still work.
- After the drop the moved rows stay selected, and nothing scrolls. A drop is one undo step.
- `Alt+Up` and `Alt+Down` move the selected rows by one place, for use without a pointer.
  A held key is one undo step.

### Where rows land

| Pointer | Place |
|---|---|
| Upper half of a row | Before it, in its group |
| Lower half of a row without visible rows below it as members | After it |
| Lower half of the header of an open group | First in the group |
| Middle half of the header of a collapsed group | Last in the group, which stays collapsed. The quarters above and below it: before and after the group |
| Below the last row | At the end, outside all groups |

- After the last row of a group there is more than one place: in the group, or after it,
  and the same for the groups around it. The indent nearest to the pointer decides, so
  moving it to the left leaves the group. The highlighted header and the start of the line
  show it. The upper half of the row that follows means the same places.
- `Alt+Up` goes to the place before the visible row above the selection, or to the end of
  the group when that row is the last one of an open group; `Alt+Down` the other way
  round. So the rows walk through open groups and past collapsed ones.

### Rules

- Packet rows stay below the data of their stream: they move among each other, also into
  and out of groups there, but into another field only when they came from it. Signals,
  and groups with signals, do not go between packet rows. Dividers go everywhere. Packet
  rows selected together with rows outside stand for their data, as in "Group".
- Rows do not go into themselves. A place that changes nothing shows no line and makes no
  undo step.
- A group left without a signal disappears with its dividers, as with "Remove".
- Groups keep what they were made for, wherever they are: signals added later still join
  them. Order and groups are saved in the layout as before.
- When rows change during a drag, because of a packet format, a layout or a new run, the
  drag goes on with what is left of its rows, and ends when none is left.
- A drag does not end the editing of a name differently than a click does, and never
  starts on the arrow or in the input of a name.
- With all 175 000 signals of the big design shown, a move of the pointer costs less than
  8 ms and a drop less than about 0.1 s, also inside one group with that many rows.

## Part N: dragging signals from the signal panel into the waves

### What the user sees

- Entries of the tree and of the search results can be dragged into the wave window.
  Distance, label, line, highlighted header, scrolling at the edges, keys, `Escape` and
  cancelling are those of Part M. The label says the name of a single entry, else
  "12 signals".
- Dragging a selected entry takes the whole selection along. Another entry is selected
  first, alone, or with `Ctrl` in addition to the others. A module stands for the same
  signals as with a double-click. Its arrow starts no drag, nor does a touch.
- The whole wave window takes the drop: names, values, waves, the free room below them,
  and the empty window. Elsewhere there is no line, and a release changes nothing.
- After the drop the signals are selected, the focus is in the waves, and nothing
  scrolls. The selection, the search and the scroll position of the panel stay.

### Where signals land

- Where the line shows, as one block in the order of the tree. That goes before the rule
  that signals join the group made for them earlier: the user has pointed at a place.
- New groups for modules, interfaces and channels are made as with "Add selected", in
  this place. For what has such a group already no second one is made, as there must be
  only one that signals added later join: the signals land without a group then.
- Signals that are in the waves already move to the place, so that a drop always does
  what the line shows. They keep their radix and packet rows. A group made for a module,
  interface or channel moves as a whole, with its name and everything in it, when the
  place is not in it and the dragged signals have all those of its module that are in it.
  Signals of other modules that the user has put there go along and hold nothing back, and
  so do those that are not in this run, as they cannot be dragged.
- That is the same as adding the signals as before and then moving them to the place.
  Other groups stay as they are, also whether they are collapsed. Groups left without a
  signal disappear, as in Part M.
- The places are those of Part M for signals, so not between packet rows. The line also
  shows where a release would change nothing; that makes no undo step.

### Rules

- A drop is one undo step.
- A new run ends the drag, as its hierarchy can be another one. Other changes of the rows
  during the drag do not.
- With 175 000 signals dragged at once, the drag starts within about 50 ms, a move of the
  pointer costs less than 8 ms, and the drop takes no longer than "Add all signals" and
  a move together.
