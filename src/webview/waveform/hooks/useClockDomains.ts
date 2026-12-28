import { useMemo, useState } from 'react';
import type { WaveTimescale } from '../../../shared/messages/waveform';
import type { LayoutColor } from '../../../shared/waveLayout';
import { assignColors, giveColor, NO_COLORS } from '../logic/clockColors';
import {
  createClockFinder,
  createRowClocks,
  findShownClocks,
  type RowClocks,
} from '../logic/clockDomains';
import type { RunClock } from '../logic/clockNames';
import { clockNotice } from '../logic/clockTexts';
import type { RowRange } from '../logic/rowGeometry';
import { useClockRequests, type ClockRequestsOptions } from './useClockRequests';

/** A clock of the rows on show. */
export interface ShownClock {
  clock: RunClock;
  /** Absent for those that find no color any more. */
  color?: LayoutColor;
  /** The keys of its rows, from the first one on. */
  keys: readonly number[];
}

/** What the page shows while waves have the colors of their clocks. */
export interface ClockDomains {
  /** All of the run; none until they are known. */
  clocks: readonly RunClock[];
  /** Those with rows on show, in the order of the rows. */
  shown: readonly ShownClock[];
  rowClocks: RowClocks;
  /** The clock of a wave, if it is known. */
  clockOf: ReturnType<typeof createClockFinder>['clockOf'];
  notice: string;
  /** Gives a clock a color, if need be that of another one. */
  onGiveColor: (clock: RunClock) => void;
}

interface ClockDomainsOptions extends ClockRequestsOptions {
  timescale: WaveTimescale;
}

/** The clocks of the rows on show and their colors; null while the user has not asked for them. */
export function useClockDomains(options: ClockDomainsOptions): {
  domains: ClockDomains | null;
  showClocks: (range: RowRange) => void;
} {
  const { isOn, hierarchy, clocks, supply, rows, timescale } = options;
  const showClocks = useClockRequests(options);
  const [knownColors, setColors] = useState(NO_COLORS);

  const found = useMemo(() => {
    if (!isOn) {
      return null;
    }
    const finder = createClockFinder(hierarchy, clocks, rows);
    return { finder, ...findShownClocks(rows, hierarchy, finder) };
  }, [isOn, hierarchy, clocks, rows]);
  const withRows = useMemo(
    () => (found ? [...found.rowKeys.keys()].map(({ varIndex }) => varIndex) : []),
    [found]
  );
  const colors = assignColors(knownColors, withRows);
  if (colors !== knownColors) {
    // During rendering, so that no row shows without the color that it is to have.
    setColors(colors);
  }

  const domains = useMemo((): ClockDomains | null => {
    if (!found) {
      return null;
    }
    const { finder, rowKeys, isMissing } = found;
    return {
      clocks: clocks.clocks ?? [],
      shown: [...rowKeys].map(([clock, keys]) => ({
        ...{ clock, keys },
        color: colors.get(clock.varIndex),
      })),
      rowClocks: createRowClocks(finder, colors, timescale),
      clockOf: finder.clockOf,
      notice: clockNotice(clocks, supply, { isMissing, hasRows: rows.length > 0 }),
      onGiveColor: ({ varIndex }) => setColors((before) => giveColor(before, varIndex, withRows)),
    };
  }, [found, withRows, colors, clocks, supply, rows, timescale]);

  return { domains, showClocks };
}
