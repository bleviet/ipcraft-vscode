import { useRef, type RefObject } from 'react';
import type { WaveView, CursorIndex } from '../WaveView';
import { snapToChange } from '../logic/changes';
import { rowAt } from '../logic/rowGeometry';
import { xToTime } from '../logic/viewport';
import type { WaveRows } from '../logic/waveRows';

/** Pixels within which a cursor snaps to a change of the row under the pointer. */
const SNAP_DISTANCE = 6;

interface CursorDragOptions {
  view: WaveView;
  rows: WaveRows;
  scrollerRef: RefObject<HTMLElement | null>;
  /** The primary button went down, on a row or (null) beside them. */
  onPress: (row: number | null) => void;
}

interface CursorDragHandlers {
  onPointerDown: (event: React.PointerEvent<HTMLElement>) => void;
  onPointerMove: (event: React.PointerEvent<HTMLElement>) => void;
  onLostPointerCapture: () => void;
}

/** Places a cursor by click or drag: the active one, or with Shift the other one. */
export function useCursorDrag({
  view,
  rows,
  scrollerRef,
  onPress,
}: CursorDragOptions): CursorDragHandlers {
  const dragged = useRef<CursorIndex | null>(null);

  const rowUnder = (event: React.PointerEvent<HTMLElement>): number | null => {
    const y = event.clientY - event.currentTarget.getBoundingClientRect().top;
    return rowAt(y, scrollerRef.current?.scrollTop ?? 0, rows.count);
  };

  const place = (event: React.PointerEvent<HTMLElement>, cursor: CursorIndex): void => {
    const { viewport, width } = view;
    const x = event.clientX - event.currentTarget.getBoundingClientRect().left;
    const row = rowUnder(event);
    const times = row === null ? undefined : rows.viewAt(row)?.data?.times;
    const snapped = times && snapToChange(times, viewport, width, x, SNAP_DISTANCE);
    view.placeCursor(cursor, snapped ?? xToTime(viewport, width, x));
  };

  return {
    onPointerDown: (event) => {
      if (event.button !== 0) {
        return;
      }
      // Keeps the browser from moving focus, which `onPress` decides.
      event.preventDefault();
      event.currentTarget.setPointerCapture(event.pointerId);
      onPress(rowUnder(event));
      const { active } = view.cursors;
      const other: CursorIndex = active === 0 ? 1 : 0;
      dragged.current = event.shiftKey ? other : active;
      place(event, dragged.current);
    },
    onPointerMove: (event) => {
      if ((event.buttons & 1) === 0) {
        // Released while another button is down, which sends no `pointerup`.
        dragged.current = null;
      }
      if (dragged.current !== null) {
        place(event, dragged.current);
      }
    },
    onLostPointerCapture: () => {
      dragged.current = null;
    },
  };
}
