/** Turns the changes of one signal into the few pieces that a row of pixels can show. */

import { changeIndexAt, firstChangeFrom } from './changes';
import { KNOWN, stateOf, stateOfRange, type IndexedSignal, type ValueState } from './valueState';
import { pixelsPerStep, timeToColumn, type Viewport } from './viewport';

/** How far a piece that continues outside the view extends past the edge, in device pixels. */
export const OVERHANG = 32;

/** `index` of a piece that stands for several changes. */
export const DENSE = -1;

/**
 * The pieces of one row, left to right, in whole device pixels. Piece `i` covers
 * `from[i]`..`to[i]` with the value of change `index[i]`, or is `DENSE`. The buffer is reused
 * from frame to frame, so drawing allocates nothing.
 */
export interface SegmentBuffer {
  count: number;
  from: Int32Array;
  to: Int32Array;
  index: Int32Array;
  /** The `ValueState` of each piece. */
  state: Uint8Array;
}

export function createSegmentBuffer(): SegmentBuffer {
  return {
    count: 0,
    from: new Int32Array(0),
    to: new Int32Array(0),
    index: new Int32Array(0),
    state: new Uint8Array(0),
  };
}

function reset(buffer: SegmentBuffer, width: number): void {
  // Each pixel column adds at most a dense piece and the value after it.
  const capacity = 2 * width + 2;
  if (buffer.from.length < capacity) {
    buffer.from = new Int32Array(capacity);
    buffer.to = new Int32Array(capacity);
    buffer.index = new Int32Array(capacity);
    buffer.state = new Uint8Array(capacity);
  }
  buffer.count = 0;
}

/**
 * Adds a piece of one state. Narrow or dense pieces side by side become one dense piece when
 * their states are equal, and a narrow piece that is not known always is dense: a block is
 * easier to see than a line of a pixel.
 */
function push(
  buffer: SegmentBuffer,
  minWidth: number,
  from: number,
  to: number,
  index: number,
  state: ValueState
): void {
  const last = buffer.count - 1;
  const isNarrow = index === DENSE || to - from < minWidth;
  if (isNarrow && last >= 0 && buffer.to[last] === from && buffer.state[last] === state) {
    const isLastNarrow =
      buffer.index[last] === DENSE || buffer.to[last] - buffer.from[last] < minWidth;
    if (isLastNarrow) {
      buffer.index[last] = DENSE;
      buffer.to[last] = to;
      return;
    }
  }
  buffer.from[buffer.count] = from;
  buffer.to[buffer.count] = to;
  buffer.index[buffer.count] = isNarrow && state !== KNOWN ? DENSE : index;
  buffer.state[buffer.count] = state;
  buffer.count += 1;
}

/**
 * First change after `index` at or after `time`. Searches outward from `index` in growing steps,
 * so its cost follows the changes skipped, starting at `stride`, and not the length of the signal.
 */
function skipTo(times: Float64Array, index: number, time: number, stride: number): number {
  let before = index;
  let step = stride;
  let found = index + step;
  while (found < times.length && times[found] < time) {
    before = found;
    step *= 2;
    found += step;
  }
  found = Math.min(found, times.length);
  while (found - before > 1) {
    const middle = (before + found) >>> 1;
    if (times[middle] < time) {
      before = middle;
    } else {
      found = middle;
    }
  }
  return found;
}

/** The pixel column of a change, no further right than a piece reaches past the view. */
function columnOfChange(
  times: Float64Array,
  viewport: Viewport,
  width: number,
  index: number
): number {
  return index < times.length
    ? Math.min(timeToColumn(viewport, width, times[index]), width + OVERHANG)
    : width + OVERHANG;
}

/**
 * Fills `buffer` with the pieces of `data` in a view `width` device pixels wide, so the cost is
 * bounded by the width. A pixel column with several changes becomes dense, and so do neighboring
 * pieces narrower than `minWidth`, which could not be told apart; a lone narrow piece stays.
 * A dense piece has the highest state of the values it covers.
 */
export function collectSegments(
  { times, states }: Pick<IndexedSignal, 'times' | 'states'>,
  viewport: Viewport,
  width: number,
  minWidth: number,
  buffer: SegmentBuffer
): void {
  reset(buffer, width);
  const scale = pixelsPerStep(viewport, width);
  const columnOf = (index: number): number => columnOfChange(times, viewport, width, index);

  let index = Math.max(changeIndexAt(times, viewport.start), 0);
  let column = columnOf(index);
  if (index < times.length && times[index] < viewport.start) {
    const next = columnOf(index + 1);
    if (next > 0) {
      push(buffer, minWidth, -OVERHANG, next, index, stateOf(states, index));
      index += 1;
      column = next;
    } else {
      // The value from before the view shows for less than a pixel: it shares the first column
      // with the changes there.
      column = 0;
    }
  }
  let stride = 1;
  while (index < times.length && column < width) {
    const next = scale === 0 ? times.length : index + 1;
    const nextColumn = columnOf(next);
    if (nextColumn > column) {
      push(buffer, minWidth, column, nextColumn, next - 1, stateOf(states, next - 1));
      index = next;
      column = nextColumn;
      stride = 1;
      continue;
    }
    const after = skipTo(times, index, viewport.start + (column + 1) / scale, stride);
    stride = Math.max(1, (after - index) >> 1);
    // The division above and `columnOf` can round apart; never go back to a drawn column.
    const afterColumn = Math.max(columnOf(after), column + 1);
    push(buffer, minWidth, column, column + 1, DENSE, stateOfRange(states, index, after));
    if (afterColumn > column + 1) {
      const state = stateOf(states, after - 1);
      push(buffer, minWidth, column + 1, afterColumn, after - 1, state);
    }
    index = after;
    column = afterColumn;
  }
}

/** Fills `buffer` with the pixel columns that have an event; neighboring columns are one piece. */
export function collectEventColumns(
  times: Float64Array,
  viewport: Viewport,
  width: number,
  buffer: SegmentBuffer
): void {
  reset(buffer, width);
  const scale = pixelsPerStep(viewport, width);
  let index = firstChangeFrom(times, viewport.start);
  let stride = 1;
  while (index < times.length) {
    const column = columnOfChange(times, viewport, width, index);
    if (column >= width) {
      return;
    }
    push(buffer, 1, column, column + 1, DENSE, KNOWN);
    const after =
      scale === 0
        ? times.length
        : skipTo(times, index, viewport.start + (column + 1) / scale, stride);
    stride = Math.max(1, (after - index) >> 1);
    index = after;
  }
}
