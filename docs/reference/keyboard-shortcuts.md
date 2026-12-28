# Keyboard Shortcuts

Shortcuts apply to the editor section that currently has focus. Text fields keep
normal typing shortcuts unless a table cell is explicitly in navigation mode.

## Switching Editors

| Key | Action |
|-----|--------|
| `Ctrl+Shift+V` / `Cmd+Shift+V` | On a Vivado block design `.tcl` script or `.bd` file, a Platform Designer `.qsys` file, or a Platform Designer system script, open the read-only system diagram; in the diagram, return to the text editor |

## System Diagram

| Key | Action |
|-----|--------|
| `Left` / `Right` | With a panel separator focused, resize the outline or details panel by 16 px |
| `Up` / `Down` | With the bottom panel separator focused, resize it by 16 px |
| `Space` | With the canvas focused and a hierarchy block selected, expand it in place or collapse it again |
| `+` / `-` | With the canvas focused in an isolated view, show the blocks one connection further (`+` or `=`) or remove the outermost ring (`-`); ignored while typing and with Ctrl, Cmd or Alt held |

Panels start hidden; open them with the toolbar toggles. Double-click a separator to collapse its panel again.

Double-click a block or port to zoom to it, or empty canvas to fit the level. Double-clicking a hierarchy block opens it. Its **+** button, or right-click and **Expand In-Place**, draws its inside in place instead; **-** or **Collapse** folds it again, and **Open Subsystem** in the same menu opens it.

## Waveform Viewer

On macOS, `Cmd` takes the place of `Ctrl`, except with the wheel. Except where noted, the keys act while the focus is in the waves; click there first. Letters also work with Caps Lock on. The viewer shows the same list when you press `?`.

### Mouse

| Interaction | Action |
|-------------|--------|
| Click or Drag | Place the active cursor |
| `Shift` + Click | Place the other cursor |
| Right-click | Place a cursor or zoom at the pointer |
| `Ctrl` + Wheel | Zoom around the pointer |
| `Shift` + Wheel or Middle drag | Move through time |
| Wheel | Move through time, on the ruler or slider |
| Wheel | Scroll the rows |
| Click | Go to the start of a group by its pinned header |
| Drag | Move rows by their name or value |
| Double-click | Rename a group or divider |
| Right-click | Open the menu of a row or signal |
| Right-click | Color a signal |
| Double-click or Drag | Add a signal or module of the panel |
| `Shift` + Click | Select the rows or signals up to this one |
| `Ctrl` + Click | Add a row or signal to the selection |

### Time

| Key | Action |
|-----|--------|
| `I` or `+` | Zoom in |
| `O` or `-` | Zoom out |
| `C` | Zoom in at the cursor |
| `A` | Show the full time range |
| `Left` | Move left |
| `Right` | Move right |
| `Home` | Go to the start |
| `End` | Go to the end |
| `L` or `Tab` | Next change |
| `H` or `Shift+Tab` | Previous change |
| `R` | Next rising edge |
| `Shift+R` | Previous rising edge |
| `F` | Next falling edge |
| `Shift+F` | Previous falling edge |
| `1` | Use cursor 1 |
| `2` | Use cursor 2 |

The changes and edges are those of the active signal; only signals of one bit have edges. When a key has no change or edge to go to, the bottom line says why.

### Rows

| Key | Action |
|-----|--------|
| `Up` or `K` | Select the previous row |
| `Down` or `J` | Select the next row |
| `Shift+Up` or `Shift+Down` | Extend the selection |
| `Ctrl+A` | Select all rows |
| `S` | Select a row by typing its label |
| `Alt+Up` | Move the selected rows up |
| `Alt+Down` | Move the selected rows down |
| `G` | Group the selected rows |
| `Shift+G` | Dissolve the selected groups |
| `D` | Insert a divider |
| `F2` | Rename the group or divider |
| `Enter` or `Space` | Collapse or expand the selected groups, stream data and fields |
| `Left` or `H` | Collapse the group |
| `Right` or `L` | Expand the group |
| `P` | Choose the packet format of the stream |
| `Shift+C` | Show or hide the colors of the clock domains |
| `Delete` or `Backspace` | Remove the selected rows |
| `Shift+F10` or `Menu` | Open the menu of the row |
| `Escape` | Cancel, or go to the toolbar |

`Escape` first cancels a drag or the row labels.

### Signal panel

| Key | Action |
|-----|--------|
| `/` or `Ctrl+F` | Find a signal |
| `B` | Hide or show the panel |
| `Up` or `K` | Select the previous entry |
| `Down` or `J` | Select the next entry |
| `Left` or `H` | Collapse the module |
| `Right` or `L` | Expand the module |
| `Enter` or `Space` | Add the selected signals or modules |
| `Shift+Enter` or `Shift+Space` | Add with everything below |

