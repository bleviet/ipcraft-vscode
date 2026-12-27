/** The rising and falling edges of signals of one bit. */

import type { WaveSignalData } from '../../../shared/messages/waveform';
import { changeIndexAt, firstChangeFrom } from './changes';

export type Edge = 'rising' | 'falling';

/** The values after an edge: a bit of a binary signal, or a character of a logic one. */
const LEVELS: Record<Edge, ReadonlySet<number>> = {
  rising: new Set([1, '1'.charCodeAt(0), 'h'.charCodeAt(0)]),
  falling: new Set([0, '0'.charCodeAt(0), 'l'.charCodeAt(0)]),
};

/**
 * Time of the nearest edge after (1) or before (-1) `time`; null when there is none, or when the
 * signal has more than one bit. The first value of a signal is no edge.
 */
export function findEdge(
  data: WaveSignalData,
  edge: Edge,
  time: number,
  direction: 1 | -1
): number | null {
  if ((data.kind !== 'binary' && data.kind !== 'logic') || data.width !== 1) {
    return null;
  }
  const { times, values } = data;
  const level = LEVELS[edge];
  let index =
    direction === 1
      ? Math.max(changeIndexAt(times, time) + 1, 1)
      : firstChangeFrom(times, time) - 1;
  for (; index >= 1 && index < times.length; index += direction) {
    if (level.has(values[index]) && !level.has(values[index - 1])) {
      return times[index];
    }
  }
  return null;
}
