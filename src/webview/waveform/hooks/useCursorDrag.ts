import { useRef } from 'react';
import type { WavePoint } from '../logic/wavePoint';
import type { WaveView, CursorIndex } from '../WaveView';

interface CursorDragOptions {
  view: WaveView;
  /** What the pointer is over. */
  pointOf: (event: React.MouseEvent<HTMLElement>) => WavePoint;
  /** The primary button went down, on a row or (null) beside them. */
  onPress: (row: number | null) => void;
}

interface CursorDragHandlers {
  onPointerDown: (event: React.PointerEvent<HTMLElement>) => void;
  onPointerMove: (event: React.PointerEvent<HTMLElement>) => void;
  onLostPointerCapture: () => void;
}

/** On macOS, Ctrl and a click open the context menu. */
const opensMenu = ({ ctrlKey }: React.PointerEvent): boolean =>
  ctrlKey && navigator.platform.startsWith('Mac');

/** Places a cursor by click or drag: the active one, or with Shift the other one. */
export function useCursorDrag({ view, pointOf, onPress }: CursorDragOptions): CursorDragHandlers {
  const dragged = useRef<CursorIndex | null>(null);

  return {
    onPointerDown: (event) => {
      if (event.button !== 0 || opensMenu(event)) {
        return;
      }
      // Keeps the browser from moving focus, which `onPress` decides.
      event.preventDefault();
      event.currentTarget.setPointerCapture(event.pointerId);
      const { row, time } = pointOf(event);
      onPress(row);
      const { active } = view.cursors;
      const other: CursorIndex = active === 0 ? 1 : 0;
      dragged.current = event.shiftKey ? other : active;
      view.placeCursor(dragged.current, time);
    },
    onPointerMove: (event) => {
      if ((event.buttons & 1) === 0) {
        // Released while another button is down, which sends no `pointerup`.
        dragged.current = null;
      }
      if (dragged.current !== null) {
        view.placeCursor(dragged.current, pointOf(event).time);
      }
    },
    onLostPointerCapture: () => {
      dragged.current = null;
    },
  };
}
