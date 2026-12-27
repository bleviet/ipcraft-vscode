import { useCallback, useLayoutEffect, useState, type RefObject } from 'react';
import { flushSync } from 'react-dom';
import { visibleRows, type RowRange } from '../logic/rowGeometry';

/** Rows kept above and below the visible ones. */
const OVERSCAN = 4;

/** The rows of a scrolled list that need rendering; follows scrolling and resizing. */
export function useVisibleRows(
  scrollerRef: RefObject<HTMLElement | null>,
  rowHeight: number,
  count: number
): RowRange {
  const [range, setRange] = useState<RowRange>({ first: 0, end: 0 });
  const [isMounted, setIsMounted] = useState(false);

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

  useLayoutEffect(() => {
    const scroller = scrollerRef.current;
    if (!scroller) {
      // A list inside the scroller has its effects first. React renders again before the frame.
      setIsMounted(true);
      return;
    }
    measure();
    // Rendered at once: the scrolled rows show in the same frame as the scroll position.
    const onScroll = (): void => flushSync(measure);
    const observer = new ResizeObserver(measure);
    observer.observe(scroller);
    scroller.addEventListener('scroll', onScroll, { passive: true });
    return () => {
      observer.disconnect();
      scroller.removeEventListener('scroll', onScroll);
    };
  }, [scrollerRef, measure, isMounted]);

  return range;
}
