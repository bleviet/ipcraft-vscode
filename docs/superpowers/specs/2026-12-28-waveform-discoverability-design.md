# Waveform viewer: usable without knowing the keys

Status: implemented on `feat/waveform-viewer-prototype`.

## Goal

A new user finds the way from an open file to a measured time without the documentation, and a user with a mouse
reaches every function that a key has. Users who know the keys lose nothing.

| User | What is missing today | What helps |
|---|---|---|
| New to the viewer | An empty area names two keys. Nothing says how to place a cursor. A key that does not fit the signal does nothing | First steps with buttons, hints in the bottom line, `?` for all keys |
| Works with the mouse | Edges, zoom at the cursor, cursor 2, packet format, and saving to another file need a key | Toolbar buttons, a context menu in the waves |
| Knows ModelSim or GTKWave | Looks for the edge buttons and for `+` and `-` | Edge buttons beside those for changes, `+` and `-` |
| Works on protocols | Packet formats are only in a context menu | A toolbar button that says what it needs |
| Works with the keyboard | Must leave the editor to look up a key | `?` opens and closes the list |
| Uses a screen reader | A key without effect is silent | The hints are a status message |

Not part of this work: drag to zoom, removing a cursor, search for values, keys that the user can change.

## Toolbar

Order, with a separator between the groups:

1. Signal panel
2. Zoom in, zoom out, **zoom in at the cursor (C)**, full range
3. Previous change, next change, **previous rising edge (Shift+R), next rising edge (R), previous falling edge
   (Shift+F), next falling edge (F)**
4. Cursor 1, cursor 2
5. Undo, redo
6. Group, ungroup, divider
7. Radix list, **packet format (P)**
8. Save, **save to another file (Ctrl+Shift+S)**, load, reload
9. At the right end: **Keys and mouse (?)**

- The edge buttons show an edge with an arrow head on the side of the direction, as inline SVG in `currentColor`,
  16 x 16 like the codicons. Rising and falling, and previous and next, must differ at a glance without color. The other new icons are codicons: `target`, `symbol-structure`, `save-as`, `question`.
- A disabled button says in its tooltip and its accessible name what it needs:
  `Next rising edge (R): select a signal of one bit first`. Applies to changes ("select a signal with values first"), edges, packet format
  ("select a signal of a stream first"), group, and ungroup.
- Edge buttons are enabled for a row whose signal has edges (`hasEdges(data)` beside `findEdge`, which uses it
  too). The packet format button is enabled when `choicesFor` gives something for the active row.
- In a narrow editor the groups wrap to a second line; a group never breaks apart, and its separator does not
  stand alone at the start of a line. At 1100 px everything fits in one line, at 720 px in two. Every tool stays in view: a menu
  behind "..." would hide the tools from the users who need them.

## Hints for keys without effect

The bottom line shows a short text when an action could do nothing. It is a `role="status"` that is always there.

| Action | Condition | Text |
|---|---|---|
| Change, edge, packet format | No active row | `Select a signal first` |
| Change | The row has no wave | `Select a signal first` |
| Change, edge | The row will not get values, as when the signal is not in this run | What the row says, or `This row has no values` |
| Edge | The signal has none | `Edges need a signal of one bit` |
| Packet format | Not part of a stream | `Select a signal of a stream first` |
| Change | None in the direction | `No later change` / `No earlier change` |
| Edge | None in the direction | `No later rising edge`, and so on |

- Signals that are still being read give no hint.
- The hint goes away with the next action, when a cursor moves, and when another row becomes active.
- `WaveView.jump` and `jumpToEdge` return whether they found a time.
- `WaveWorkbench` is at its size limit: `runAction` moves to `hooks/useWaveActions.ts`, which also owns the hint. The texts are pure logic.

A cursor that is not placed says how to do it, in place of `not set`: `click in the waves` for the active one,
`Shift+click in the waves` for the other one.

## Time between the cursors

`2 - 1 -20 ns 50 MHz` reads as one long subtraction, its sign says only which cursor is on the left, and its parts have
different fonts and heights. The measurement moves to where the user looks, and the bottom line becomes clear.

**In the ruler**, a dimension line runs between the two cursors at the height of their badges, with an arrow head at each end and the
time in the middle (`20 ns`), as in a technical drawing.

- The line and the text use `--wave-text` or `--wave-muted`; the text has the background of the ruler behind it.
- A badge that has no room at the right end of the view stands on the left of its cursor. The line and its text respect that.
- Where the text does not fit between the badges, it stands beside the right cursor, or beside the left one when there is no room.
- With one cursor out of view, the line runs to that side of the view without an arrow head there, and the text is in the middle of the part in view.
  With both out of view, or at the same time, there is no line.
- It moves in the same frame as the cursor lines, also while zooming, panning, and dragging, without rendering React
  for each move, and never takes a press.

