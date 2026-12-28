# Architecture Overview

## System overview

`ipcraft-vscode` is a VS Code extension with five webview surfaces:

| Surface | Files | Kind |
|---|---|---|
| IP Core editor | `*.ip.yml` | Visual editor |
| Memory Map editor | `*.mm.yml` | Visual editor |
| Data Inspector | `*.ipci.yml`, or a panel opened from a register or port | Analysis tool |
| System diagram | Vivado block design `.tcl`, Platform Designer `.qsys` and system `.tcl` | Read-only viewer |
| Waveform viewer | `*.vcd`, `*.ghw`, `*.fst` | Read-only viewer |

The **extension host** is the Node.js process that can access VS Code and the
file system. A **webview** is an embedded browser that renders one of these
surfaces. They share domain types but communicate only through messages.

## High-Level Structure

![Flow diagram: extension.ts, Providers, Services, Commands, Generator, Toolchains, Importers, src/domain/, Memory Map App, IP Core App, MM Components, IP Core Components (mounted), MM Hooks, IP Core Hooks, Services, Algorithms...](../images/diagrams/architecture-overview-1.drawio.svg)

## Data Flow

The extension host owns the VS Code document. The webview owns the visible
editor state. Versioned messages keep them in step without losing external
edits or re-applying the webview's own changes.

![Sequence diagram between VS Code document, Extension host, React webview: Open or change document; Text and document version; Parse and add editor-only row IDs; Edited text, edit ID, starting version; Apply comment-preserving change...](../images/diagrams/concepts-yaml-data-flow-1.drawio.svg)

### Document open

1. VS Code calls `resolveCustomTextEditor` for a matching file.
2. The provider creates the webview HTML and waits for a `ready` message.
3. The provider sends `update` with the text and its `docVersion`. For IP core
   files it also sends the resolved imports.
4. The webview parses the YAML with `src/domain/parse.ts` into the normalized
   model and adds editor-only values such as `rowId`.

### User edit

1. A component requests a path edit such as `['fields', 0, 'name']`, or a
   structured operation such as `['__op', 'field-move']` so that no invalid
   intermediate state reaches the file.
2. `src/yamledit/` applies it to the parsed YAML document, keeping comments and
   number spellings such as hexadecimal values.
3. Serialization removes `rowId`, `__kind`, and other editor-only values.
4. The webview posts `update` with the full text, a monotonic `editId`, and the
   `baseDocVersion` it started from.
5. `WebviewRouter` passes it to `DocumentManager`, which applies writes in order.

### Stale edits and echoes

If the document changed after `baseDocVersion`, the host rejects the edit and
replies with `forceResync: true`. The webview drops:

- an echo that carries its own completed edit ID;
- an update older than the newest version it already shows.

`src/services/WebviewRouter.ts` and `src/webview/sync/revisionFilter.ts`
implement the two sides of this rule. Change and test them together.

### Host commands

The webview can post `command` (`save`, `validate`, `openFile`). The host runs
the VS Code action and may show a notification.

### Canvas edit (IP Core only)

1. User drags an item from the library palette and drops it on the `IpBlockCanvas`
2. `useCanvasDrop` resolves the payload into an IP Core update (e.g., push to `clocks`, `ports`, or `busInterfaces`)
3. `useCanvasUndo` snapshots the prior YAML before applying the update
4. `updateIpCore` writes the new value into the parsed model
5. `useIpCoreSync` serialises the model back to YAML and posts `type: 'update'` to the host (same path as a form edit)

Canvas keyboard shortcuts (Delete, Ctrl+D, Ctrl+Z/Y) follow the same update path through `updateIpCore`.

### HDL generation

1. The user picks the HDL language, vendor targets, and scaffold pack in the
   IP Core toolbar and runs Scaffold Project or a generate command.
2. The webview posts `generate`; `IpCoreGenerateHandler` runs
   `IpCoreScaffolder`, which renders every file in memory.
3. The files are shown in the staging review (`StagingPanel`,
   `WebviewStagingBridge`). Nothing is written until the user confirms.
4. The host posts `generateResult` with the written files or the error.

See [Generator architecture](generator-backbone.md).

## System viewer

