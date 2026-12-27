/** The one source of row positions, shared by the row list, the signal tree and the canvas. */

/** Height of a wave row, in CSS pixels. */
export const ROW_HEIGHT = 24;

/** Height of the column headers and of the time ruler beside them. */
export const HEADER_HEIGHT = 30;

/** Height of a row of the signal tree. */
export const TREE_ROW_HEIGHT = 22;

/** Left padding of the name of a row inside `depth` groups. It stands below the name of its group. */
export function nameIndent(depth: number): number {
  return 8 + 16 * depth;
}

export interface RowRange {
  first: number;
  /** One past the last row. */
  end: number;
}

/** The rows of a scrolled list that show in `viewHeight`, with `overscan` more on both sides. */
export function visibleRows(
  scrollTop: number,
  viewHeight: number,
  rowHeight: number,
  count: number,
  overscan = 0
): RowRange {
  const first = Math.max(0, Math.floor(scrollTop / rowHeight) - overscan);
  const end = Math.min(count, Math.ceil((scrollTop + viewHeight) / rowHeight) + overscan);
  return { first: Math.min(first, count), end: Math.max(end, 0) };
}

/** Row under `y`, measured from the top of the ruler; null on the ruler and below the last row. */
export function rowAt(y: number, scrollTop: number, count: number): number | null {
  const index = Math.floor((y - HEADER_HEIGHT + scrollTop) / ROW_HEIGHT);
  return y >= HEADER_HEIGHT && index >= 0 && index < count ? index : null;
}

/** Whether at least half of a row shows. */
export function isRowInView(
  index: number,
  scrollTop: number,
  viewHeight: number,
  rowHeight: number
): boolean {
  const middle = (index + 0.5) * rowHeight - scrollTop;
  return middle >= 0 && middle <= viewHeight;
}

/**
 * The scroll position nearest to `scrollTop` that shows the whole row, and as many rows after it
 * up to `last` as fit.
 */
export function scrollToRow(
  index: number,
  scrollTop: number,
  viewHeight: number,
  rowHeight: number,
  last = index
): number {
  const top = index * rowHeight;
  const bottom = Math.max(top + rowHeight, Math.min((last + 1) * rowHeight, top + viewHeight));
  return Math.max(Math.min(scrollTop, top), bottom - viewHeight);
}

/**
 * The scroll position that keeps the first row in view in its place, when the rows with the keys
 * `before` have become those of `after`. When that row is gone, the next one takes its place.
 */
export function heldScrollTop(
  scrollTop: number,
  before: readonly number[],
  after: readonly number[]
): number {
  const indices = new Map(after.map((key, index) => [key, index]));
  const first = Math.floor(scrollTop / ROW_HEIGHT);
  for (let row = first; row < before.length; row++) {
    const index = indices.get(before[row]);
    if (index !== undefined) {
      return index * ROW_HEIGHT + scrollTop - first * ROW_HEIGHT;
    }
  }
  return scrollTop;
}
