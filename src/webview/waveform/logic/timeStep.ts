/** How long a time step is: as the file says, or as the user says when the file does not. */

import type { WaveTimescale } from '../../../shared/messages/waveform';
import { LAYOUT_TIME_UNITS, type LayoutTimeUnit } from '../../../shared/waveLayout';
import { formatTime } from './timeFormat';
import type { WaveRun } from './waveRun';

const TIMESCALES: Record<LayoutTimeUnit, WaveTimescale> = {
  fs: { factor: 1, exponent: -15 },
  ps: { factor: 1, exponent: -12 },
  ns: { factor: 1, exponent: -9 },
  us: { factor: 1, exponent: -6 },
  ms: { factor: 1, exponent: -3 },
};

/** The time scale of all times on show. `chosen` counts only when the file does not name its own. */
export function shownTimescale(
  { timescale, isTimescaleAssumed }: Pick<WaveRun, 'timescale' | 'isTimescaleAssumed'>,
  chosen: LayoutTimeUnit | undefined
): WaveTimescale {
  return isTimescaleAssumed && chosen ? TIMESCALES[chosen] : timescale;
}

/** The unit whose steps have this length. */
export function timeUnitOf({ factor, exponent }: WaveTimescale): LayoutTimeUnit | undefined {
  return LAYOUT_TIME_UNITS.find((unit) => factor === 1 && TIMESCALES[unit].exponent === exponent);
}

export const timeStepLabel = (unit: LayoutTimeUnit): string => formatTime(1, TIMESCALES[unit]);
