/** What the host has said about the clocks of a run. */

import type { WaveClockDomain, WaveformToWebviewMessage } from '../../../shared/messages/waveform';
import { readClocks, type RunClock } from './clockNames';
import type { RunHierarchy } from './nextRun';
import { withSignals, type SignalPages } from './signalPages';

export interface ClockState {
  /** Absent until the first answer. */
  clocks?: readonly RunClock[];
  /** The file has more clocks than can be compared. */
  /** Not all possible clocks were compared: too many, or none has the name of a clock. */
  isIncomplete: boolean;
  /** A domain names its clock by the index into `clocks`. */
  domains: SignalPages<WaveClockDomain>;
}

export const NO_CLOCKS: ClockState = { isIncomplete: false, domains: [] };

type DomainsMessage = Extract<WaveformToWebviewMessage, { type: 'clockDomains' }>;

/** Each answer gives a new state, also one that says nothing new. */
export function withDomains(
  state: ClockState,
  { clocks, domains, isIncomplete }: DomainsMessage,
  hierarchy: RunHierarchy
): ClockState {
  return {
    // The same in all answers, so the rows and colors that depend on them stay.
    clocks: state.clocks ?? readClocks(hierarchy, clocks),
    isIncomplete: isIncomplete === true,
    domains: withSignals(state.domains, domains),
  };
}
