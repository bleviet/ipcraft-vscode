# Webview Architecture

IPCraft has two React applications running in VS Code webviews. A webview is an
embedded browser: it can render the editor interface, but it cannot read project
files or start external tools directly.

| Editor     | Entry point                        | Root element   |
| ---------- | ---------------------------------- | -------------- |
| Memory Map | `src/webview/index.tsx`            | `#root`        |
| IP Core    | `src/webview/ipcore/IpCoreApp.tsx` | `#ipcore-root` |

A third, read-only bundle, `src/webview/systemDiagram/index.tsx`, renders system
designs (`#system-diagram-root`). It is described in
[System diagram application](#system-diagram-application). A fourth,
`src/webview/waveform/index.tsx`, renders waveforms (`#waveform-root`) and is described
in [Waveform viewer application](#waveform-viewer-application).

## Shared boundary

![Flow diagram: VS Code document, React app, Normalized domain model, Editor components, User gesture, Serialized YAML update](../images/diagrams/architecture-webview-1.drawio.svg)

Both applications use `src/domain/parse.ts` to convert document data into the
editor model and `src/domain/serialize.ts` to remove editor-only values before
writing YAML.

`rowId` identifies a React row across renders. It is never document data.

## Memory Map application

The Memory Map app has three main regions:

- `Outline` selects blocks, registers, arrays, and fields;
- `DetailsPanel` chooses the editor for the selected item;
- visualizers show bit and address layouts.

The table editors for blocks, registers, and fields share
`useTableEditorState`. It combines keyboard navigation, draft protection, and
the pointer insert bar.

![Flow diagram: Memory Map app, Outline, Details panel, Block editor, Register editor, Field table, Register array editor, Bit-field visualizer](../images/diagrams/architecture-webview-2.drawio.svg)

Layout calculations belong in pure functions under
`src/webview/algorithms/`. Components request an operation and render the
result; they should not contain separate address or bit-position formulas.

A register array's address footprint has one rule, in
`src/shared/registerSelector/`: a banked array (one with a `selector`) occupies
one `stride` window, a direct array one window per instance. `LayoutEngine`,
`RegisterRepacker`, `calculateBlockSize` and `SpatialInsertionService` size
arrays with `arrayFootprint`, and the Outline, the visible-selection list and
the post-insert selection place instances with `instanceOffset`. A gesture that
changes an array's footprint (`count`, `stride` or `selector`) is one pure
function, `applyArrayFootprintEdit` (`src/webview/utils/arrayFootprintEdit.ts`):
it stamps the value, repacks the array's container and returns the new document
text, which `index.tsx` sends as one update. The Outline's row context menu
(`OutlineContextMenu`, shared by right-click and the kebab button) carries the
selector entries of a top-level array; `useArraySelectorMenu` decides which rows
get them, opens the `ArraySelectorPicker` (candidates from
`selectorCandidates`) and reports the choice through `onArraySelectorChange`.
The picker is tied to the array's `rowId` and closes for good when that array
is no longer at its place; while it is open the Outline keyboard is blocked
(`keysBlocked` of `useOutlineKeyboard`) and opening a context menu closes it.
A banked array row only shows the read-only `ArraySelectorMarker`.

### Version references

The Memory Map editor resolves `$version` references through the owning IP core.
The host posts a `versionContext` notification (`watchVersionContext`), and
`VersionContextProvider` exposes it through `useVersionContext`. The pieces are
one line each:

- `ResetCell` (`components/register/`) enters and shows a reference in a field's Reset column;
- `RegisterValueBar` (`components/register/`) owns the register value bar, treating token fields as constants and accepting `$version` on a fieldless register;
- `useVersionContext` supplies the scheme and version, defaulting to `none` outside a provider;
- `useVersionRefIssues` and `useVersionRefIssuesContext` run `validateVersionRefs` once per map and hand each register its own issues by object identity;
- `VersionIssueList` renders those issues, and `versionRefDisplay` formats the hints and errors.

Their wiring in `src/webview/index.tsx` is one provider element each. The
IP Core editor's `VersionFields` shows the version scheme selector.

## IP Core application

The IP Core app uses a block-diagram canvas:

- `LibraryPalette` supplies items to add;
- `IpBlockCanvas` draws ports, parameters, clocks, resets, and interfaces;
- `CanvasInspector` edits the current selection;
- `StagingOverlay` reviews generated files before they are accepted.

`useIpCoreState` owns parsed data and validation. `useIpCoreBridge` is the single
typed message boundary: it sends serialized edits and applies the shared
revision filter to incoming document updates. Canvas hooks handle drop,
selection, undo, and keyboard actions.

Host conformance reports are sent as separate `conformanceResult`
notifications tied to the exact source text they validate. They never bypass
the document update filter, and the Issues session ignores a report whose
source revision no longer matches the current YAML.

Generation is asynchronous, so `generateResult` carries the source revision
captured when generation started. The Issues session discards a mismatched
result before changing the report, opening the Issues panel, or focusing a
canvas element. This correlation is separate from document-update revision
filtering: a generation result is an operation response, not a document update.

### Bus contract package boundary

`src/shared/busContracts/index.ts` is the public API used by generators,
parsers, services, and the webview. Its exported modules cover canonicalization,
normalization, resolution, validation, data-lane semantics, and vendor metadata
import. Lower-level expression, constraint, fixpoint, alias, and active-port
modules are implementation details; keeping them behind the barrel prevents
consumers from coupling to intermediate resolver state.

### IP Core dependency and ownership boundaries

Keep the IP Core import direction one-way:

```text
types and pure canvas utilities
  -> editor/message controllers and interaction hooks
  -> feature components
  -> IpBlockCanvas and IpCoreApp composition roots
```

`IpCoreApp` owns top-level composition and lifecycle. It must delegate document
edits, revision-aware messaging, selection commands, session state, and overlay
routing to typed boundaries rather than accumulating raw listeners, YAML path
calculations, or feature state machines.

`IpBlockCanvas` owns canvas composition and rendering coordination. Geometry,
selection transitions, drag and keyboard lifecycles, and model-changing commands
belong in focused pure utilities, hooks, or controllers. Renderer callbacks
request typed actions; they do not independently recreate mutations or
cross-process messages.

Hooks may depend on neutral types and pure utilities, but not on React
components. Move shared types or constants to a dependency-neutral module
instead of importing them from a component. Cross-process messages must pass
through the typed message boundary; do not add isolated `postMessage` calls or
parallel `message` listeners inside feature components.

### Canvas inspector ownership

`CanvasInspector.tsx` owns only the resizable shell, header, footer, and feature
router composition. Selection-specific panels, reusable inspector controls,
message builders, and domain transformations live under
`components/canvas/inspector/`. Panels receive explicit typed props rather than
reading shared mutable module state.

Keep one inspector feature per production module. Aim for no more than roughly
400 lines; 500 lines is the review trigger for extracting controls,
transformations, or a cohesive subfeature. A larger module should retain one
clear responsibility and document why splitting it would make ownership less
clear.

Apply the same size review to other production modules. Line count is evidence
to inspect ownership, not a reason to split cohesive logic into arbitrary
fragments. Generated files, declarative data, and templates are excluded.

## System diagram application

The `systemDiagram` bundle is read-only. It receives a `SystemGraph` from the
host (`graph`, `notRecognized`, or `error` messages) and sends only `ready`,
`revealSource`, `openDefinition`, the export and highlight messages, and
`startCompare`, `stopCompare` and `swapCompare`.

While a comparison is on, the `graph` message also carries `compare`
(`{ baseLabel, currentLabel, canSwap, diff }`, `DiagramCompare` in
`shared/messages/systemDiagram.ts`; `canSwap` is true when the base is a file).
The host owns the comparison; the webview only lists it. `swapCompare` asks the host
to open the base file as a diagram and compare it with this document; the webview
reaches it as `onSwapCompare` (`useSystemDiagramMessages` to `BottomPanel`). On the
host, `providers/systemDiagram/DiagramPanels.ts` finds the panel of a document and
holds a swap request until the new panel registers; `PanelCompare.ts` is the
comparison of one panel (base, base file, start, stop, swap).

- `CompareControl.tsx` is the toolbar control.
- `ChangesTable.tsx` is the **Changes** tab, with one sticky bar (`Base … →
  Current …` by `compareLabels.ts`, **Swap**, the summary and the chips). It renders an address row as `space → segment`
  itself; `ChangeRow` and the Markdown report keep the one shared layout. Its rows
  are `changeRows` of the diff, with structured cells (`CellPart`, plain or code). `changeTargets.ts` resolves an
  address segment row to its slave block in the current graph. `changeSummary.ts`
  and `panelFilter.ts` hold the texts.
- `hooks/useBottomTab.ts` decides when the tab opens and when it falls back.
- The marks on the diagram (issue #302) follow the clock decoration pattern.
  `changeMarks.ts` is the pure model of a diff and the current graph: per block its
  status, title, marked pins and count of changes inside, per external port its status,
  per level the number of removed blocks and ports, and `isNewWire`, which decides from
  the `gained` peers of the diff whether a drawn wire is new (the labels come from
  `peerLabel` of the diff engine, so there is one spelling). `changeDecor.ts` computes
  from the layout and that model, once per layout and comparison, the `NodeChange` of
  each node, the ids of the new wires and the legend entries. `useCanvasElements.ts`
  merges them into the node data (`change`) and the edge data (`changeNew`); the
  per-node objects come from one memo, so a selection keeps them and `useStableElements`
  keeps the elements. `NodeHeader` draws the badges (`ChangeBadges.tsx`), the pins
  carry `data-change` and a title, and `ElkEdge` the new-wire stroke. The colors are the
  `--sd-change-*` custom properties at the top of `systemDiagram.css`, which the Changes
  tab uses too. `hooks/useCompareView.ts` owns the **Marks** toggle (on again when the
  base changes) and **Changes only**, which calls `useIsolation`'s `isolate` with
  `markedNodeIds`; `InstanceChanges.tsx` is the **Changes** section of the Details
  (cells from `ChangeCell.tsx`, shared with the Changes tab). With Marks off the canvas
  gets no `changes` context and every one of these paths adds nothing.

| Layer | Owner |
|---|---|
| Composition root | `SystemDiagramApp.tsx`, `DiagramWorkbench.tsx`, `WorkbenchLayout.tsx` wire the toolbar, outline, canvas, details, and bottom panels |
| Pure layout and geometry | `layout/` (elkjs graph construction, `placementEdges.ts` for which nets place the blocks, `clockResetWires.ts`, `wireRoutes.ts` and `wireTree.ts` (the tree of one net) for the clock and reset wires, node sizing, net badges, bounds, viewport policy, hover placement, panel sizes; `expandedLayout.ts` for hierarchy blocks expanded in place) and `expansion.ts` (which levels, nodes, and selections an expansion shows) |
| Clock and reset analysis | `clocks/`, pure and computed once per graph by `analyzeClocks`: `clockTypes.ts` (the result types), `frequency.ts` (parse and format), `unionFind.ts` and `levelPaths.ts` (small shared helpers), `physicalNets.ts` (nets joined across hierarchy pins, and the driver of each), `clockRules.ts` (declarative clock output, frequency, forwarding, generator, and reset rules; which Vivado IP pins are outputs is the shared `src/domain/knownIpPins.ts`, which the Vivado reader also uses to give those pins the direction `out` with source `rule`), `clockDomains.ts`, `relatedClocks.ts` (clocks of one generator), `pinClocks.ts`, `resetSources.ts`, `crossings.ts`, and the helpers each surface reads: `crossingSummary.ts` (counts and toolbar text), `crossingEdges.ts`, `domainView.ts`, `treeSelection.ts`, `edgeView.ts`, `nodeView.ts` (wire styles, pin marks, node strips), `netTree.ts` and `treeChecks.ts` (the tree rows and checks of Details), `instanceClocks.ts`, `crossingRows.ts` (the texts of its crossing rows), `viewScope.ts` (which domains, resets and crossings the Clocks and Resets tabs list for the level and expanded blocks on screen). `clockDecor.ts` merges them into one description of what the canvas adds to a layout |
| Resource usage | `resources/`: `resourceView.ts` (pure: the strip above a block, shares, tooltip, toolbar chip, Details rows, number formatting), `resourceRows.ts` (pure: the rows, changes and sorting of the Resources tab), `useResourceChannel.ts` (the messages to the extension), `useResourceView.ts` (what WorkbenchLayout passes to the toolbar, canvas, Details and bottom panel), and the components `ResourcesTable.tsx`, `ResourceSourceBar.tsx`, `ResourceEmptyState.tsx`, `ResourceDetails.tsx`. The reports are read and mapped onto the graph in the extension (`src/services/resources/`, `src/providers/systemDiagram/PanelResources.ts`); the webview never parses a report |
| Hooks | `hooks/` (host messages, ELK layout, per-level viewport, navigation with the expanded blocks, pin hover, panel resize; `useSearchHistory.ts` for the search box history, whose pure rules are in `searchHistory.ts` beside `search.ts`; `searchMatcher.ts` compiles the query and its options into the one matcher that the canvas dimming, minimap, counter, stepping and the outline result list share, and that the bottom panel's filter box reuses with the row texts of `panelFilter.ts`) |
| Components | the node, edge, panel, and table components in `src/webview/systemDiagram/`; `FrameNode.tsx` draws a hierarchy block expanded in place; `ClocksTable.tsx` and `ResetsTable.tsx` are the Clocks and Resets tabs, both listing crossings through `CrossingsTable.tsx`, `ClockTreeDetails.tsx` the clock and reset tree in Details, `InstanceClockDetails.tsx` the clocks of a block or port, `AutoDetail.tsx` and `DiagramMinimap.tsx` children of the React Flow canvas (the first sets the far-zoom detail, thresholds in `layout/zoomDetail.ts`; the second is the optional minimap, colored by `minimap.ts`), and `DiagramToolbar.tsx` groups its icon buttons with the shared `ToolbarGroup` and `ToolbarSeparator` (`src/webview/shared/components/Toolbar.tsx`) |

`messageState.ts` keeps the last valid graph when a later message reports an
error or says the file is no longer recognized, so the workbench and the
user's view stay mounted. Layout and viewport decisions are pure functions that
are tested without React.

A view's ELK layout depends on its level, its expanded blocks, and its
isolation, and on no toggle. Its edges are the data and interface nets of the
level, plus the clock and reset edges into a block that has no data edge, so
that block stays next to its driver, and the first clock or reset edge of a
driver that would otherwise have none, which only orders a clock or reset input
port vertically next to one of its loads (`placementEdges.ts`). The boundary pins
of the shown level form two columns by ELK layer constraints
(`layout/boundaryColumns.ts`, used by `boundaryNode`): an input gets
`FIRST_SEPARATE` and `elk.alignment: LEFT`, every other port (output, inout,
unknown direction) gets `LAST_SEPARATE` and `RIGHT`, so the inputs share a left
edge left of every block and the other ports share a right edge right of every
block. ELK rejects a `LAST_SEPARATE` node with an outgoing edge to another
`LAST_SEPARATE` node, so a right-column port that drives another right-column
port (a net with no source endpoint) gets `LAST` instead, which ELK accepts
before a `LAST_SEPARATE` target; it is placed in the last layer, which blocks can
share. In a chain of such ports, where `LAST` to `LAST` would throw, the port
that drives another driver stays unconstrained. The pins of clock and reset nets
reserve a badge label, the net-name label at the end of their wire. ELK routes no
clock or reset wire: after the layout `toFlowElements`
calls `clockResetWires` (`layout/clockResetWires.ts`), which finds the terminals
at the outer ends of the badges and routes one orthogonal tree per net and
level with `layout/wireRoutes.ts` (pure geometry: block columns, channels, gaps,
lanes), around the blocks. Lanes and crossings keep clear of the data wires;
taps cross them. An expanded block's frame reserves room between its pin
labels and its inner blocks (`frameWireChannels` in `layout/expandedLayout.ts`:
a lane per inner clock or reset net ending on that side, at least
`FRAME_WIRE_CHANNEL`), so the inner level has a channel for its trunks. They are ordinary flow
edges (with a junction dot where a branch leaves the tree), listed before the
data wires, so the viewer, the image export, and `ipcraft render` draw the same
wires. A wire that branches off the tree also carries `lead` (the tree path from
the driver to its first point), which the viewer draws with it: React Flow culls
every edge by its own two nodes, so a trunk piece owned by an off-screen wire
would otherwise vanish under the junction dots of wires that are on screen. The
clock and reset wires are never dimmed. See [Clock and reset wires](../concepts/clock-reset-wires.md). The Clocks and resets toggle
only turns on the domain decorations of the clock context (which the
unconnected-pin review pauses). Toggling therefore never runs ELK again, never
moves a block, and never changes the viewport. `isolationSubset` picks its
blocks the same way in every mode: the blocks within N data hops of the
selected ones (`hopDistances`, a BFS over data and interface edges; N is 1 on
every new isolation and is set from the toolbar stepper), with the edges of any
category between two kept blocks at least one of which is closer than N, or
all of them once N reaches the furthest hop (of which the layout draws the
data wires and keeps the clock and reset edges that `placementEdges` selects).
At N = 1 these are the selected blocks and the other end of each data wire.

Auto detail is not a layout input. `AutoDetail.tsx` (inside `<ReactFlow>`)
sets `data-far` on the canvas container from a boolean store selector, so it
re-renders only when the zoom crosses `FAR_ZOOM` (`layout/zoomDetail.ts`), and
keeps `--sd-name-scale` in step through an imperative store subscription;
`systemDiagram.css` hides pin text and scales block names under
`[data-far='true']`. The scale is written only while far and in steps of
`NAME_SCALE_STEP` (`farNameScale`), because changing an inherited custom
property restyles every descendant of the canvas. The minimap is not a layout
input either: `DiagramMinimap.tsx` only draws the nodes the canvas already
holds, so toggling it never moves a block or changes the viewport.

Stable elements: `hooks/useCanvasElements.ts` (the node and edge building of
`DiagramCanvas.tsx`) hands React Flow the previous node and edge object for
every element that draws the same thing (`reuseUnchanged` in
`stableElements.ts`, applied by `hooks/useStableElements.ts`), because React
Flow skips an element whose object it already holds. A search keystroke or a
selection therefore re-renders only the elements that changed. This holds only
while everything put into a node's or edge's `data` is referentially stable
for the elements it does not concern: callbacks are stable (`onSelectNet`
reads the latest handlers from a ref), and per-node values (`selectedNetIds`,
`review`, `domains`, `pinMarks`, `highlightedPins`) are computed in their own
memos and set only on the nodes they apply to.

Dimming is not data: a dimmed block gets the node `className` `sd-dimmed` (the
class of the React Flow wrapper, styled in `systemDiagram.css`), and
`reuseUnchanged` keeps the previous `data` object when only the element around
it changed. `InstanceNode`, `FrameNode` and `BoundaryNode` are `React.memo`, so
such a block does not render its pins again.

`<ReactFlow>` sets `onlyRenderVisibleElements`, so blocks and wires off screen
are not mounted. That only holds if every node carries `measured` (its layout
size) and `handles` (the source and target handle of each pin, from
`layout/nodeHandles.ts`), both set in `toFlowElements`. Without `measured`
React Flow forgets the handle bounds of a node whose object changed and mounts
the node again even off screen. With `measured` alone it would never read the
handles again, so a renamed pin would keep its old handle id and lose its
wire. Explicit `handles` make React Flow build the handle bounds from the
layout every time, so an unmounted or unresized node never needs DOM
measurement and its handle ids always come from the layout (React Flow may
still re-measure a mounted node, which is harmless because the ids match);
they must equal the `<Handle>`s the node components render
(`nodeHandles.test.tsx` compares them). `npm run perf:system-viewer` measures
these paths, including the mounted node count while zoomed in.

## Waveform viewer application

The `waveform` bundle shows signals over time. The host side and the message
contract are described in the [overview](overview.md#waveform-viewer).

| Layer | Owner |
|---|---|
| Composition root | `WaveformApp.tsx` shows the state of the file; `WaveWorkbench.tsx` wires the panel, toolbar, and wave area |
| Host messages | `hooks/useWaveformHost.ts` is the one connection; `logic/messageState.ts` is its pure reducer |
| Actions of keys, buttons, and menus | `hooks/useWaveActions.ts` for what acts on the waves, `hooks/useViewerKeys.ts` for keys that work everywhere |
| Time range and cursors | `WaveView.ts` |
| Rows | `logic/rowList.ts` (reducer), `logic/rowHistory.ts` (undo and redo) |
| Painting | `canvas/`, with `logic/segments.ts` for what one row of pixels can show |
| Pure logic | `logic/`: tree, search, bus interfaces, groups, packet rows, value formats, keys |

### Time range and cursors

`WaveView` holds the visible time range and the cursors outside React. A gesture
changes them any number of times, and each animation frame paints once without
rendering React. The cost of a frame depends on the rows in view and their
pixels, not on the number of changes: lookups are binary searches (`logic/changes.ts`),
and several changes in one pixel become one block.

`components/CursorMarks.tsx` moves the lines of the cursors and the time between them in the
ruler. It is a painter of `WaveView` too, so a drag moves the marks and the waves in the same
frame. `logic/cursorSpan.ts` has the geometry. Only the times in the bottom line and the value
column render with React, once per frame.

`logic/wavePoint.ts` turns a position of the pointer into a row and a time, with snapping to
changes. Clicks, drags, and the context menu of the waves all use it.

### Actions, hints, and the list of keys

Keys, toolbar buttons, and context menus make a `WaveAction` (`logic/waveKeys.ts`), and
`useWaveActions` does it. When it had no effect, `logic/waveHints.ts` says why, and the
bottom line shows that until the next key or click.

`logic/keyHelp.ts` is the list in the dialog **Keys and mouse**, and its search. A unit test compares
it with the tables in `docs/reference/keyboard-shortcuts.md`: change both together. The dialog
(`components/KeysDialog.tsx`, `keysDialog.css`) is a native modal `<dialog>`, which keeps keys and
clicks from the waves and gives the focus back.
The listeners of the window still run, so `useViewerKeys` leaves out undo and search while it is open.

### Rows

The rows are a tree of signals, groups, dividers, and packet rows (`logic/rowEntries.ts`),
which the table and the canvas show as a flat list. All changes go through the
reducer in `rowList.ts` and the pure functions it calls: `entryTree.ts`,
`addVars.ts`, `moveEntries.ts`, `collapseRows.ts`, `rowColors.ts`, and `packetRows.ts`. `rowHistory.ts` wraps the reducer
and decides what is an undo step. Selecting, collapsing, and choosing a packet format
are none.

The color that a user gives a wave is a name from `LAYOUT_COLORS` (`src/shared/waveLayout.ts`), which
the host checks when it reads a layout. The canvas and the rows look its value up in custom properties of
`waveform.css`, `--wave-color-<name>`, so no text of a file becomes a style.

`rowList.ts` is longer than the usual 400 lines. It holds one state and its one
reducer, whose cases only call the modules above and then settle the selection; splitting
it would spread the rules for the selection over several files.

`logic/nextRun.ts` renumbers the hierarchy of a new run once, so that known modules and
signals keep their index. Rows, selection, and undo history hold these indices
and stay valid after a reload.

`logic/rowGeometry.ts` also has the left positions in the name column. Every name leaves room
for an arrow, with or without one, so `nameIndent` gives the place of a name from its level
alone. The rows, the drop line, the choice of a level during a drag, and the jump labels use it. The
shaded band of a group is `--wave-group`, which the table and the canvas paint each for their part.

`logic/pinnedGroups.ts` says which headers of groups are pinned below the ruler at a scroll position.
The table (`components/PinnedRows.tsx`), the canvas, and the pointer in the waves use the one instance that
`WaveArea` makes for the rows, and all of them get `NO_PINNED_GROUPS` during a drag. The pinned
headers of the table are copies without ids, hidden from assistive technology: the rows themselves stay in
their place. The scrolling to a row in `WaveArea` passes `coverAbove` of that row to
`scrollToRow`, so that no pinned header hides it. When a message adds or removes rows, `hooks/useHeldScroll.ts`
keeps the first row below the pinned headers in its place, not one that they hide. The signal
tree scrolls with the same function, and has no pinned headers.

### Clock domains

The host finds the clocks and the domain of each signal ([overview](overview.md#clock-domains)). The
page asks for them while the colors are on, and makes colors and texts from the answers.

| Part | Owner |
|---|---|
| Requests, 2,000 signals at a time, those in view first | `hooks/useClockRequests.ts` |
| Answers of a run, gone with the next one | `logic/clockState.ts`, in `messageState.ts` |
| Names of the clocks, as short as tells them apart | `logic/clockNames.ts` |
| Which clocks have a color | `logic/clockColors.ts` |
| Clock, color, and text of a row | `logic/clockDomains.ts`, `logic/clockTexts.ts` |
| The clock that the user chooses for signals | `logic/clockChoice.ts` |
| Clock bar, and the menu to choose another clock | `components/ClockBar.tsx`, `components/ClockMenu.tsx` |

`hooks/useClockDomains.ts` puts these together. Its result goes into `createWaveRows`, which gives
the canvas and the rows their colors, so painting a frame computes nothing for it.

The host answers in the order of the requests, and finding the clocks takes it longer. So the
requests for clocks go out in the same frame as those for the waves in view, after them.

No two clocks have the same color, as repeated colors would mislead in a design with hundreds of
clocks. `assignColors` takes the colors before and the clocks of the rows, and gives the colors now,
so a clock keeps its color while rows come and go. The colors belong to the variable of the clock,
whose index survives a reload.

The clock that a user chooses is on the entry of the signal like its color: an undo step, and part
of the layout.

### Groups and packets

`logic/busPorts.ts` lists the port names of the bus interfaces by channel. A unit
test compares it with `ipcraft-spec/bus_definitions` and fails for a port without a
place. `busInterfaces.ts` finds the interfaces of a module, and `groupPlan.ts` plans
the groups of added signals from them.

For the stream interfaces, the page tells the host which signals they have
(`logic/streams.ts`). The host finds the packet format, and the worker the accepted beats.
The page takes the fields out of the beats only for the rows and the time in view.

### Dragging

`hooks/usePointerDrag.ts` is the mechanism for dragging rows and signals: when a press
becomes a drag, following the pointer, dropping, and cancelling. `hooks/useWaveDrag.ts`
uses it for the rows and for signals from the panel, with `hooks/useEdgeScroll.ts` for
scrolling near the edges.

The rows are a tree with rules of their own, for example that packet rows stay below
their data. So the place where rows land comes from `logic/dropPlace.ts` and
not from `computeReorderPreview`, which the other editors use for flat lists. The line
on screen, the drop, and `Alt+Up` and `Alt+Down` all use `dropPlace.ts`.

### Performance check

`npm run perf:system-viewer -- waveform-viewer` runs `scripts/perf/waveform-viewer.spec.ts`. It measures zoom, pan, and cursor drag with signals
of up to a million changes. It is a developer tool and not part of CI. A design with
175,000 signals comes from `examples/waveforms/simulate.sh big`.

## Updates and drafts

Text cells keep an unfinished draft separately from the last valid document
value. This allows users to type partial ranges or numbers without immediately
creating invalid YAML.

When a valid edit is committed:

1. the component requests an update;
2. the domain model is serialized;
3. the webview sends an edit ID and starting document version;
4. the extension host applies or rejects the update;
5. the webview accepts the resulting document version.

See [Data flow](overview.md#data-flow) for the message rules and
[bit field handling](bit-field-handling.md) for structural field edits.

## Shared components

Reusable form and table controls are under `src/webview/shared/components/`.
Shared validation, formatting, focus, and YAML-key helpers are under
`src/webview/shared/utils/`.

Use VS Code theme variables for colors and keep form behavior consistent across
both applications.

## Security

The extension host provides a content security policy that limits scripts,
styles, fonts, and resources to approved extension locations. Webviews send
typed messages for file access and commands. Do not add direct Node.js or file
system assumptions to webview code.

## Contributor checklist

When changing a webview feature:

- identify the owning layer and keep imports flowing toward the composition root;
- extract a focused seam when a change would add another responsibility to a
  root or renderer;
- keep dependencies explicit and avoid hidden module state or broad contexts;
- use one tested implementation for behavior shared by multiple surfaces;
- update both sides of a changed message;
- keep editor-only fields out of serialized YAML;
- use the shared table pattern in all parallel editors;
- put layout calculations in pure algorithm modules;
- preserve one gesture's update and undo boundary during refactors;
- test focus and keyboard behavior in a browser;
- verify narrow and wide editor widths;
- verify light, dark, and high-contrast themes.
