/** Lookups in the ordered change times of one signal; all of them are binary searches. */

import { pixelsPerStep, timeToX, type Viewport } from './viewport';

/** Index of the first change at or after `time`; `times.length` when there is none. */
export function firstChangeFrom(times: Float64Array, time: number): number {
  let low = 0;
  let high = times.length;
  while (low < high) {
    const middle = (low + high) >>> 1;
    if (times[middle] < time) {
      low = middle + 1;
    } else {
      high = middle;
    }
  }
  return low;
}

/** Index of the change that sets the value at `time`; -1 before the first change. */
export function changeIndexAt(times: Float64Array, time: number): number {
  const index = firstChangeFrom(times, time);
  return index < times.length && times[index] === time ? index : index - 1;
}

export function nextChange(times: Float64Array, time: number): number | null {
  const index = changeIndexAt(times, time) + 1;
  return index < times.length ? times[index] : null;
}

export function previousChange(times: Float64Array, time: number): number | null {
  const index = firstChangeFrom(times, time) - 1;
  return index >= 0 ? times[index] : null;
}

/** The change nearest to `x` when it is at most `distance` pixels away. */
export function snapToChange(
  times: Float64Array,
  viewport: Viewport,
  width: number,
  x: number,
  distance: number
): number | null {
  const scale = pixelsPerStep(viewport, width);
  if (scale === 0) {
    return null;
  }
  const after = firstChangeFrom(times, viewport.start + x / scale);
  let snapped: number | null = null;
  let nearest = distance;
  for (const index of [after - 1, after]) {
    const change = times[index];
    if (change === undefined || change < viewport.start || change > viewport.end) {
      continue;
    }
    const gap = Math.abs(timeToX(viewport, width, change) - x);
    if (gap <= nearest) {
      nearest = gap;
      snapped = change;
    }
  }
  return snapped;
}
