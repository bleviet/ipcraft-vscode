import { useEffect, type RefObject } from 'react';

/**
 * Gives the focus back to the element that had it last, when a list or dialog of VS Code closes.
 * The page then has the focus, but no element in it: the browser takes it from the element when it
 * goes to another frame, always before the window here gets it again. `fallback` gets the focus
 * when that element is gone.
 */
export function useReturningFocus(fallback: RefObject<HTMLElement | null>): void {
  useEffect(() => {
    let last: HTMLElement | null = null;
    let isPressed = false;
    const hasNone = (): boolean => document.activeElement === document.body;

    const onFocusIn = ({ target }: FocusEvent): void => {
      last = target instanceof HTMLElement ? target : null;
    };
    const onFocus = (event: FocusEvent): void => {
      // A click that comes back decides itself what gets the focus.
      if (event.target === window && last && !isPressed && hasNone()) {
        last.focus({ preventScroll: true });
        if (hasNone()) {
          fallback.current?.focus({ preventScroll: true });
        }
      }
    };
    const onPointerDown = (): void => {
      isPressed = true;
    };
    const onPointerEnd = (): void => {
      isPressed = false;
    };
    document.addEventListener('focusin', onFocusIn);
    window.addEventListener('focus', onFocus);
    // The end of a press can go elsewhere with the focus.
    window.addEventListener('blur', onPointerEnd);
    window.addEventListener('pointerdown', onPointerDown, true);
    window.addEventListener('pointerup', onPointerEnd, true);
    window.addEventListener('pointercancel', onPointerEnd, true);
    return () => {
      document.removeEventListener('focusin', onFocusIn);
      window.removeEventListener('focus', onFocus);
      window.removeEventListener('blur', onPointerEnd);
      window.removeEventListener('pointerdown', onPointerDown, true);
      window.removeEventListener('pointerup', onPointerEnd, true);
      window.removeEventListener('pointercancel', onPointerEnd, true);
    };
  }, [fallback]);
}
