import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type RefObject,
} from 'react';
import { flushSync } from 'react-dom';
import { createRowMoves, isInOnlyGroup, type DropPlace, type RowMoves } from '../logic/dropPlace';
import { HEADER_HEIGHT } from '../logic/rowGeometry';
import type { RowList, RowListAction } from '../logic/rowList';
import { useEdgeScroll } from './useEdgeScroll';

/** Pixels that the pointer moves before a press is no click any more. */
const DRAG_DISTANCE = 4;

/** The primary button is down on a row. */
interface Press {
  key: number;
  pointerId: number;
  /** Where it went down, in client pixels. */
  from: { x: number; y: number };
  /** Where the pointer is now. */
  at: { x: number; y: number };
  /** The row was selected, maybe with others, which stay selected until it is clear what comes. */
  isHeld: boolean;
}

/** What shows during a drag. */
export interface ShownDrag {
  moves: RowMoves;
  /** Null where a release changes nothing. */
  place: DropPlace | null;
}

interface RowDragOptions {
  /** Holds the rows and gets the pointer: the pressed row can scroll out of the page. */
  gridRef: RefObject<HTMLElement | null>;
  scrollerRef: RefObject<HTMLElement | null>;
  list: RowList;
  dispatch: (action: RowListAction) => void;
}

interface RowDrag {
  /** Null while no rows are dragged. */
  shown: ShownDrag | null;
  /** For the element that follows the pointer. */
  labelRef: RefObject<HTMLDivElement>;
  /** A button went down on a row. */
  onPress: (event: React.PointerEvent, key: number) => void;
}

const isSamePlace = (a: DropPlace | null, b: DropPlace | null): boolean =>
  a?.parent === b?.parent && a?.before === b?.before && a?.line === b?.line;

