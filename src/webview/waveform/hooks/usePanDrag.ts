import { useRef } from 'react';
import type { Viewport } from '../logic/viewport';
import type { WaveView } from '../WaveView';

interface PanDragOptions {
  view: WaveView;
  /** The mouse button that drags: 0 is the primary one, 1 the middle one. */
  button: 0 | 1;
  /** By how many time steps the range moves when the pointer moves one pixel to the right. */
  stepsPerPixel: (viewport: Viewport) => number;
  /** The button went down. What it changes applies before the drag starts. */
  onPress: (event: React.PointerEvent<HTMLElement>) => void;
}

interface PanDrag {
  /** Pointer position and visible range at the press. Every move starts from them again. */
  x: number;
  origin: Viewport;
  /** Pointer position and visible range after the last move. */
  lastX: number;
  shown: Viewport;
}

interface PanDragHandlers {
  onPointerDown: (event: React.PointerEvent<HTMLElement>) => void;
  onPointerMove: (event: React.PointerEvent<HTMLElement>) => void;
  onLostPointerCapture: (event: React.PointerEvent<HTMLElement>) => void;
  onMouseDown: (event: React.MouseEvent<HTMLElement>) => void;
  onMouseUp: (event: React.MouseEvent<HTMLElement>) => void;
}

/** Bits of `PointerEvent.buttons`. */
const BUTTON_BITS = { 0: 1, 1: 4 } as const;

/**
 * Pans by dragging, also outside the element. The element has the attribute `data-panning`
 * meanwhile. The range at the press decides, so a drag beyond an end of the file does not move
 * the waves away from the pointer.
 */
export function usePanDrag({
  view,
  button,
  stepsPerPixel,
  onPress,
}: PanDragOptions): PanDragHandlers {
  const drag = useRef<PanDrag | null>(null);

  const end = (element: HTMLElement): void => {
    drag.current = null;
    element.removeAttribute('data-panning');
  };

  // Keeps the focus, and prevents the automatic scrolling and the paste of the middle button.
  const preventDefault = (event: React.MouseEvent): void => {
    if (event.button === button) {
      event.preventDefault();
    }
  };

  return {
    onPointerDown: (event) => {
      if (event.button !== button) {
        return;
      }
      event.currentTarget.setPointerCapture(event.pointerId);
      event.currentTarget.setAttribute('data-panning', '');
      onPress(event);
      const { viewport } = view;
      drag.current = { x: event.clientX, origin: viewport, lastX: event.clientX, shown: viewport };
    },
    onPointerMove: (event) => {
      const current = drag.current;
      if (!current) {
        return;
      }
      if ((event.buttons & BUTTON_BITS[button]) === 0) {
        // Released while another button is down, which sends no `pointerup`.
        end(event.currentTarget);
        return;
      }
      if (view.viewport !== current.shown) {
        // Zoomed during the drag: go on from there.
        current.x = current.lastX;
        current.origin = view.viewport;
      }
      const pixels = event.clientX - current.x;
      view.panFrom(current.origin, pixels * stepsPerPixel(current.origin));
      current.lastX = event.clientX;
      current.shown = view.viewport;
    },
    onLostPointerCapture: (event) => end(event.currentTarget),
    onMouseDown: preventDefault,
    onMouseUp: preventDefault,
  };
}