A third, read-only surface shows Vivado `write_bd_tcl` scripts, Platform Designer
`.qsys` systems, and Platform Designer system scripts as a diagram. It is not
part of the YAML round trip: the files are read statically and never written.

| Part | Location |
|---|---|
| Readers that turn a file into a vendor-neutral `SystemGraph` | `src/parser/system/` |
| Detection and `readSystemDesign` entry point | `src/services/systemDiagram/` |
| Custom editor provider (`ipcraft.systemDiagram`, `priority: option`) | `src/providers/SystemDiagramProvider.ts` |
| Workspace enrichment from `.ip.yml` and HDL files | `src/services/systemDiagram/SystemDesignEnricher.ts` |
| Webview (React Flow and elkjs layout) | `src/webview/systemDiagram/` |

## Waveform viewer

The waveform viewer shows simulation results. Like the system viewer it is not part
of the YAML round trip: it never writes the waveform, and the only file it writes is
the layout (`*.wave.yml`) that the user saves. User guide:
[Viewing Waveforms](../how-to/view-waveforms.md).

```text
WaveformViewerProvider      custom editor, creates one WaveformPanel per editor
  WaveformPanel             answers the page, watches the file, reloads on request
    WaveformSession         owns one worker thread per run of the file
      waveformWorker        dist/waveformWorker.js
        WaveformReader      binds waveform.wasm and reads the file in chunks
          wasm/waveform     Rust crate with our readers for VCD, GHW, and FST
webview                     React for the lists, a canvas for the waves
```

