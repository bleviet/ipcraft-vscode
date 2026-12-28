import { useCallback, useMemo } from 'react';
import type { ClockState } from '../logic/clockState';
import { NOT_IN_RUN, type RunHierarchy } from '../logic/nextRun';
import type { ListRow } from '../logic/rowEntries';
import type { RowRange } from '../logic/rowGeometry';
import type { Supply } from '../logic/supply';
import { useRowsInView } from './useRowsInView';
import type { RunRequest } from './useWaveformHost';

const BLOCK_SIZE = 2000;

export interface ClockRequestsOptions {
  isOn: boolean;
  runId: number;
  hierarchy: RunHierarchy;
  clocks: ClockState;
  supply: Supply;
  rows: readonly ListRow[];
  send: (request: RunRequest) => void;
}

/**
 * Asks for the clocks of all rows on show, each signal once per run. The next block waits for the
 * answer to the one before, so that waves load in between. The returned function takes the rows
 * in view, which come first. It asks in the next frame, as those for the waves do: the host answers
 * in the order of the requests, so call it after them.
 */
export function useClockRequests({
  isOn,
  runId,
  hierarchy,
  clocks,
  supply,
  rows,
  send,
}: ClockRequestsOptions): (range: RowRange) => void {
  const asked = useMemo(
    () => ({
      signals: new Set<number>(),
      /** The state when the last request was made. An answer gives another one. */
      waiting: null as ClockState | null,
      /** The rows whose signals are all asked for. */
      rows: null as readonly ListRow[] | null,
    }),
    [runId]
  );

  const ask = useCallback(
    (inView: readonly ListRow[]): void => {
      if (!isOn || supply !== 'open' || asked.waiting === clocks || asked.rows === rows) {
        return;
      }
      const block = new Set<number>();
      const collect = (some: readonly ListRow[]): void => {
        for (const { entry } of some) {
          if (block.size === BLOCK_SIZE) {
            return;
          }
          const signalId = entry.kind === 'signal' ? hierarchy.vars[entry.varIndex].signalId : null;
          if (signalId !== null && signalId !== NOT_IN_RUN && !asked.signals.has(signalId)) {
            block.add(signalId);
          }
        }
      };
      collect(inView);
      collect(rows);
      if (block.size < BLOCK_SIZE) {
        asked.rows = rows;
      }
      if (block.size > 0 || !clocks.clocks) {
        block.forEach((signalId) => asked.signals.add(signalId));
        asked.waiting = clocks;
        send({ type: 'loadClockDomains', signalIds: [...block] });
      }
    },
    [isOn, supply, asked, clocks, hierarchy, rows, send]
  );
  return useRowsInView(rows, ask);
}
