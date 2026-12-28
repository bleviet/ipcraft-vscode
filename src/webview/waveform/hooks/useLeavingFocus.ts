import { useLayoutEffect, useRef, type RefObject } from 'react';

/** Calls `onLeave` when an element goes away while it, or something in it, has the focus. */
export function useLeavingFocus(ref: RefObject<HTMLElement | null>, onLeave?: () => void): void {
  const leave = useRef(onLeave);
  leave.current = onLeave;
  useLayoutEffect(() => {
    const element = ref.current;
    // Runs while the element is still in the page.
    return () => {
      if (element?.contains(document.activeElement)) {
        leave.current?.();
      }
    };
  }, [ref]);
}