`Ctrl+F` works everywhere in the viewer. `B` also works in the signal tree; the keys below it are for the tree. Of these, `Up`, `Down`, `Enter`, and `Shift+Enter` also work in the search box, where `Space` types a space.

### Everywhere

| Key | Action |
|-----|--------|
| `?` | Show or hide the list of keys |
| `Ctrl+Z` | Undo |
| `Ctrl+Y` or `Ctrl+Shift+Z` | Redo |
| `Ctrl+S` | Save the layout |
| `Ctrl+Shift+S` | Save the layout to another file |
| `Ctrl+Shift+R` | Read the file again |

## IP Core Canvas

These shortcuts are active when the canvas view is visible and no text field is focused.

| Key | Action |
|-----|--------|
| `Delete` | Delete the selected element (port, clock, reset, generic, or bus interface) |
| `Ctrl+D` / `Cmd+D` | Duplicate selected element; bus interfaces increment their array count instead of adding a copy |
| `Ctrl+Z` / `Cmd+Z` | Undo last canvas change (native VS Code document undo) |
| `Ctrl+Y` / `Cmd+Y` | Redo |
| `Ctrl+0` / `Cmd+0` | Reset zoom to 100 % |
| `Ctrl+F` / `Cmd+F` | Open port search (works even while another input is focused) |
| `Escape` | Close port search if open, otherwise deselect current element |

### Canvas Navigation

| Interaction | Action |
|-------------|--------|
| `Ctrl+Wheel` | Zoom in / out |
| Plain wheel | Pan (vertical scroll; trackpads also pan horizontally on shift/2-axis scroll) |
| Middle-mouse drag | Pan freely |
| Hold `Space` + left-button drag on background | Pan freely |
| Left-button drag on background (no `Space`) | Marquee-select multiple ports/interrupts |

---

## Register Fields Table

When the fields table is focused:

| Key | Action |
|-----|--------|
| Arrow keys | Navigate cells (row/column) |
| `h` `j` `k` `l` | Vim-style cell navigation |
| `F2` or `e` | Enter edit mode on current cell |
| `Enter` | Save edit |
| `Escape` | Exit edit mode / return focus to table |
| `o` | Insert field after selected row |
| `O` (Shift+O) | Insert field before selected row |
| `d` or `Delete` | Delete selected field |
| `Alt+Up` | Move selected field up |
| `Alt+Down` | Move selected field down |
| `Tab` | Next cell |
| `Shift+Tab` | Previous cell |

## Bit Field Visualizer (Pro Layout)

When a field in the visualizer has keyboard focus (Tab to it, or click then use the keys below):

| Key | Action |
|-----|--------|
| `Shift+Left` / `Shift+Right` (horizontal layout) or `Shift+Up` / `Shift+Down` (vertical layout) | Resize focused field by 1 bit |
| `Alt+Left` / `Alt+Right` (horizontal layout) or `Alt+Up` / `Alt+Down` (vertical layout) | Reorder focused field (swap with neighbor) |

## Outline Sidebar

| Key | Action |
|-----|--------|
| Arrow keys or `j` / `k` | Navigate tree items |
| `Enter` / `Space` | Toggle expand/collapse |
| `→` or `l` | Focus the details panel |
| `F2` or `e` | Inline rename |

## Pointer Interactions

### Shift + Pointer

| Target | Action |
|--------|--------|
| Existing field | Resize (drag edge to expand/shrink) |
| Gap (empty bits) | Create new field (drag to select range) |

### Ctrl/Cmd + Pointer

| Target | Action |
|--------|--------|
| Existing field | Reorder (drag to new position, live preview) |

### Adding fields with the mouse

| Target | Action |
|--------|--------|
| Gap between table rows | Hover to show the (+) bar, then click it to insert a 1-bit field. The bar appears only where a free bit exists next to the gap; fields are never shifted to make room. |
| Field table row | Right-click, then choose Insert Above or Insert Below |
| Field in the visualizer | Right-click, then choose Insert Before (toward lower bits) or Insert After (toward higher bits) |
| Empty register | Click the round (+) button |

The new field's name is focused so you can type it right away. If the adjacent
bit is occupied or outside the register, an error is shown and nothing changes.

## Reset Value Cells

| Interaction | Action |
|-------------|--------|
| Click bit cell | Toggle between 0 and 1 |
| Drag across cells | Set multiple bits to same value |
| Type in hex bar | Set register value directly |
