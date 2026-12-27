/** Brings back the rows of a step, together with what has changed since and is no step. */

import { mapEntries, nextId } from './entryTree';
import { withPacketRows, type PacketSources } from './packetRows';
import {
  collapsedState,
  entryKey,
  forEachEntry,
  keysAround,
  membersOf,
  type WaveEntry,
  type WaveSignal,
} from './rowEntries';
import { createRowList, rangeOfActive, withEntries, type RowList } from './rowList';
import { EMPTY_SELECTION, type Selection } from './selection';

/** The rows before or after a step. The entries have the rows of these packet formats. */
export type RowState = Pick<RowList, 'entries' | 'selection' | 'packets'>;

type Identity = number | string;

/**
 * Tells an entry apart from others, before and after a step and up to the next one. The rows of a
 * format get new ids when it changes, which can be those of entries that the step removed.
 */
function identityOf(entry: WaveEntry): Identity {
  switch (entry.kind) {
    case 'field':
      return `${entry.stream} ${entry.field.path}`;
    case 'packet':
      return `${entry.stream}`;
    default:
      return entryKey(entry);
  }
}

type EntryIndex = ReadonlyMap<Identity, WaveEntry>;

/** The signals that have rows of a format, or wait for them, in any of the lists. */
function streamSignals(...lists: (readonly WaveEntry[])[]): ReadonlySet<number> {
  const signals = new Set<number>();
  for (const entries of lists) {
    forEachEntry(entries, (entry) => {
      if (entry.kind === 'signal' && (entry.source ?? entry.saved)) {
        signals.add(entry.varIndex);
      }
    });
  }
  return signals;
}

/** The groups, the fields, and some of the signals. */
function indexEntries(entries: readonly WaveEntry[], signals: ReadonlySet<number>): EntryIndex {
  const index = new Map<Identity, WaveEntry>();
  forEachEntry(entries, (entry) => {
    const isIndexed =
      entry.kind === 'signal'
        ? signals.has(entry.varIndex)
        : entry.kind === 'group' || entry.kind === 'field';
    if (isIndexed) {
      index.set(identityOf(entry), entry);
    }
  });
  return index;
}

/**
 * Gives a list the rows of `target`, coming from the other side `from` of the same step. Packet
 * formats stay as they are now, and so does what the user has collapsed or expanded.
 * @param isExpecting that of `withPacketRows`.
 */
export function restoreRows(
  list: RowList,
  from: RowState,
  target: RowState,
  isExpecting = false
): RowList {
  let next;
  if (list.entries === from.entries && list.packets === target.packets) {
    // The usual case, which must be fast in a long list: nothing has changed since.
    next = asBefore(target);
  } else {
    const signals = streamSignals(list.entries, from.entries, target.entries);
    const now = indexEntries(list.entries, signals);
    const before = indexEntries(from.entries, signals);
    const after = indexEntries(target.entries, signals);
    const kept = withKeptRows(target.entries, list, now, before);
    const entries = withPacketRows(kept, list.packets, isExpecting);
    const selection = selectionIn(entries, target);
    const collapsed = withStates(entries, selection, now, before, after);
    next = withEntries({ entries, selection, renaming: null }, collapsed);
  }
  return { ...list, ...next, reveal: rangeOfActive(next) };
}

/**
 * As `restoreRows`, while the formats of the layout can still come: with those that belong to the
 * step, all rows are there that it can have changed.
 */
export function restoreExpectingRows(list: RowList, from: RowState, target: RowState): RowList {
  const { packets } = from;
  if (haveSameFormats(list.packets, packets)) {
    return restoreRows(list, from, target, true);
  }
  const then = { ...list, packets, entries: withPacketRows(list.entries, packets, true) };
  return replaceRows(list, restoreRows(then, from, target, true));
}

function haveSameFormats(a: PacketSources, b: PacketSources): boolean {
  return (
    a.size === b.size &&
    [...a].every(([signal, { formatKey }]) => b.get(signal)?.formatKey === formatKey)
  );
}

/** Gives a list the rows of another layout as they were. Those for other formats wait for them. */
export function replaceRows(list: RowList, layout: RowState): RowList {
  const entries = withPacketRows(layout.entries, list.packets, true);
  const next =
    entries === layout.entries
      ? asBefore(layout)
      : withEntries({ entries, selection: selectionIn(entries, layout), renaming: null }, entries);
  return { ...list, ...next, reveal: rangeOfActive(next) };
}

function asBefore({ entries, selection }: RowState): ReturnType<typeof createRowList> {
  return { ...createRowList(entries, EMPTY_SELECTION), selection };
}

