import { useCallback, useState, type RefObject } from 'react';
import { visibleRows, type RowRange } from '../logic/rowGeometry';
import { useScrollMeasure } from './useScrollMeasure';

/** Rows kept above and below the visible ones. */
const OVERSCAN = 4;

/** The rows of a scrolled list that need rendering; follows scrolling and resizing. */
export function useVisibleRows(
  scrollerRef: RefObject<HTMLElement | null>,
  rowHeight: number,
  count: number
): RowRange {
  const [range, setRange] = useState<RowRange>({ first: 0, end: 0 });

  const measure = useCallback(() => {
    const scroller = scrollerRef.current;
    if (scroller) {
      const { scrollTop, clientHeight } = scroller;
      const next = visibleRows(scrollTop, clientHeight, rowHeight, count, OVERSCAN);
      setRange((previous) =>
        previous.first === next.first && previous.end === next.end ? previous : next
      );
    }
  }, [scrollerRef, rowHeight, count]);

  useScrollMeasure(scrollerRef, measure);
  return range;
}
