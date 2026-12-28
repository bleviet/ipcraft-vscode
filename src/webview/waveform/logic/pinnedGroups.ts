/** The headers of groups that stay in view below the ruler while the rows of the groups scroll. */

import type { ListRow } from './rowEntries';
import { isRowInView, ROW_HEIGHT, visibleRows } from './rowGeometry';

/** Pinned headers take at most one part of the view of so many. */
const VIEW_PARTS = 3;

/**
 * Pixels that a header must be out of its place to get pinned. The browser rounds scroll positions
 * to pixels of the screen, so a header that is scrolled to its place can miss it by less.
 */
const MIN_DISTANCE = 1;

export interface PinnedGroup {
  /** Index of the row of the header. */
  index: number;
  /** Pixels from the bottom of the ruler. Negative while the end of the group pushes it out. */
  top: number;
}

/** `viewHeight` is the height below the ruler. */
export interface PinnedGroups {
  /** The pinned headers at a scroll position, the outermost first. */
  at: (scrollTop: number, viewHeight: number) => PinnedGroup[];
  /** Pixels that pinned headers take when a row is directly below them. */
  coverAbove: (index: number, viewHeight: number) => number;
}

/** Pixels below the ruler that pinned headers cover. */
export function pinnedHeight(pinned: readonly PinnedGroup[]): number {
  return pinned.length === 0 ? 0 : pinned[pinned.length - 1].top + ROW_HEIGHT;
}

/** With many levels the innermost headers are not pinned, so that the rows keep most of the view. */
function maxPinned(viewHeight: number): number {
  return Math.max(0, Math.floor(viewHeight / VIEW_PARTS / ROW_HEIGHT));
}

/** Looks at each row once, so that a scroll position needs only the few rows below the ruler. */
export function createPinnedGroups(rows: readonly ListRow[]): PinnedGroups {
  /** The row that a row is directly below, as a member; -1 at the outermost level. */
  const parents = new Int32Array(rows.length);
  /** The last row below a row at any level, or the row itself. */
  const ends = new Int32Array(rows.length);
  /** The groups around a row, from the outermost to the first entry that is none. */
  const groupsAround = new Int32Array(rows.length);

  /** The rows around the current one, the outermost first. */
  const around: number[] = [];
  const leave = (depth: number, end: number): void => {
    while (around.length > depth) {
      ends[around.pop()!] = end;
    }
  };
  rows.forEach(({ depth }, index) => {
    leave(depth, index - 1);
    const parent = depth === 0 ? -1 : around[depth - 1];
    parents[index] = parent;
    if (parent !== -1) {
      const outer = groupsAround[parent];
      const isNext = rows[parent].entry.kind === 'group' && outer === depth - 1;
      groupsAround[index] = isNext ? depth : outer;
    }
    around.push(index);
  });
  leave(0, rows.length - 1);

  return {
    at: (scrollTop, viewHeight) => {
      const pinned: PinnedGroup[] = [];
      // Also less than nothing: some systems scroll beyond the start.
      if (scrollTop < MIN_DISTANCE) {
        return pinned;
      }
      const first = Math.floor(scrollTop / ROW_HEIGHT);
      const count = Math.min(maxPinned(viewHeight), rows.length - first);
      for (let level = 0; level < count; level++) {
        const slot = level * ROW_HEIGHT;
        let index = first + level;
        while (rows[index].depth > level) {
          index = parents[index];
        }
        const { entry, depth } = rows[index];
        const isOpenGroup = depth === level && entry.kind === 'group' && !entry.isCollapsed;
        const distance = scrollTop + slot - index * ROW_HEIGHT;
        if (!isOpenGroup || distance < MIN_DISTANCE) {
          break;
        }
        pinned.push({ index, top: Math.min(slot, ends[index] * ROW_HEIGHT - scrollTop) });
      }
      return pinned;
    },
    coverAbove: (index, viewHeight) =>
      Math.min(groupsAround[index], maxPinned(viewHeight)) * ROW_HEIGHT,
  };
}

export const NO_PINNED_GROUPS = createPinnedGroups([]);

/** The rows of which at least half shows, without those whose pinned copy shows instead. */
export function rowsInView(
  groups: PinnedGroups,
  scrollTop: number,
  viewHeight: number,
  count: number
): number[] {
  const pinned = new Set(groups.at(scrollTop, viewHeight).map(({ index }) => index));
  const { first, end } = visibleRows(scrollTop, viewHeight, ROW_HEIGHT, count);
  const inView: number[] = [];
  for (let index = first; index < end; index++) {
    const cover = groups.coverAbove(index, viewHeight);
    if (!pinned.has(index) && isRowInView(index, scrollTop, viewHeight, ROW_HEIGHT, cover)) {
      inView.push(index);
    }
  }
  return inView;
}
