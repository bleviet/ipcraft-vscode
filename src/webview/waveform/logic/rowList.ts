/** The rows of the wave area with their groups and selection, and what the user does to them. */

import type { LayoutColor } from '../../../shared/waveLayout';
import { addVars } from './addVars';
import { addVarsAt, type VarScopes } from './addVarsAt';
import { setSelectedClock } from './clockChoice';
import { collapseEntries, collapsibleEntries, nextCollapsed } from './collapseRows';
import { createRowMoves, createSignalPlaces } from './dropPlace';
import {
  dissolveGroups,
  groupableEntries,
  groupEntries,
  insertDivider,
  openGroupsOf,
  removeEntries,
  replaceEntry,
  setSelectedRadix,
  wholeGroup,
} from './entryTree';
import type { AddRequest } from './groupPlan';
import { movedSelection, moveEntries, type Place } from './moveEntries';
import { withPacketRows, type PacketSources } from './packetRows';
import { setSelectedColor } from './rowColors';
import {
  entryKey,
  headerKeys,
  headerRow,
  keysAround,
  keysBelow,
  selectedEntries,
  visibleEntryRows,
  withCoveredRows,
  type FieldRadix,
  type ListRow,
  type WaveEntry,
  type WaveGroup,
} from './rowEntries';
import {
  activateKey,
  clickKey,
  deselectKeys,
  EMPTY_SELECTION,
  moveActive,
  nearestKey,
  selectAll,
  selectOnly,
  type Selection,
  type SelectModifiers,
} from './selection';

export interface RowList {
  entries: readonly WaveEntry[];
  /** The rows on screen and their keys. They change only together with `entries`. */
  rows: readonly ListRow[];
  keys: readonly number[];
  /** With the header of an open group, all visible rows below it are selected. */
  selection: Selection;
  /** Key of the group or divider whose name is being edited. */
  renaming: number | null;
  /**
   * The rows to scroll into view, as many from the first on as fit; -1 for none. A new object for
   * each request.
   */
  reveal: { first: number; last: number };
  /** The packet formats of the streams, whose rows go below the rows of their data. */
  packets: PacketSources;
  /**
   * The keys of the rows before a change of the formats, which must not move what the user looks
   * at. A new object for each change.
   */
  changedRows: { before: readonly number[] } | null;
}

export type RowListAction =
  | { type: 'add'; request: AddRequest }
  /**
   * Adds signals at a place, also those that are shown elsewhere, and selects them. `vars` are
   * those of the run, by index.
   */
  | { type: 'addAt'; request: AddRequest; vars: VarScopes; place: Place }
  | { type: 'click'; key: number; modifiers: SelectModifiers }
  /** Makes a row the active one and keeps a selection that it is part of. */
  | { type: 'activate'; key: number }
  | { type: 'move'; direction: 1 | -1; isExtending: boolean }
  | { type: 'selectAll' }
  | { type: 'remove' }
  | { type: 'setRadix'; radix: FieldRadix }
  /** Of the selected waves and those in selected groups; without a color it takes theirs away. */
  | { type: 'setColor'; color?: LayoutColor }
  /** Of the selected signals and those in selected groups. Without a path their changes say it. */
  | { type: 'setClock'; clock?: string }
  | { type: 'group' }
  | { type: 'ungroup' }
  /** The host has sent other packet formats. `isExpecting` is that of `withPacketRows`. */
  | { type: 'setPackets'; packets: PacketSources; isExpecting?: boolean }
  /**
   * Of the selected rows, or with a key of that row alone. Without `isCollapsed` it changes to the
   * other state.
   */
  | { type: 'collapse'; key?: number; isCollapsed?: boolean }
  /** Of all rows that have others below them, at every level. */
  | { type: 'collapseAll'; isCollapsed: boolean }
  /** Puts a divider above the active row, or at the end without one, and edits its name. */
  | { type: 'insertDivider' }
  /** Edits the name of the active group or divider. */
  | { type: 'startRename' }
  | { type: 'rename'; name: string }
  | { type: 'cancelRename' }
  /** Moves the rows with the keys to a place, if they can go there. */
  | { type: 'drop'; keys: ReadonlySet<number>; place: Place }
  /** Moves the selected rows by one place. `isRepeat`: the key for it is still down. */
  | { type: 'moveRows'; direction: 1 | -1; isRepeat: boolean }
  /** Selects some rows, at least one, and makes the first of them active. */
  | { type: 'selectRows'; keys: readonly number[] }
  /** Makes a row active and selects it alone, without scrolling. */
  | { type: 'select'; key: number }
  /** Scrolls to the active row. */
  | { type: 'reveal' };

