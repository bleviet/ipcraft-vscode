/** Which clock the rows on show belong to. */

import type { WaveClockDomain, WaveTimescale } from '../../../shared/messages/waveform';
import type { LayoutColor } from '../../../shared/waveLayout';
import type { ClockColors } from './clockColors';
import type { RunClock } from './clockNames';
import type { ClockState } from './clockState';
import { chosenText, domainText } from './clockTexts';
import { NOT_IN_RUN, type RunHierarchy } from './nextRun';
import { entryKey, hasWave, type ListRow, type WaveSignal, type WaveSource } from './rowEntries';
import { getSignal } from './signalPages';

export interface ClockFinder {
  /**
   * The clock that a wave belongs to; null when that is uncertain or it has none, and undefined
   * until the host has said it, or in a run without any clock.
   */
  clockOf: (source: WaveSource) => RunClock | null | undefined;
  /** Says the same in words; undefined until it is known. */
  textOf: (source: WaveSource, timescale: WaveTimescale) => string | undefined;
}

/** The signals on show with the data of each stream, whose clock the rows below them have too. */
function dataSignals(rows: readonly ListRow[]): ReadonlyMap<number, WaveSignal> {
  const signals = new Map<number, WaveSignal>();
  for (const { entry } of rows) {
    if (entry.kind === 'signal' && entry.source) {
      signals.set(entry.source.stream, entry);
    }
  }
  return signals;
}

/** What the user has chosen goes first. A chosen clock that the run does not have is no choice. */
export function createClockFinder(
  { vars }: RunHierarchy,
  { clocks = [], domains }: ClockState,
  rows: readonly ListRow[]
): ClockFinder {
  const byPath = new Map(clocks.map((clock) => [clock.path, clock]));
  const dataOf = dataSignals(rows);
  const signalOf = (source: WaveSource): WaveSignal | undefined =>
    source.kind === 'signal' ? source : dataOf.get(source.stream);
  const chosenFor = ({ clock }: WaveSignal): RunClock | undefined =>
    clock === undefined ? undefined : byPath.get(clock);
  const domainOf = ({ varIndex }: WaveSignal): WaveClockDomain | undefined =>
    clocks.length === 0 ? undefined : getSignal(domains, vars[varIndex].signalId);

  return {
    clockOf: (source) => {
      const signal = signalOf(source);
      const chosen = signal && chosenFor(signal);
      const domain = signal && domainOf(signal);
      if (chosen || !domain) {
        return chosen;
      }
      return domain.kind === 'sure' || domain.kind === 'clock' ? clocks[domain.clock] : null;
    },
    textOf: (source, timescale) => {
      const signal = signalOf(source);
      const chosen = signal && chosenFor(signal);
      const domain = signal && domainOf(signal);
      if (chosen) {
        return chosenText(chosen, timescale);
      }
      return domain && domainText(domain, clocks, timescale);
    },
  };
}

export interface ShownClocks {
  /** The keys of the rows of each clock. Clocks and rows are in the order of the rows. */
  rowKeys: ReadonlyMap<RunClock, readonly number[]>;
  /** The host has not said it for all rows. */
  isMissing: boolean;
}

export function findShownClocks(
  rows: readonly ListRow[],
  { vars }: RunHierarchy,
  { clockOf }: ClockFinder
): ShownClocks {
  const rowKeys = new Map<RunClock, number[]>();
  let isMissing = false;
  for (const { entry } of rows) {
    if (!hasWave(entry)) {
      continue;
    }
    const clock = clockOf(entry);
    if (clock) {
      const keys = rowKeys.get(clock);
      if (keys) {
        keys.push(entryKey(entry));
      } else {
        rowKeys.set(clock, [entryKey(entry)]);
      }
    } else if (clock === undefined && entry.kind === 'signal') {
      isMissing ||= vars[entry.varIndex].signalId !== NOT_IN_RUN;
    }
  }
  return { rowKeys, isMissing };
}

/** What the clocks add to the rows. */
export interface RowClocks {
  /** Undefined until the clock is known. */
  colorOf: (source: WaveSource) => LayoutColor | undefined;
  /** Said below the name; undefined until it is known. */
  textOf: (source: WaveSource) => string | undefined;
}

export function createRowClocks(
  { clockOf, textOf }: ClockFinder,
  colors: ClockColors,
  timescale: WaveTimescale
): RowClocks {
  return {
    colorOf: (source) => {
      const clock = clockOf(source);
      return clock === undefined ? undefined : ((clock && colors.get(clock.varIndex)) ?? 'gray');
    },
    textOf: (source) => textOf(source, timescale),
  };
}
