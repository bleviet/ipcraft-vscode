/** Moving entries of the tree to another place in it. */

import { changeEntries, groupableEntries } from './entryTree';
import {
  entryKey,
  keysAround,
  membersOf,
  selectedEntries,
  type WaveEntry,
  type WaveGroup,
} from './rowEntries';
import type { Selection } from './selection';

/** A place in the tree, by keys as other entries can come and go in the meantime. */
export interface Place {
  /** The entry that it is in as a member; null outside of all. */
  parent: number | null;
  /** The member that it is directly before; null at the end. */
  before: number | null;
}

/**
 * The entries to move for some keys, in display order. Packet rows cannot leave the data of their
 * stream, so together with others they stand for it.
 */
export function movableEntries(
  entries: readonly WaveEntry[],
  keys: ReadonlySet<number>
): readonly WaveEntry[] {
  return groupableEntries(entries, selectedEntries(entries, keys));
}

/**
 * Puts entries at a place as one block, and takes those with their keys away from where they were.
 * The place must not be inside of them.
 */
export function moveEntries(
  entries: readonly WaveEntry[],
  moved: readonly WaveEntry[],
  { parent, before }: Place
): readonly WaveEntry[] {
  // Stands for the moved entries at their new place until they are gone from the old ones, so
  // that no group is without them in between.
  const block: WaveGroup = {
    ...{ kind: 'group', id: 0, name: '', origin: null, isCollapsed: false },
    members: moved,
  };
  let withBlock: readonly WaveEntry[];
  if (before !== null) {
    withBlock = changeEntries(entries, (entry) =>
      entryKey(entry) === before ? [block, entry] : entry
    );
  } else if (parent !== null) {
    withBlock = changeEntries(entries, (entry) =>
      entryKey(entry) === parent
        ? ({ ...entry, members: [...membersOf(entry), block] } as WaveEntry)
        : entry
    );
  } else {
    withBlock = [...entries, block];
  }
  const gone = new Set(moved.map(entryKey));
  return changeEntries(withBlock, (entry) => {
    if (entry === block) {
      return moved;
    }
    return gone.has(entryKey(entry)) ? [] : entry;
  });
}

/** Selects moved entries. The active row stays the same one if it is among them. */
export function movedSelection(
  moved: readonly WaveEntry[],
  { active, anchor }: Selection
): Selection {
  const orFirst = (key: number | null): number =>
    key !== null && keysAround(moved, key).length > 0 ? key : entryKey(moved[0]);
  return { keys: new Set(moved.map(entryKey)), active: orFirst(active), anchor: orFirst(anchor) };
}