**In the bottom line**, from left to right: cursor 1 with its time, cursor 2 with its time, and the measurement as one unit:

    [1] 211.45 us   [2] 211.43 us   |<->| 20 ns   50 MHz

- The time between the cursors has no sign. An icon stands in place of `2 - 1`; the time is the most prominent
  text of the line, the frequency is muted beside it. Its accessible name is `Time between the cursors`.
- All parts share one baseline, one font size, and digits of equal width. The parts keep their place while a cursor is dragged, as far as
  the number of digits allows.
- Each cursor is a button that makes the cursor the active one and brings it into view at the same zoom; the active one is marked as
  in the toolbar. The measurement is a button that shows both cursors with some room beside them. Tooltips say so. Like
  the toolbar, the buttons leave the focus in the waves.
- In a narrow editor the frequency gives way first, then the time between the cursors, which is in the ruler too.

## Expanding and collapsing all rows

Two icon buttons at the right end of the **Name** header above the rows, `expand-all` and `collapse-all`. The context menu of
the rows has the same two entries, so they work by keyboard too.

- **Expand all** opens every group at every depth, and the fields of streams. **Collapse all** closes them, also the inner ones: opening a group
  afterwards shows its groups closed.
- It is one change: one step to undo, if collapsing a single group is one, and part of a saved layout in the same way.
- The selection follows the same rule as when a single group is collapsed: hidden rows are no longer selected, and only when the active
  row gets hidden, the outermost header that hides it is selected and active in its place. The active row stays in view.
- Both are disabled when they would change nothing. The buttons leave the focus in the waves, and the name `Name` gives way in a
  narrow column, not the buttons.
- The signal panel on the left stays as it is.

## Expanding and collapsing the selected rows

`Enter` and `Space` act on the whole selection, for example after a click and a `Shift`+click on the names, and so does the entry of the
context menu.

- They act on the outermost selected rows that can be collapsed: groups, and signals and fields with rows below them. Selected rows
  below one of those keep their own state, so that pressing the key twice gives the same picture again.
- If one of them is open, all are closed; otherwise all are opened. All of them get the same state.
- They stay selected. The active row stays active, or gives way to the header that hides it.
- It is one change, like collapsing a single group.
- It works with any row active, also a plain signal, a packet row, or a divider at the end of the selection. `Left`/`H` and `Right`/`L` with a group active
  close and open the selection in the same way.
- A selection with nothing to collapse gives the hint `No group in the selection`.
- A click on the arrow of a row goes on changing that row alone. `Shift`+click in the waves goes on placing the other cursor.

## Color of a signal

The context menu of the rows and the menu in the waves have a line **Color** with six swatches, like **Highlight** in the system viewer, and
below it **Clear color**.

- It applies to every selected row with a wave: signals, packet rows, and fields. A selected group gives the color to all waves below it.
  Dividers have none. The menu in the waves applies to the row under the pointer, or to the selection when that row is part of it.
- The colors are orange, green, cyan, blue, magenta, and gray, from the theme. Red and yellow of the system viewer are left out: they mark unknown and
  high-impedance values here. Those two states keep their color in a colored signal.
- The wave takes the color: line, fill, and dense blocks. Its text keeps the color of text. A bar of 3 px in the color at the left edge of the row connects the
  name to the wave, also when its columns are wide.
- A wave without a color looks as before.
- One choice is one step to undo. A new choice replaces the old one. The swatch that all rows have is marked as checked. **Clear color** is disabled when no
  row has one.
- By keyboard, `Up` and `Down` reach the line, `Left` and `Right` move between the swatches, `Enter` or `Space` picks. Each swatch has the name of its color for assistive
  technology and in its tooltip. The menu opens with no swatch taking a stray `Enter`: the first entry stays active.
- The color stays after a reload and is saved in a layout as `color: magenta` on signals, packet rows, and fields; without a color the key is
  absent. A color the viewer does not know is handled as an unknown `radix` is.
- Every color has a contrast of at least 3 to the background in the light, dark, and both high contrast themes, also on a selected row.

## Empty waves

`components/EmptyWaves.tsx` replaces the text in `WavePane`:

> **No signals shown**
> Double-click a signal or a module on the left, or drag it here.
> [Find a signal] [Load a layout] [Keys and mouse]

With the panel hidden, the second line is `The signal panel is hidden.` and the first button is `Show the signal
panel`. A press on a button must not place a cursor.

## Context menu in the waves

A right click in the waves, also on the ruler and on the empty area below the rows, opens a menu. Over a row it also makes that row the active one, as
a left click does. It does not move a cursor.

