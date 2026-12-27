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

On macOS, `Cmd` takes the place of `Ctrl` in the key tables. Except where noted, the keys act while the focus is in the waves; click there first. Letters also work with Caps Lock on.

### Time

| Key | Action |
|-----|--------|
| `I` / `O` | Zoom in / out around the active cursor |
| `C` | Center the active cursor and zoom in |
| `A` | Show the full time range |
| `Left` / `Right` | Move through time by a tenth of the visible range |
| `Home` / `End` | Show the start / end of the file |
| `L` or `Tab` / `H` or `Shift+Tab` | Move the active cursor to the next / previous change of the active signal |
| `R` / `Shift+R` | Next / previous rising edge of a one-bit signal |
| `F` / `Shift+F` | Next / previous falling edge of a one-bit signal |
| `1` / `2` | Use cursor 1 / 2 |

### Rows

| Key | Action |
|-----|--------|
| `Up` or `K` / `Down` or `J` | Select the previous / next row; with `Shift`, extend the selection |
| `Ctrl+A` | Select all rows |
| `S` | Show a label of one or two letters on each row in view; type it to select that row |
| `Alt+Up` / `Alt+Down` | Move the selected rows |
| `G` / `Shift+G` | Group the selected rows / dissolve the selected groups |
| `D` | Insert a divider above the active row |
| `F2` | Rename the active group or divider |
| `Enter` | Collapse or expand the active group, stream data or field |
| `Left` or `H` / `Right` or `L` | With a group active, collapse / expand it |
| `P` | Choose the packet format of the active stream, or its clock when that is missing |
| `Delete` or `Backspace` | Remove the selected rows |
| `Shift+F10` or the menu key | Open the context menu |
| `Escape` | Cancel a drag or the row labels; otherwise move the focus to the toolbar |

### Signal panel

| Key | Action |
|-----|--------|
| `/` or `Ctrl+F` | Go to the search box; `Ctrl+F` works everywhere in the viewer |
| `B` | Hide or show the panel, from the waves or the signal tree |
| Arrow keys or `H` `J` `K` `L` | Move through the tree, collapse and expand modules |
| `Enter` | Add the selected signals; a module adds its own signals |
| `Shift+Enter` | Add the selected modules with everything below them |

### Everywhere in the viewer

| Key | Action |
|-----|--------|
| `Ctrl+Z` | Undo the last change of the rows |
| `Ctrl+Y` or `Ctrl+Shift+Z` | Redo |
| `Ctrl+S` / `Ctrl+Shift+S` | Save the layout / save it to another file |
| `Ctrl+Shift+R` | Read the file again |

### Mouse

| Interaction | Action |
|-------------|--------|
| Click or drag in the waves | Place the active cursor |
| `Shift` + click in the waves | Place the other cursor |
| Wheel | Scroll the rows; over the ruler or the slider, move through time |
| `Ctrl` + wheel | Zoom around the pointer |
| `Shift` + wheel, or middle-button drag | Move through time |
| Drag names or values | Move the rows |
| Drag from the signal panel | Add signals where the line shows |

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