export const EMPTY_ROW_LIST: RowList = {
  entries: [],
  rows: [],
  keys: [],
  selection: EMPTY_SELECTION,
  renaming: null,
  reveal: { first: -1, last: -1 },
  packets: new Map(),
  changedRows: null,
};

/** The actions that leave the scroll position alone. */
const STAYING: ReadonlySet<RowListAction['type']> = new Set([
  'select',
  'selectAll',
  'setRadix',
  'setColor',
  'setClock',
  'rename',
  'cancelRename',
  'drop',
  'addAt',
]);

/** The rows and the selection after an action; `reduceRowList` adds the rest. */
type RowListContent = Omit<RowList, 'reveal' | 'packets' | 'changedRows'>;

export function createRowList(entries: readonly WaveEntry[], selection: Selection): RowListContent {
  const rows = visibleEntryRows(entries);
  return {
    entries,
    rows,
    keys: rows.map(({ entry }) => entryKey(entry)),
    selection: coverRows(rows, selection),
    renaming: null,
  };
}

function coverRows(rows: readonly ListRow[], selection: Selection): Selection {
  return hasSelectedGroup({ rows, selection })
    ? { ...selection, keys: withCoveredRows(rows, selection.keys) }
    : selection;
}

/** Index of the active row; -1 without one. */
export function activeRow({ keys, selection }: RowListContent): number {
  return selection.active === null ? -1 : keys.indexOf(selection.active);
}

/** What the active row shows. */
export function activeEntry(list: RowListContent): WaveEntry | null {
  return findEntry(list, list.selection.active);
}

export function hasSelectedGroup({ rows, selection }: Pick<RowList, 'rows' | 'selection'>) {
  return rows.some(({ entry }) => entry.kind === 'group' && selection.keys.has(entryKey(entry)));
}

/** Whether a row with a wave or a group is selected; dividers alone cannot be a group. */
export function canGroup({ entries, selection }: RowList): boolean {
  return selectedEntries(entries, selection.keys).some(({ kind }) => kind !== 'divider');
}

/** Whether the user can edit the name of an entry. */
export function isNamed(entry: WaveEntry | null): boolean {
  return entry?.kind === 'group' || entry?.kind === 'divider';
}

/** The entry of a visible row. */
function findEntry({ keys, rows }: RowListContent, key: number | null): WaveEntry | null {
  const index = key === null ? -1 : keys.indexOf(key);
  return index === -1 ? null : rows[index].entry;
}

/** A click. Deselecting a header or a row below it also ends the selection of the other. */
function click(list: RowList, key: number, modifiers: SelectModifiers): Selection {
  const { rows, keys, selection } = list;
  const isDeselecting =
    (modifiers.ctrlKey || modifiers.metaKey) && !modifiers.shiftKey && selection.keys.has(key);
  if (!isDeselecting) {
    return clickKey(selection, keys, key, modifiers);
  }
  const row = keys.indexOf(key);
  const dropped = [key, ...keysBelow(rows, row), ...headerKeys(rows, row)];
  return deselectKeys(selection, keys, dropped);
}

/** Adds signals and selects the first new one, or the first of all when none is new. */
function add(list: RowList, request: AddRequest): RowList {
  if (request.varIndices.length === 0) {
    return list;
  }
  const { entries, shown } = addVars(list.entries, request);
  const [first] = request.varIndices;
  if (entries !== list.entries) {
    const next = createRowList(withPacketRows(entries, list.packets), EMPTY_SELECTION);
    return { ...list, ...withAdded(next, shown) };
  }
  const next = list.keys.includes(first)
    ? { ...list, selection: selectOnly(first) }
    : createRowList(openGroupsOf(entries, first), selectOnly(first));
  return { ...list, ...next, reveal: rangeOfActive(next) };
}

/**
 * Selects the first new signal, and shows the new rows with the headers directly above them and
 * the packet rows below them.
 */
function withAdded(
  list: RowListContent,
  shown: ReadonlySet<number>
): RowListContent & Pick<RowList, 'reveal'> {
  const { rows, keys } = list;
  const isNew = ({ entry }: ListRow): boolean =>
    entry.kind === 'signal' && !shown.has(entry.varIndex);
  const active = rows.findIndex(isNew);
  let last = rows.length - 1;
  while (!isNew(rows[last])) {
    last--;
  }
  last += keysBelow(rows, last).length;
  let first = active;
  for (let header = headerRow(rows, active); header !== -1; header = headerRow(rows, header)) {
    if (first !== active && header !== first - 1) {
      break;
    }
    first = header;
  }
  return { ...list, selection: selectOnly(keys[active]), reveal: { first, last } };
}