| Entry | Does |
|---|---|
| Place cursor 1 here / Place cursor 2 here | Places it at the pointer, with the same snapping as a click, and makes it the active one |
| Zoom in here / Zoom out here | Around the pointer |
| Zoom in at the cursor (C) | Like the key |
| Show the full time range (A) | Like the key |

The time and position are those of the press, not of the later click on the entry. The menu key and `Shift+F10` go on opening the menu of the rows. Without signals the menu does not
open.

## Keys and mouse

- `?` or the button opens a native modal `<dialog>`; `?`, `Escape`, the close button, or a press on the backdrop closes it. The focus returns to where it was.
- `?` works everywhere in the opened viewer except in text inputs, open menus and while the row labels wait for a letter.
- Sections: Mouse, Time, Rows, Signal panel, Everywhere in the viewer. Two columns if there is room, one in a narrow editor; the list
  scrolls inside the dialog. A line says that `Cmd` takes the place of `Ctrl` on macOS, except with the wheel.
- The top holds the title, a search box, and the close button, and stays in place while the list scrolls. The search box has the focus, and
  filters by action, key, and section while the user types; sections without a match go away, and `Nothing matches` stands for an empty
  list. `Escape` clears a search first and closes then. `?` closes also in the search box, since no entry contains it.

### Look

A quiet panel in the style of the command palette of VS Code, not a table:

- At most 860 px wide and 80 % of the height, centered, corners of 10 px, one soft shadow (`--vscode-widget-shadow`), the
  background of widgets (`--vscode-editorWidget-background`), and a dimmed backdrop. It fades in within 120 ms, not with
  `prefers-reduced-motion`. In high contrast themes `--vscode-contrastBorder` draws its edge.
- Sections flow in two columns with 32 px between them and never break apart. Each has a small muted heading with a codicon: Mouse, Time, Rows,
  Signal panel, Everywhere. No boxes around sections, no lines between rows, no zebra stripes; space and alignment separate them.
- One action per row, at least 28 px high: the action on the left, its keys at the right edge, a subtle hover background. Pairs such as next and
  previous are two rows, so that a user can read each one without decoding slashes.
- Every key is a cap of its own: `Shift` `R`, not `Shift+R`. Caps have the colors of `--vscode-keybindingLabel-*`, corners of 4 px, a
  thicker lower edge, equal height, and at least the width of their height. Arrow keys show arrows. A muted `or` stands between
  alternatives.
- Mouse actions use the same caps for keys held with them, and plain words for the gesture (`Click`, `Drag`, `Wheel`).
- Text 13 px, keys 11 px, headings 11 px. Contrast at least 4.5 in all themes, also in the hover background.
- The last line, small and muted, holds the note on macOS.

### Behavior behind it

- While the dialog is open, no key changes the waves behind it. Saving and reloading go on working.
- `logic/keyHelp.ts` is the list. A unit test compares it with the tables of the "Waveform Viewer" section in
  `docs/reference/keyboard-shortcuts.md`, so that neither changes alone. The documentation may join pairs in one row; the test compares keys and actions, not the rows.
- The dialog of the Memory Map editor (`KeyboardShortcutsButton`) is not reused: its floating button would cover the waves, and it
  does not keep the focus.

## Keys

`+` zooms in and `-` zooms out, like `I` and `O`.

`Space` does what `Enter` does, in the signal tree (also with `Shift`) and in the waves. In the search box it goes on typing a space,
which separates the parts of a path.

## Documentation

`docs/how-to/view-waveforms.md` (toolbar, the mouse column of "Move through time", measuring, one paragraph for users of ModelSim, troubleshooting row "A key
does nothing"), `docs/reference/keyboard-shortcuts.md`, `docs/architecture/webview.md`, `CHANGELOG.md`,
`docs/contributing/changelog.md`, new screenshots.

## Tests

- Unit: `Enter` on selections with several groups, nested groups, mixed states, and none; setting and clearing colors, also through a group, with undo, reload, and layout files (page and host); place of the dimension line and its text (pure logic), the range that shows both cursors, `hasEdges`, return values of the jumps, hint texts, `+`, `-` and `Space`, the selection after collapsing all, key list against the documentation.
- Browser: `Shift`+click on names, then `Space` twice; a color picked by mouse and by keyboard reaches the pixels of the wave, while unknown and high-impedance values keep theirs; expanding and collapsing all rows by button and menu, with undo and a selection inside a closed group, `Space` in the tree, the waves and the search box; the dimension line follows a dragged cursor and zoom, and each of its cases above; the buttons of the bottom line; each new button does the same as its key; tooltips of disabled buttons; each hint appears and goes away;
  empty waves with the panel shown and hidden; the waves menu places cursors at the press; the dialog opens and closes in every way named above, its search filters and clears, returns the focus, and
  lets no key through; toolbar at 1100 and 720 px; no accessibility violations with the dialog, the waves menu, and the
  empty waves open.
