import { useCallback } from 'react';
import type { WaveHierarchy } from '../../../shared/messages/waveform';
import type { ListRow } from '../logic/rowEntries';
import type { RowRange } from '../logic/rowGeometry';
import { useRowsInView } from './useRowsInView';

/** Loads signals when their rows come into view, those of a frame in one request. */
export function useSignalsInView(
  rows: readonly ListRow[],
  hierarchy: WaveHierarchy,
  requestSignals: (signalIds: number[]) => void
): (range: RowRange) => void {
  const load = useCallback(
    (inView: readonly ListRow[]) =>
      requestSignals(
        inView.flatMap(({ entry }) =>
          entry.kind === 'signal' ? hierarchy.vars[entry.varIndex].signalId : []
        )
      ),
    [hierarchy, requestSignals]
  );
  return useRowsInView(rows, load);
}
