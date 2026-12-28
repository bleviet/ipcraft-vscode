import { useLayoutEffect, useState, type RefObject } from 'react';
import { flushSync } from 'react-dom';

/** Calls `measure` now and whenever the scroller scrolls or changes its size. */
export function useScrollMeasure(
  scrollerRef: RefObject<HTMLElement | null>,
  measure: () => void
): void {
  const [isMounted, setIsMounted] = useState(false);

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
}