/** Asks for the active row to be in view. */
export function rangeOfActive(list: RowListContent): RowList['reveal'] {
  const row = activeRow(list);
  return { first: row, last: row };
}

/**
 * Removes the selected rows and selects the nearest one with a wave, so that pressing Delete again does
 * not take a whole group; its header gets selected only when nothing else has a visible row.
 */
function remove(list: RowList): RowListContent {
  const { entries, keys, selection } = list;
  const removed = selectedEntries(entries, selection.keys);
  if (removed.length === 0 || selection.active === null) {
    return list;
  }
  const next = createRowList(removeEntries(entries, removed), EMPTY_SELECTION);
  const kinds = new Map(next.rows.map(({ entry }, row) => [next.keys[row], entry.kind]));
  for (const wanted of [['signal', 'packet', 'field'], ['divider'], ['group']]) {
    const fits = (key: number): boolean => wanted.includes(kinds.get(key) ?? '');
    const active = nearestKey(keys, selection.active, fits);
    if (active !== null) {
      return { ...next, selection: coverRows(next.rows, selectOnly(active)) };
    }
  }
  return next;
}

/** Groups the selected rows; when they are one whole group already, only its name is edited. */
function group(list: RowList): RowListContent {
  if (!canGroup(list)) {
    return list;
  }
  const selected = selectedEntries(list.entries, list.selection.keys);
  const members = groupableEntries(list.entries, selected);
  const whole = wholeGroup(list.entries, members);
  if (whole) {
    const header = entryKey(whole);
    return { ...list, selection: coverRows(list.rows, selectOnly(header)), renaming: header };
  }
  const next = groupEntries(list.entries, members);
  const key = entryKey(next.group);
  return { ...createRowList(next.entries, selectOnly(key)), renaming: key };
}

/** Dissolves the outermost selected groups; their members take over the selection. */
function ungroup(list: RowList): RowListContent {
  const { entries, selection } = list;
  const groups = selectedEntries(entries, selection.keys).filter(
    (entry): entry is WaveGroup => entry.kind === 'group'
  );
  if (groups.length === 0) {
    return list;
  }
  const keys = new Set(selection.keys);
  let { active } = selection;
  for (const dissolved of groups) {
    const header = entryKey(dissolved);
    keys.delete(header);
    dissolved.members.forEach((member) => keys.add(entryKey(member)));
    active = active === header ? entryKey(dissolved.members[0]) : active;
  }
  return createRowList(dissolveGroups(entries, groups), { keys, active, anchor: active });
}

function insertDividerAbove(list: RowList): RowListContent {
  const { entries, divider } = insertDivider(list.entries, list.selection.active);
  const key = entryKey(divider);
  return { ...createRowList(entries, selectOnly(key)), renaming: key };
}

/** Without `isCollapsed` all of them get the same state, which some do not have yet. */
function collapse(
  list: RowList,
  targets: readonly WaveEntry[],
  isCollapsed = nextCollapsed(targets)
): RowListContent {
  const { entries, selection } = collapseEntries(list, isCollapsed, targets);
  return entries === list.entries ? list : createRowList(entries, selection);
}

/** Ends the editing of a name. An empty one is accepted for a divider only. */
function rename(list: RowList, name: string): RowListContent {
  const { renaming, entries, selection } = list;
  const target = findEntry(list, renaming);
  const trimmed = name.trim();
  if (target?.kind !== 'group' && target?.kind !== 'divider') {
    return list;
  }
  return target.name === trimmed || (trimmed === '' && target.kind === 'group')
    ? { ...list, renaming: null }
    : createRowList(replaceEntry(entries, target, { ...target, name: trimmed }), selection);
}

function addAt(list: RowList, request: AddRequest, vars: VarScopes, place: Place): RowListContent {
  if (request.varIndices.length === 0 || !createSignalPlaces(list).canGo(place)) {
    return list;
  }
  const next = addVarsAt(list.entries, request, vars, place);
  const entries = withPacketRows(next.entries, list.packets);
  const selection = movedSelection(next.block, EMPTY_SELECTION);
  return withEntries({ entries, selection, renaming: null }, entries);
}

