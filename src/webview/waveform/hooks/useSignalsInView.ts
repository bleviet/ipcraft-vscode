import { useCallback } from 'react';
import { NOT_IN_RUN, type RunHierarchy } from '../logic/nextRun';
import type { ListRow } from '../logic/rowEntries';
import type { RowRange } from '../logic/rowGeometry';
import { useRowsInView } from './useRowsInView';

/** Loads signals when their rows come into view, those of a frame in one request. */
export function useSignalsInView(
  rows: readonly ListRow[],
  hierarchy: RunHierarchy,
  requestSignals: (signalIds: number[]) => void
): (range: RowRange) => void {
  const load = useCallback(
    (inView: readonly ListRow[]) =>
      requestSignals(
        inView
          .flatMap(({ entry }) =>
            entry.kind === 'signal' ? hierarchy.vars[entry.varIndex].signalId : []
          )
          .filter((signalId) => signalId !== NOT_IN_RUN)
      ),
    [hierarchy, requestSignals]
  );
  return useRowsInView(rows, load);
}
