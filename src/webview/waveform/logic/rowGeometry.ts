/** The one source of row positions, shared by the row list, the signal tree and the canvas. */

/** Height of a wave row, in CSS pixels. */
export const ROW_HEIGHT = 24;

/** Height of the column headers and of the time ruler beside them. */
export const HEADER_HEIGHT = 30;

/** Height of a row of the signal tree. */
export const TREE_ROW_HEIGHT = 22;

/** Width of one level of groups in the name column. */
export const LEVEL_WIDTH = 16;

/** The arrow of a row and the gap after it. Rows without an arrow keep this room free. */
const TWISTIE_ROOM = 20;

/** The line of the outermost group, in the middle of its arrow. Those of inner ones follow by level. */
export const GUIDE_LEFT = 12;

/** Left padding of a row that starts with an arrow, inside `depth` groups. */
export function twistieIndent(depth: number): number {
  return 4 + LEVEL_WIDTH * depth;
}

/**
 * Where the name of a row inside `depth` groups starts, with an arrow before it or not: one level
 * to the right of the name of its group.
 */
export function nameIndent(depth: number): number {
  return twistieIndent(depth) + TWISTIE_ROOM;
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

/** Whether at least half of a row shows below the first `cover` pixels, which others hide. */
export function isRowInView(
  index: number,
  scrollTop: number,
  viewHeight: number,
  rowHeight: number,
  cover = 0
): boolean {
  const middle = (index + 0.5) * rowHeight - scrollTop;
  return middle >= cover && middle <= viewHeight;
}

/**
 * The scroll position nearest to `scrollTop` that shows the whole row, and as many rows after it
 * up to `last` as fit. The first `cover` pixels of the view stay above it.
 */
export function scrollToRow(
  index: number,
  scrollTop: number,
  viewHeight: number,
  rowHeight: number,
  last = index,
  cover = 0
): number {
  const top = index * rowHeight - cover;
  const bottom = Math.max(
    (index + 1) * rowHeight,
    Math.min((last + 1) * rowHeight, top + viewHeight)
  );
  return Math.max(Math.min(scrollTop, top), bottom - viewHeight);
}

/** Pixels from the edges of the rows in which a drag scrolls them, and the most in a second. */
const SCROLL_ZONE = 40;
const MAX_SCROLL_SPEED = 1200;

/**
 * Pixels in a second that a drag scrolls down, or up when negative, with the pointer at `y` from
 * the top of the first row in view: more toward an edge, and the most beyond it.
 */
export function edgeScrollSpeed(y: number, viewHeight: number): number {
  const zone = Math.min(SCROLL_ZONE, viewHeight / 4);
  const above = Math.min(zone, Math.max(0, zone - y));
  const below = Math.min(zone, Math.max(0, y - (viewHeight - zone)));
  return zone > 0 ? ((below - above) / zone) * MAX_SCROLL_SPEED : 0;
}

/**
 * The scroll position that keeps the first row in view in its place, when the rows with the keys
 * `before` have become those of `after`. When that row is gone, the next one takes its place. The
 * first `cover` pixels of the view hide the rows behind them.
 */
export function heldScrollTop(
  scrollTop: number,
  before: readonly number[],
  after: readonly number[],
  cover = 0
): number {
  const indices = new Map(after.map((key, index) => [key, index]));
  // Not a row of which less than one pixel shows, as the browser rounds the scroll position.
  const first = Math.floor((scrollTop + cover + 1) / ROW_HEIGHT);
  for (let row = first; row < before.length; row++) {
    const index = indices.get(before[row]);
    if (index !== undefined) {
      return index * ROW_HEIGHT + scrollTop - first * ROW_HEIGHT;
    }
  }
  return scrollTop;
}