/** Keeps the packet rows of now on all data whose rows the step has not changed. */
function withKeptRows(
  entries: readonly WaveEntry[],
  list: RowList,
  now: EntryIndex,
  before: EntryIndex
): readonly WaveEntry[] {
  const taken = keysIn(entries);
  let id = Math.max(nextId(entries), nextId(list.entries));
  return mapEntries(entries, (entry) => {
    if (entry.kind !== 'signal') {
      return entry;
    }
    const current = now.get(entry.varIndex) as WaveSignal | undefined;
    const old = before.get(entry.varIndex) as WaveSignal | undefined;
    const hasRowsOf = (other?: WaveSignal): boolean =>
      entry.members === other?.members && entry.saved === other?.saved;
    // A step changes the rows of a format that are different on its other side.
    if (!current || !hasRowsOf(old) || hasRowsOf(current)) {
      return entry;
    }
    const replaced = keysIn(membersOf(entry));
    const withFreeId = (kept: WaveEntry): WaveEntry =>
      kept.kind !== 'signal' && taken.has(entryKey(kept)) && !replaced.has(entryKey(kept))
        ? { ...kept, id: id++ }
        : kept;
    const { source, isCollapsed, saved } = current;
    const members = current.members && mapEntries(current.members, withFreeId);
    return { ...entry, source, isCollapsed, saved, members };
  });
}

/** The keys of the entries that are no signals. */
function keysIn(entries: readonly WaveEntry[]): ReadonlySet<number> {
  const keys = new Set<number>();
  forEachEntry(entries, (entry) => {
    if (entry.kind !== 'signal') {
      keys.add(entryKey(entry));
    }
  });
  return keys;
}

/** What is selected in `state`, in entries that can have other ids for the same. */
function selectionIn(entries: readonly WaveEntry[], state: RowState): Selection {
  const { keys, active, anchor } = state.selection;
  const identities = new Map<number, Identity>();
  forEachEntry(state.entries, (entry) => {
    if (entry.kind !== 'signal') {
      identities.set(entryKey(entry), identityOf(entry));
    }
  });
  const newKeys = new Map<Identity, number>();
  forEachEntry(entries, (entry) => {
    if (entry.kind !== 'signal') {
      newKeys.set(identityOf(entry), entryKey(entry));
    }
  });
  const newKey = (key: number): number | undefined =>
    key >= 0 ? key : newKeys.get(identities.get(key)!);
  /** What is gone gives its place to the entry around it. */
  const nearest = (key: number | null): number | null =>
    key === null
      ? null
      : (keysAround(state.entries, key)
          .map(newKey)
          .find((each) => each !== undefined) ?? null);
  const newActive = nearest(active);
  const selected = new Set(newActive === null ? [] : [newActive]);
  keys.forEach((key) => {
    const each = newKey(key);
    if (each !== undefined) {
      selected.add(each);
    }
  });
  return { keys: selected, active: newActive, anchor: nearest(anchor) };
}

/** Collapses and expands as the user has done since the step, but opens the way to the selection. */
function withStates(
  entries: readonly WaveEntry[],
  { keys }: Selection,
  now: EntryIndex,
  before: EntryIndex,
  after: EntryIndex
): readonly WaveEntry[] {
  const stateIn = (index: EntryIndex, entry: WaveEntry): boolean | undefined => {
    const found = index.get(identityOf(entry));
    return found && collapsedState(found);
  };
  const around = aroundSelected(entries, keys);
  return mapEntries(entries, (entry) => {
    const state = collapsedState(entry);
    if (state === undefined) {
      return entry;
    }
    let isCollapsed = stateIn(now, entry) ?? state;
    if (isCollapsed === stateIn(before, entry)) {
      // Not by the user: adding signals to a group opens it.
      isCollapsed = stateIn(after, entry) ?? isCollapsed;
    }
    isCollapsed &&= !around.has(entry);
    return isCollapsed === state ? entry : ({ ...entry, isCollapsed } as WaveEntry);
  });
}

/** What is around the selected rows. The header of a selected group stands for those below it. */
function aroundSelected(
  entries: readonly WaveEntry[],
  keys: ReadonlySet<number>
): ReadonlySet<WaveEntry> {
  const around = new Set<WaveEntry>();
  const visit = (members: readonly WaveEntry[]): boolean => {
    let hasSelected = false;
    for (const entry of members) {
      const isSelected = keys.has(entryKey(entry));
      const isAround = !(isSelected && entry.kind === 'group') && visit(membersOf(entry));
      if (isAround) {
        around.add(entry);
      }
      hasSelected ||= isSelected || isAround;
    }
    return hasSelected;
  };
  visit(entries);
  return around;
}
