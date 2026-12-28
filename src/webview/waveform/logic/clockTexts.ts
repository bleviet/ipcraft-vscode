/** What the viewer says about clocks. */

import type { WaveClockDomain, WaveTimescale } from '../../../shared/messages/waveform';
import type { RunClock } from './clockNames';
import type { ClockState } from './clockState';
import type { Supply } from './supply';
import { formatFrequency } from './timeFormat';

const DIGITS = 4;
/**
 * With fewer, no clock is worth naming when it is not sure. With as many, even a clock that shares
 * half of its edges is ruled out, so that another one fits too.
 */
const ENOUGH_CHANGES = 7;

export const clockFrequency = ({ period }: RunClock, timescale: WaveTimescale): string =>
  formatFrequency(period, timescale, DIGITS);

/** `98%`; all and none only when it is so. */
export function percentText(part: number, all: number): string {
  const percent = Math.round((100 * part) / all);
  if (part === all || part === 0) {
    return `${percent}%`;
  }
  return `${Math.min(Math.max(percent, 1), 99)}%`;
}

const withFrequency = (clock: RunClock, timescale: WaveTimescale): string =>
  `Clock: ${clock.name}, ${clockFrequency(clock, timescale)}`;

export const chosenText = (clock: RunClock, timescale: WaveTimescale): string =>
  `${withFrequency(clock, timescale)}, chosen by you`;

export function domainText(
  domain: WaveClockDomain,
  clocks: readonly RunClock[],
  timescale: WaveTimescale
): string {
  switch (domain.kind) {
    case 'clock': {
      const clock = clocks[domain.clock];
      const relation =
        clock.signalId === domain.signalId ? 'this signal' : 'of which this is a copy';
      return `${withFrequency(clock, timescale)}, ${relation}`;
    }
    case 'sure': {
      const { hits, changes, edge } = domain;
      const share = `${percentText(hits, changes)} of changes on its ${edgesOf(edge)}`;
      return `${withFrequency(clocks[domain.clock], timescale)}, ${share}`;
    }
    case 'unsure': {
      const { changes } = domain;
      return changes < ENOUGH_CHANGES
        ? `Clock: unclear, only ${changes} ${changes === 1 ? 'change' : 'changes'} to judge by`
        : `Clock: perhaps ${clocks[domain.clock].name}, other clocks fit too`;
    }
    case 'mixed':
      return 'Clock: several, no single clock fits';
    case 'none':
      return 'Clock: none found, changes are not on clock edges';
    case 'constant':
      return 'Clock: unknown, no changes';
  }
}

const edgesOf = (edge: 'rising' | 'falling' | 'both'): string =>
  edge === 'both' ? 'edges' : `${edge} edges`;

/** What the clock bar says beside the clocks; empty when they speak for themselves. */
export function clockNotice(
  { clocks, isIncomplete }: ClockState,
  supply: Supply,
  { isMissing, hasRows }: { isMissing: boolean; hasRows: boolean }
): string {
  if (!clocks) {
    return supply === 'open' ? 'Looking for clocks…' : 'Reload to see the clocks';
  }
  if (clocks.length === 0) {
    return 'No clock found';
  }
  if (supply !== 'open' && isMissing) {
    return 'Reload to see all clocks';
  }
  if (isIncomplete) {
    return 'Not all possible clocks were compared';
  }
  return hasRows ? '' : 'Add signals to see their clocks';
}