/** Selects rows by pressing them, and drags the selected ones to another place. */
export function useRowDrag({ gridRef, scrollerRef, list, dispatch }: RowDragOptions): RowDrag {
  /** The keys of the dragged rows, which they keep while others come and go. */
  const [keys, setKeys] = useState<ReadonlySet<number> | null>(null);
  const [place, setPlace] = useState<DropPlace | null>(null);
  const moves = useMemo(() => keys && createRowMoves(list, keys), [list, keys]);
  const labelRef = useRef<HTMLDivElement>(null);
  const press = useRef<Press | null>(null);
  const latest = useRef({ list, keys, moves });
  latest.current = { list, keys, moves };
  const { scrollAt, stop } = useEdgeScroll(scrollerRef);
  const isDragging = keys !== null;

  const onPress = useCallback(
    (event: React.PointerEvent, key: number): void => {
      if (event.button !== 0) {
        return;
      }
      const { shiftKey, ctrlKey, metaKey, pointerId, clientX: x, clientY: y } = event;
      // A touch scrolls, and the arrow of a row has a click of its own.
      const canDrag =
        event.pointerType !== 'touch' && !(event.target as Element).closest('.wave-twistie');
      const isPlain = !shiftKey && !ctrlKey && !metaKey;
      const isHeld = canDrag && isPlain && latest.current.list.selection.keys.has(key);
      dispatch(
        isHeld
          ? { type: 'activate', key }
          : { type: 'click', key, modifiers: { shiftKey, ctrlKey, metaKey } }
      );
      if (canDrag) {
        press.current = { key, pointerId, from: { x, y }, at: { x, y }, isHeld };
      }
    },
    [dispatch]
  );

  const end = useCallback((): void => {
    const pointerId = press.current?.pointerId;
    press.current = null;
    if (latest.current.keys) {
      stop();
      setKeys(null);
      setPlace(null);
      if (pointerId !== undefined && gridRef.current?.hasPointerCapture(pointerId)) {
        gridRef.current.releasePointerCapture(pointerId);
      }
    }
  }, [gridRef, stop]);

  /** Shows and gives the place under the pointer, or the nearest one in view. */
  const update = useCallback((): DropPlace | null => {
    const [grid, scroller, current] = [gridRef.current, scrollerRef.current, press.current];
    const { moves: now } = latest.current;
    if (!grid || !scroller || !current || !now) {
      return null;
    }
    const { x, y } = current.at;
    if (labelRef.current) {
      labelRef.current.style.transform = `translate(${x}px, ${y}px)`;
    }
    const top = y - scroller.getBoundingClientRect().top - HEADER_HEIGHT;
    scrollAt(top);
    const inView = Math.max(0, Math.min(top, scroller.clientHeight - HEADER_HEIGHT - 1));
    const left = x - grid.getBoundingClientRect().left;
    const next = now.placeAt(left, inView + scroller.scrollTop);
    setPlace((before) => (isSamePlace(before, next) ? before : next));
    return next;
  }, [gridRef, scrollerRef, scrollAt]);

  useLayoutEffect(() => {
    if (moves?.moved.length === 0) {
      end();
    } else {
      update();
    }
  }, [moves, end, update]);

  useEffect(() => {
    const onMove = (event: PointerEvent): void => {
      const current = press.current;
      if (event.pointerId !== current?.pointerId) {
        return;
      }
      if ((event.buttons & 1) === 0) {
        // Released where no `pointerup` came from, or while another button is down.
        end();
        return;
      }
      current.at = { x: event.clientX, y: event.clientY };
      const { list: rows, keys: dragged } = latest.current;
      if (dragged) {
        update();
      } else if (
        Math.hypot(current.at.x - current.from.x, current.at.y - current.from.y) >= DRAG_DISTANCE
      ) {
        if (rows.selection.keys.has(current.key)) {
          gridRef.current?.setPointerCapture(current.pointerId);
          const isAlone = isInOnlyGroup(rows, current.key);
          flushSync(() => {
            if (isAlone) {
              dispatch({ type: 'select', key: current.key });
            }
            setKeys(isAlone ? new Set([current.key]) : rows.selection.keys);
          });
        } else {
          // The press has deselected it.
          end();
        }
      }
    };
    const onRelease = (event: PointerEvent): void => {
      const current = press.current;
      if (event.pointerId !== current?.pointerId) {
        return;
      }
      current.at = { x: event.clientX, y: event.clientY };
      const { list: rows, keys: dragged } = latest.current;
      const target = update();
      end();
      if (dragged && target) {
        dispatch({ type: 'drop', keys: dragged, place: target });
      } else if (!dragged && current.isHeld && rows.selection.keys.has(current.key)) {
        dispatch({ type: 'select', key: current.key });
      }
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onRelease);
    window.addEventListener('pointercancel', end);
    window.addEventListener('blur', end);
    // A press that opens the menu, as with Ctrl on macOS, is none that drags.
    window.addEventListener('contextmenu', end);
    return () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onRelease);
      window.removeEventListener('pointercancel', end);
      window.removeEventListener('blur', end);
      window.removeEventListener('contextmenu', end);
      stop();
    };
  }, [gridRef, dispatch, end, update, stop]);

  useLayoutEffect(() => {
    const [grid, scroller] = [gridRef.current, scrollerRef.current];
    if (!isDragging || !grid || !scroller) {
      return;
    }
    const swallow = (event: Event): void => {
      event.preventDefault();
      event.stopImmediatePropagation();
    };
    const onKeyDown = (event: KeyboardEvent): void => {
      swallow(event);
      if (event.key === 'Escape') {
        end();
      }
    };
    const onWheel = (event: WheelEvent): void => {
      if (event.ctrlKey) {
        swallow(event);
      }
    };
    const onScroll = (): void => {
      update();
    };
    window.addEventListener('keydown', onKeyDown, true);
    window.addEventListener('contextmenu', swallow, true);
    window.addEventListener('wheel', onWheel, { capture: true, passive: false });
    scroller.addEventListener('scroll', onScroll, { passive: true });
    grid.addEventListener('lostpointercapture', end);
    return () => {
      window.removeEventListener('keydown', onKeyDown, true);
      window.removeEventListener('contextmenu', swallow, true);
      window.removeEventListener('wheel', onWheel, true);
      scroller.removeEventListener('scroll', onScroll);
      grid.removeEventListener('lostpointercapture', end);
    };
  }, [isDragging, gridRef, scrollerRef, end, update]);

  const shown = useMemo(() => moves && { moves, place }, [moves, place]);
  return { shown, labelRef, onPress };
}
