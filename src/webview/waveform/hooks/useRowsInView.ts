import { useCallback, useEffect, useRef } from 'react';
import type { ListRow } from '../logic/rowEntries';
import type { RowRange } from '../logic/rowGeometry';

/**
 * Calls `load` with the rows that come into view. The returned function takes the range in view;
 * each animation frame loads the rows of the last range. It changes with `rows` and `load`, and
 * must then be called again.
 */
export function useRowsInView(
  rows: readonly ListRow[],
  load: (rows: readonly ListRow[]) => void
): (range: RowRange) => void {
  const latest = useRef<() => void>(() => undefined);
  const frame = useRef<number | null>(null);

  useEffect(
    () => () => {
      if (frame.current !== null) {
        cancelAnimationFrame(frame.current);
        frame.current = null;
      }
    },
    []
  );

  return useCallback(
    ({ first, end }) => {
      latest.current = () => load(rows.slice(first, end));
      frame.current ??= requestAnimationFrame(() => {
        frame.current = null;
        latest.current();
      });
    },
    [rows, load]
  );
}
