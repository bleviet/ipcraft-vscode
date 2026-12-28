/** Collapses or expands several groups, stream data and fields in one change. */

import { mapEntries } from './entryTree';
import { collapsedState, entryKey, membersOf, selectedEntries, type WaveEntry } from './rowEntries';
import { hideKeys, type Selection } from './selection';

/** Whether some entry at any level is collapsed, or with false expanded. */
export function hasCollapsed(entries: readonly WaveEntry[], isCollapsed: boolean): boolean {
  return entries.some(
    (entry) => collapsedState(entry) === isCollapsed || hasCollapsed(membersOf(entry), isCollapsed)
  );
}

/** The outermost selected entries that can be collapsed; those below them keep their state. */
export function collapsibleEntries(
  entries: readonly WaveEntry[],
  keys: ReadonlySet<number>
): WaveEntry[] {
  return selectedEntries(entries, keys).filter((entry) => collapsedState(entry) !== undefined);
}

/** The state that entries are to get, all the same one: collapsed if any of them is open. */
export function nextCollapsed(entries: readonly WaveEntry[]): boolean {
  return entries.some((entry) => collapsedState(entry) === false);
}

/** For the key of each entry: itself, or the outermost entry that hides it. */
function shownKeys(entries: readonly WaveEntry[]): ReadonlyMap<number, number> {
  const shown = new Map<number, number>();
  const visit = (members: readonly WaveEntry[], hiddenBy: number | null): void => {
    for (const entry of members) {
      const key = entryKey(entry);
      shown.set(key, hiddenBy ?? key);
      visit(membersOf(entry), hiddenBy ?? (collapsedState(entry) ? key : null));
    }
  };
  visit(entries, null);
  return shown;
}

/** The entries of a list and what is selected in them. */
interface EntrySelection {
  entries: readonly WaveEntry[];
  selection: Selection;
}

/**
 * Collapses or expands some entries, or all at every level without `targets`. The entries stay the
 * same when that changes none of them.
 */
export function collapseEntries(
  { entries, selection }: EntrySelection,
  isCollapsed: boolean,
  targets?: readonly WaveEntry[]
): EntrySelection {
  const chosen = targets && new Set(targets);
  const next = mapEntries(entries, (entry) =>
    collapsedState(entry) === !isCollapsed && (chosen?.has(entry) ?? true)
      ? ({ ...entry, isCollapsed } as WaveEntry)
      : entry
  );
  if (!isCollapsed) {
    // Nothing gets hidden.
    return { entries: next, selection };
  }
  const shown = shownKeys(next);
  return { entries: next, selection: hideKeys(selection, (key) => shown.get(key) ?? key) };
}