| Part | Location |
|---|---|
| Message contract | `src/shared/messages/waveform.ts` |
| Custom editor provider (`ipcraft.waveformViewer`, `priority: default`) | `src/providers/WaveformViewerProvider.ts` |
| Panel, packet formats of streams, and layout files | `src/providers/waveform/` |
| Worker, reader, search for beats and clock domains, file watch, and text of a layout file | `src/services/waveform/` |
| Reader for the file formats | `wasm/waveform/`, built into `resources/waveform.wasm` |
| Format of a layout | `src/shared/waveLayout.ts` |
| Webview | `src/webview/waveform/`, see [Webview Architecture](webview.md#waveform-viewer-application) |

These decisions keep large files usable:

- **Reading blocks nothing.** Opening a VCD file of a gigabyte takes several seconds. It
  runs in a worker thread, and the file never becomes a `TextDocument` or one string.
- **Signals load on demand.** The page asks for a signal when its row first comes
  into view, and gets all its changes once, as typed arrays. Zooming, panning, and
  cursors need no message.
- **Requests belong to a run.** `opened` carries a `run` number and the page puts it
  into its requests. The host drops requests of another run, as signal ids differ from
  run to run.
- **The user decides when to reload.** `fileWatch.ts` polls size and modification
  time, which also works on network drives. The panel only reports the change. On a
  reload the old session goes on until the new one is open.
- **A layout is one unit.** Rows, file, packet formats, and clocks of a layout change
  together, also when undo goes back over a load (`ShownLayout.ts`, `LayoutUnit.ts`).
  The page owns the rows. The host owns the file, the choices for the streams, the time step,
  and whether the colors of the clock domains are on.
- **The time step can be a guess.** GHW and VCD files may not name theirs. The reader says so
  (`isTimescaleAssumed`), and the user can choose it. The choice changes labels only.

### Clock domains

A waveform file does not name the clock of a signal, so the worker concludes it from the times of
the changes. These modules in `src/services/waveform/` do it, without VS Code or files:

| Module | Responsibility |
|---|---|
| `clocks.ts` | Finds the clocks by name and regular edges |
| `clockDomains.ts` | Answers for a list of signals, and picks the clock among those near a signal and all others |
| `clockFits.ts` | How well the edges of a clock explain the changes of a signal, and how sure that is |
| `clockEdges.ts` | Searches and compares lists of edges |
| `loadInBlocks.ts` | Loads signals a few at a time, to limit the memory |

`loadClockDomains` names signals, and `clockDomains` answers with the clocks and one small result for
each signal, so no values are sent for it. The worker looks for the clocks at the first request and
keeps their edges. It answers requests in their order, so the page asks for waves first.

The limits, `CLOCK_LIMITS`, are those of memory and time. When one may have left out a clock, the
answer has `isIncomplete`. Rules and their reasons:
`docs/superpowers/specs/2026-12-28-waveform-clock-domains-design.md`.

### The readers

`wasm/waveform` has no dependencies. Every format has its own module, and all of them
use the same modules for what is not specific to a format:

| Module in `wasm/waveform/src/` | Responsibility |
|---|---|
| `lib.rs` | The exports `open` and `load`, detection of the format |
| `vcd/`, `ghw/`, `fst/` | One reader per format. `ghw/mod.rs` and `fst/mod.rs` describe their formats, which matters most for GHW: it has no specification |
| `host.rs` | The imports: reading the file, unpacking zlib and gzip data with Node.js, handing over results |
| `names.rs`, `hierarchy.rs`, `json.rs` | Names with ranges and indices; scopes, variables, and enumerations; vectors that a file declares bit by bit become one variable |
| `store.rs`, `parts.rs` | The changes of a VCD or GHW file in memory, about a byte for each change of a bit; signals that consist of parts |
| `changes.rs`, `bits.rs` | The changes of one signal as the contract wants them: one value per time, and only when it differs |

- **VCD and GHW are read once**, and all changes stay in memory. An FST is read block by
  block when signals are loaded, so its file must not change while it is open.
- **GHW numbers every bit.** A vector is a run of bits with the leftmost first, and a port
  connected to a part of a vector is a shorter run of the same bits.
- **GHW has no field for its time step.** Only the units of the type `time` reveal it, and that
  type is there only when a signal needs it.
- **Incomplete files open as far as they go**, and an unusable file fails with a sentence
  for the user. A panic is always an error of ours.

`resources/waveform.wasm` is checked in, so building the extension needs no Rust
toolchain. After a change in `wasm/waveform`, run `npm run build:waveform-wasm`, and
update `THIRD_PARTY_NOTICES.md` when the version of Rust has changed. The tests of
`WaveformReader` use the checked-in file; `cargo test` runs those of single modules.
Design: `docs/superpowers/specs/2026-12-28-waveform-readers-design.md`.

## Register-set versioning modules

IP core versioning (version scheme, `$version` register references, and register-set
history) is split by layer. User guide:
[Versioning Register Sets](../how-to/versioning-register-sets.md).

| Module | Layer | Responsibility |
|--------|-------|----------------|
| `src/shared/versioning/versionScheme.ts` | Pure | Scheme list, version validation and packing, `$version` token parsing and resolution |
| `src/shared/versioning/sha256.ts`, `registerSetHash.ts` | Pure | Synchronous SHA-256 for the extension and the webview and the `rs1-` hash of the driver-relevant layout |
| `src/shared/versioning/versionHistory.ts`, `versionHistoryTypes.ts` | Pure | Release state, append and overwrite transforms, version-register stability check |
| `src/shared/versioning/planRelease.ts` | Pure | Plans the `versionHistory` writes for the adopt and overwrite decisions |
| `src/shared/versioning/validateVersionRefs.ts` | Pure | Reference diagnostics shared by the editor and the generator |
| `src/shared/versioning/resolveVersionRefs.ts` | Pure | The single step that turns `$version` into numbers (`resolveVersionRefsInMap`) |
| `src/shared/versioning/versionContext.ts` | Pure | `VersionContext` type and `resolveVersionRefInContext`, imported by both bundles |
| `src/services/versioning/OwningIpCoreResolver.ts`, `watchVersionContext.ts` | Host | Find the `.ip.yml` that imports a `.mm.yml` and post its version to the Memory Map webview |
| `src/services/versioning/RegisterSetReleaseService.ts`, `releaseFiles.ts`, `documentEdits.ts` | Host | The generate-time prompt and writes (`ensureRegisterSetsReleased`), shared file helpers |
| `src/commands/StartRegisterSetVersioningCommand.ts` | Host | `IPCraft: Start Register-Set Versioning` |
| `src/services/versioning/versionGate.ts` | Host | Whether the `$version` generation gate would block generation; asked by the release flows and the CLI before they prompt or write |
| `src/cli/registerSetPolicy.ts` | CLI | `--register-set-policy` planning and writes without `vscode` |
| `src/generator/validation/versionDiagnostics.ts` | Generator | The generation gate for `$version` errors and the vendor version warning |
| `src/generator/versionContext.ts`, `xguiFileName.ts` | Generator | Core scheme and version for generation, version fields of the template context, safe XGUI file suffix |
| `src/domain/memoryMapRoot.ts` | Domain | Root style and YAML path of each map in a `.mm.yml` |

Webview modules for the Memory Map editor:

| Module | Responsibility |
|--------|----------------|
| `src/webview/components/register/ResetCell.tsx` | Reset column cell: numbers, `$version` tokens, resolved hint |
| `src/webview/components/register/RegisterValueBar.tsx` | Register value bar: composes token fields as constants, accepts `$version` on a fieldless register |
| `src/webview/components/bitfield/registerValueToken.ts` | Pure draft parsing and decision for the `$version` text in the value bar |
| `src/webview/hooks/useVersionContext.tsx` | Provider and hook for the owning core's `VersionContext` |
| `src/webview/hooks/useVersionRefIssues.ts`, `useVersionRefIssuesContext.tsx` | Compute and distribute the `$version` diagnostics per register |
| `src/webview/shared/components/VersionIssueList.tsx` | Compact error and warning list |
| `src/webview/shared/utils/versionRefDisplay.ts` | Hint and error text for tokens |
| `src/webview/ipcore/components/canvas/inspector/body/VersionFields.tsx` | Version scheme selector and Version field of the IP Core editor |

Invariants: `parse.ts` keeps `resetValue: number` (0 for a token) plus `versionRef`;
`serialize.ts` writes the token back into `resetValue`; generation resolves tokens
once, in `resolveIpCoreVersionRefs` (`src/generator/registerProcessor.ts`), before any
consumer reads the maps.

## HDL semantic highlighting

The bundled TextMate grammars color a port or generic where it is declared or connected by name.
They cannot color its uses inside the architecture, so a document semantic token provider adds
that for VHDL. Pure analysis lives in `src/shared/vhdlSemantic/` (no `vscode` import); the
provider only converts offsets to positions.

| Module | Layer | Responsibility |
|--------|-------|----------------|
| `src/shared/vhdlSemantic/lexVhdl.ts` | Pure | Single-pass lexer: identifiers and structural symbols; comments, strings, bit strings, character literals, numbers and extended identifiers are skipped |
| `src/shared/vhdlSemantic/interfaceReferences.ts` | Pure | `findVhdlInterfaceReferences`: reads the generic and port lists of each entity and returns every use of those names in the entity and its architectures |
| `src/providers/VhdlSemanticTokens.ts` | Host | `registerVhdlSemanticTokens`: the `hdlPort` and `hdlGeneric` token types, mapped by `contributes.semanticTokenScopes` to the grammar's port and generic scopes |

## Build and Packaging

| Output | Location |
|--------|----------|
| Extension bundle | `dist/extension.js` |
| Command-line bundle | `dist/cli.js` |
| Memory Map webview bundle | `dist/webview.js` |
| IP Core webview bundle | `dist/ipcore.js` |
| Data Inspector bundle | `dist/dataInspector.js` |
| System diagram bundle | `dist/systemDiagram.js` |
| Waveform viewer bundle, and the worker that reads the files | `dist/waveform.js`, `dist/waveformWorker.js` |
| Waveform reader | `dist/resources/waveform.wasm` |
| Shared elkjs layout engine (system diagram page and CLI) | `dist/elk.bundled.js` |
| IBM Plex fonts for rendered images | `dist/resources/fonts/` |
| Nunjucks templates and scaffold packs | `dist/templates/`, `dist/packs/` |
| Compiled tests | `out/**` |

Built with webpack. See [Development Setup](../getting-started/development.md) for commands.

## Webview Security

`HtmlGenerator` applies a Content Security Policy with `default-src 'none'`. Scripts, styles,
fonts, and other resources are restricted to the extension's own `webview.cspSource`. Webviews
cannot access the file system directly; all privileged operations cross the typed message bridge,
and host commands are checked against an allow-list.

## YAML Libraries

| Library | When to use |
|---|---|
| `js-yaml` (v4) | Read-only parsing or simple output where formatting does not matter |
| `yaml` (v2) through `src/yamledit/` | Any edit written back to an existing document; keeps comments and hexadecimal spelling |
