import { useCallback, useRef, type RefObject } from 'react';
import { edgeScrollSpeed, HEADER_HEIGHT } from '../logic/rowGeometry';

/** Longest time in seconds that one step makes up for. */
const MAX_STEP = 0.1;

interface EdgeScroll {
  /** The pointer is at `y`, measured from the top of the first row in view. */
  scrollAt: (y: number) => void;
  stop: () => void;
}

/** Scrolls the rows while a drag is near their upper or lower edge. */
export function useEdgeScroll(scrollerRef: RefObject<HTMLElement | null>): EdgeScroll {
  const pointerY = useRef(0);
  const frame = useRef<number | null>(null);

  const scrollAt = useCallback(
    (y: number): void => {
      pointerY.current = y;
      const speedNow = (): number => {
        const viewHeight = (scrollerRef.current?.clientHeight ?? 0) - HEADER_HEIGHT;
        return edgeScrollSpeed(pointerY.current, viewHeight);
      };
      if (frame.current !== null || speedNow() === 0) {
        return;
      }
      let last: number | undefined;
      const step = (time: number): void => {
        frame.current = null;
        const scroller = scrollerRef.current;
        const speed = speedNow();
        if (!scroller || speed === 0) {
          return;
        }
        const { scrollTop } = scroller;
        if (last !== undefined) {
          const pixels = speed * Math.min((time - last) / 1000, MAX_STEP);
          // The position can be one of whole pixels.
          scroller.scrollTop += Math.sign(speed) * Math.max(1, Math.round(Math.abs(pixels)));
        }
        if (last === undefined || scroller.scrollTop !== scrollTop) {
          frame.current = requestAnimationFrame(step);
        }
        last = time;
      };
      frame.current = requestAnimationFrame(step);
    },
    [scrollerRef]
  );

  const stop = useCallback((): void => {
    if (frame.current !== null) {
      cancelAnimationFrame(frame.current);
      frame.current = null;
    }
  }, []);

  return { scrollAt, stop };
}
