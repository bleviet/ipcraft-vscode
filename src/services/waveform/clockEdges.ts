/** Edges as ascending times, and looking for times among them. */

import { isHigh, isLow, type BitSignal } from './beatWords';

export interface ClockEdges {
  rising: Float64Array;
  falling: Float64Array;
}

const [NEITHER, LOW, HIGH] = [0, 1, 2];

/**
 * The edges of a signal of one bit. An edge goes to high or low from any other known or unknown
 * value; the first value is none.
 */
export function edgesOf(signal: BitSignal): ClockEdges {
  const { times } = signal;
  const levels = new Uint8Array(times.length);
  let [risingCount, fallingCount] = [0, 0];
  for (let change = 0; change < levels.length; change++) {
    const level = isHigh(signal, change) ? HIGH : isLow(signal, change) ? LOW : NEITHER;
    levels[change] = level;
    if (change > 0 && level !== levels[change - 1]) {
      risingCount += level === HIGH ? 1 : 0;
      fallingCount += level === LOW ? 1 : 0;
    }
  }
  const [rising, falling] = [new Float64Array(risingCount), new Float64Array(fallingCount)];
  let [toRising, toFalling] = [0, 0];
  for (let change = 1; change < levels.length; change++) {
    const level = levels[change];
    if (level === levels[change - 1]) {
      continue;
    }
    if (level === HIGH) {
      rising[toRising++] = times[change];
    } else if (level === LOW) {
      falling[toFalling++] = times[change];
    }
  }
  return { rising, falling };
}

/**
 * The first index from `from` on whose time is not before `time`. Doubles its steps, so few times
 * among many edges are found by searching and many without walking further than needed.
 */
export function seek(times: Float64Array, time: number, from = 0): number {
  if (from >= times.length || times[from] >= time) {
    return from;
  }
  let low = from;
  let step = 1;
  while (low + step < times.length && times[low + step] < time) {
    low += step;
    step *= 2;
  }
  let high = Math.min(low + step, times.length);
  while (high - low > 1) {
    const middle = (low + high) >>> 1;
    if (times[middle] < time) {
      low = middle;
    } else {
      high = middle;
    }
  }
  return high;
}

/** Asked for ascending times. */
export class EdgeCursor {
  private at = 0;

  constructor(private readonly edges: Float64Array) {}

  has(time: number): boolean {
    this.at = seek(this.edges, time, this.at);
    return this.edges[this.at] === time;
  }
}

/** As `EdgeCursor`, for the edges of one or of both directions. */
export class EdgesCursor {
  private readonly first: EdgeCursor;
  private readonly second: EdgeCursor | undefined;

  constructor([first, second]: Float64Array[]) {
    this.first = new EdgeCursor(first);
    this.second = second && new EdgeCursor(second);
  }

  has(time: number): boolean {
    return this.first.has(time) || (this.second?.has(time) ?? false);
  }
}

export function isSame(a: Float64Array, b: Float64Array): boolean {
  if (a.length !== b.length) {
    return false;
  }
  for (let i = 0; i < a.length; i++) {
    if (a[i] !== b[i]) {
      return false;
    }
  }
  return true;
}
