/** Which clocks have a color. There are fewer colors than clocks, and no two clocks share one. */

import type { LayoutColor } from '../../../shared/waveLayout';

/**
 * Gray stands for all without a color of their own. The first two can be told apart also with
 * red-green color blindness.
 */
export const CLOCK_COLORS: readonly LayoutColor[] = ['blue', 'orange', 'green', 'magenta', 'cyan'];

/**
 * By the variable of the clock, the one that has had its color the longest first. A clock without
 * rows is remembered until another one needs its color.
 */
export type ClockColors = ReadonlyMap<number, LayoutColor>;

export const NO_COLORS: ClockColors = new Map();

/** Takes an unused color out, or that of the first clock that can lose it. */
function takeColor(
  colors: Map<number, LayoutColor>,
  canLose: (clock: number) => boolean
): LayoutColor | undefined {
  const used = new Set(colors.values());
  const unused = CLOCK_COLORS.find((color) => !used.has(color));
  if (unused) {
    return unused;
  }
  const owner = [...colors.keys()].find(canLose);
  const color = owner === undefined ? undefined : colors.get(owner);
  if (owner !== undefined) {
    colors.delete(owner);
  }
  return color;
}

/**
 * Gives colors to the clocks of the rows on show, in the order of the rows, while there are any.
 * No clock with rows loses its color. The same object when nothing changes.
 */
export function assignColors(before: ClockColors, shown: readonly number[]): ClockColors {
  const missing = shown.filter((clock) => !before.has(clock));
  if (missing.length === 0) {
    return before;
  }
  const next = new Map(before);
  const withRows = new Set(shown);
  for (const clock of missing) {
    const color = takeColor(next, (other) => !withRows.has(other));
    if (!color) {
      break;
    }
    next.set(clock, color);
  }
  return next.has(missing[0]) ? next : before;
}

/** Gives a color to a clock that the user has chosen, if need be that of another one with rows. */
export function giveColor(
  before: ClockColors,
  clock: number,
  shown: readonly number[]
): ClockColors {
  if (before.has(clock)) {
    return before;
  }
  const next = new Map(before);
  const withRows = new Set(shown);
  const color =
    takeColor(next, (other) => !withRows.has(other)) ?? takeColor(next, () => true) ?? 'gray';
  return next.set(clock, color);
}
