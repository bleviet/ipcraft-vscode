/** What a position in the waves stands for. */

import { snapToChange } from './changes';
import { pinnedHeight, type PinnedGroup } from './pinnedGroups';
import { HEADER_HEIGHT, rowAt } from './rowGeometry';
import { xToTime, type Viewport } from './viewport';
import type { WaveRows } from './waveRows';

/** Pixels within which a time snaps to a change of the row under the pointer. */
const SNAP_DISTANCE = 6;

export interface WavePoint {
  /** Pixels from the left end of the waves. */
  x: number;
  /** Null on the ruler, on pinned headers and below the last row. */
  row: number | null;
  /** Where a cursor gets placed. */
  time: number;
}

interface ShownWaves {
  rows: WaveRows;
  pinned: readonly PinnedGroup[];
  scrollTop: number;
  viewport: Viewport;
  width: number;
}

/** @param y from the top of the ruler. */
export function wavePointAt(
  { rows, pinned, scrollTop, viewport, width }: ShownWaves,
  x: number,
  y: number
): WavePoint {
  const isPinned = y < HEADER_HEIGHT + pinnedHeight(pinned);
  const row = isPinned ? null : rowAt(y, scrollTop, rows.count);
  const times = row === null ? undefined : rows.viewAt(row)?.data?.times;
  const snapped = times && snapToChange(times, viewport, width, x, SNAP_DISTANCE);
  return { x, row, time: snapped ?? xToTime(viewport, width, x) };
}