/** Moves rows to a place, or by one place up (-1) or down (1), and selects them. */
function moveRows(
  list: RowList,
  keys: ReadonlySet<number>,
  target: Place | 1 | -1
): RowListContent {
  const moves = createRowMoves(list, keys);
  const place = typeof target === 'number' ? moves.placeBeside(target) : target;
  if (!place || !moves.canGo(place)) {
    return list;
  }
  const entries = moveEntries(list.entries, moves.moved, place);
  const selection = movedSelection(moves.moved, list.selection);
  // In a collapsed group they give the selection to its header.
  return withEntries({ entries, selection, renaming: null }, entries);
}

/**
 * The list with other entries. What is selected stays, or goes to the nearest entry around it that
 * has a row.
 */
export function withEntries(
  list: Pick<RowListContent, 'entries' | 'selection' | 'renaming'>,
  entries: readonly WaveEntry[]
): RowListContent {
  const { selection, renaming } = list;
  const next = createRowList(entries, EMPTY_SELECTION);
  const remaining = (key: number | null): number | null =>
    key === null
      ? null
      : (keysAround(list.entries, key).find((each) => next.keys.includes(each)) ?? null);
  const active = remaining(selection.active);
  const keys = new Set(next.keys.filter((key) => selection.keys.has(key)));
  if (active !== null) {
    keys.add(active);
  }
  return {
    ...next,
    selection: coverRows(next.rows, { keys, active, anchor: remaining(selection.anchor) }),
    renaming: renaming !== null && next.keys.includes(renaming) ? renaming : null,
  };
}

/** Changes the rows of the packet formats. */
function setPackets(list: RowList, packets: PacketSources, isExpecting?: boolean): RowList {
  const entries = withPacketRows(list.entries, packets, isExpecting);
  return entries === list.entries
    ? { ...list, packets }
    : { ...list, ...withEntries(list, entries), packets, changedRows: { before: list.keys } };
}

export function reduceRowList(list: RowList, action: RowListAction): RowList {
  if (action.type === 'add') {
    return add(list, action.request);
  }
  if (action.type === 'setPackets') {
    return setPackets(list, action.packets, action.isExpecting);
  }
  const next = applyAction(list, action);
  if (next === list && action.type !== 'reveal') {
    return list;
  }
  // Deselecting a row can make a distant one active; the view stays with the clicked row.
  const isStaying =
    STAYING.has(action.type) || (action.type === 'click' && next.selection.active !== action.key);
  return { ...list, ...next, reveal: isStaying ? list.reveal : rangeOfActive(next) };
}

function applyAction(
  list: RowList,
  action: Exclude<RowListAction, { type: 'add' | 'setPackets' }>
): RowListContent {
  const { entries, rows, keys, selection } = list;
  const select = (next: Selection): RowListContent => ({
    ...list,
    selection: coverRows(rows, next),
  });
  switch (action.type) {
    case 'click':
      return select(click(list, action.key, action.modifiers));
    case 'select':
      return select(selectOnly(action.key));
    case 'selectRows': {
      const [active] = action.keys;
      return select({ keys: new Set(action.keys), active, anchor: active });
    }
    case 'activate':
      return select(activateKey(selection, action.key));
    case 'move':
      return select(moveActive(selection, keys, action.direction, action.isExtending));
    case 'selectAll':
      return select(selectAll(selection, keys));
    case 'remove':
      return remove(list);
    case 'setRadix':
      return createRowList(setSelectedRadix(entries, selection.keys, action.radix), selection);
    case 'setColor': {
      const colored = setSelectedColor(entries, selection.keys, action.color);
      return colored === entries ? list : createRowList(colored, selection);
    }
    case 'setClock': {
      const next = setSelectedClock(entries, selection.keys, action.clock);
      return next === entries ? list : createRowList(next, selection);
    }
    case 'group':
      return group(list);
    case 'ungroup':
      return ungroup(list);
    case 'collapse': {
      const { key } = action;
      const targets =
        key === undefined
          ? collapsibleEntries(entries, selection.keys)
          : selectedEntries(entries, new Set([key]));
      return collapse(list, targets, action.isCollapsed);
    }
    case 'collapseAll': {
      const next = collapseEntries(list, action.isCollapsed);
      return next.entries === entries ? list : createRowList(next.entries, next.selection);
    }
    case 'insertDivider':
      return insertDividerAbove(list);
    case 'addAt':
      return addAt(list, action.request, action.vars, action.place);
    case 'drop':
      return moveRows(list, action.keys, action.place);
    case 'moveRows':
      return moveRows(list, selection.keys, action.direction);
    case 'startRename':
      return { ...list, renaming: isNamed(activeEntry(list)) ? selection.active : null };
    case 'rename':
      return rename(list, action.name);
    case 'cancelRename':
      return { ...list, renaming: null };
    case 'reveal':
      return list;
  }
}
