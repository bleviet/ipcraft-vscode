import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type RefObject,
} from 'react';
import {
  createRowMoves,
  createSignalPlaces,
  isInOnlyGroup,
  type DropPlace,
  type RowMoves,
} from '../logic/dropPlace';
import type { Place } from '../logic/moveEntries';
import { HEADER_HEIGHT } from '../logic/rowGeometry';
import type { RowList, RowListAction } from '../logic/rowList';
import { useEdgeScroll } from './useEdgeScroll';
import { canDrag, usePointerDrag, type Point } from './usePointerDrag';

/** Signals of the panel. */
export interface DraggedSignals {
  varIndices: readonly number[];
  /** Says what they are. */
  label: string;
}

/** Rows by their keys, which they keep while others come and go, or signals of the panel. */
type Dragged = { kind: 'rows'; keys: ReadonlySet<number> } | ({ kind: 'signals' } & DraggedSignals);

/** What shows during a drag. */
export interface ShownDrag {
  /** The dragged rows; null for signals of the panel. */
  moves: RowMoves | null;
  /** Says what the signals of the panel are. */
  label?: string;
  /** Null where a release changes nothing. */
  place: DropPlace | null;
}

/** An entry of the panel was pressed. `start` gives what a drag of it takes. */
export type PressSignals = (event: React.PointerEvent, start: () => DraggedSignals | null) => void;

interface WaveDragOptions {
  /** Holds the rows. */
  gridRef: RefObject<HTMLElement | null>;
  scrollerRef: RefObject<HTMLElement | null>;
  list: RowList;
  /** Tells the runs of the file apart. The signals of the panel are those of one run. */
  runId: number;
  dispatch: (action: RowListAction) => void;
  onDropSignals: (varIndices: readonly number[], place: Place) => void;
}

interface WaveDrag {
  /** Null while nothing is dragged. */
  shown: ShownDrag | null;
  /** For the element that follows the pointer. */
  labelRef: RefObject<HTMLDivElement>;
  /** A button went down on a row. */
  onPressRow: (event: React.PointerEvent, key: number) => void;
  onPressSignals: PressSignals;
}

const isSamePlace = (a: DropPlace | null, b: DropPlace | null): boolean =>
  a?.parent === b?.parent && a?.before === b?.before && a?.line === b?.line;

/**
 * Drags rows of the waves to another place, or signals of the panel into the waves. Pressing a row
 * also selects it.
 */
export function useWaveDrag({
  gridRef,
  scrollerRef,
  list,
  runId,
  dispatch,
  onDropSignals,
}: WaveDragOptions): WaveDrag {
  const [dragged, setDragged] = useState<Dragged | null>(null);
  const [place, setPlace] = useState<DropPlace | null>(null);
  const moves = useMemo(
    () => (dragged?.kind === 'rows' ? createRowMoves(list, dragged.keys) : null),
    [list, dragged]
  );
  const places = useMemo(
    () => (dragged?.kind === 'signals' ? createSignalPlaces(list) : moves),
    [list, dragged, moves]
  );
  const labelRef = useRef<HTMLDivElement>(null);
  const at = useRef<Point>({ x: 0, y: 0 });
  /** The last press was on an entry of the panel. */
  const isOfPanel = useRef(false);
  const latest = useRef({ list, dragged, places, onDropSignals });
  latest.current = { list, dragged, places, onDropSignals };
  const { scrollAt, stop } = useEdgeScroll(scrollerRef);

  /** The place under the pointer; for rows the nearest one in view. */
  const findPlace = useCallback(
    ({ x, y }: Point): DropPlace | null => {
      const [grid, scroller] = [gridRef.current, scrollerRef.current];
      const { dragged: source, places: now } = latest.current;
      if (!grid || !scroller || !source || !now) {
        return null;
      }
      const area = scroller.getBoundingClientRect();
      const isInside = x >= area.left && x < area.right && y >= area.top && y < area.bottom;
      if (source.kind === 'signals' && !isInside) {
        stop();
        return null;
      }
      const top = y - area.top - HEADER_HEIGHT;
      scrollAt(top);
      const inView = Math.max(0, Math.min(top, scroller.clientHeight - HEADER_HEIGHT - 1));
      const left = x - grid.getBoundingClientRect().left;
      return now.placeAt(left, inView + scroller.scrollTop);
    },
    [gridRef, scrollerRef, scrollAt, stop]
  );

  const update = useCallback((): void => {
    const { x, y } = at.current;
    if (labelRef.current) {
      labelRef.current.style.transform = `translate(${x}px, ${y}px)`;
    }
    const next = findPlace(at.current);
    setPlace((before) => (isSamePlace(before, next) ? before : next));
  }, [findPlace]);

  const drop = useCallback((): void => {
    const { dragged: source, onDropSignals: dropSignals } = latest.current;
    const target = findPlace(at.current);
    if (!source || !target) {
      return;
    }
    if (source.kind === 'rows') {
      dispatch({ type: 'drop', keys: source.keys, place: target });
    } else {
      dropSignals(source.varIndices, target);
    }
  }, [dispatch, findPlace]);

  const end = useCallback((): void => {
    stop();
    setDragged(null);
    setPlace(null);
  }, [stop]);

  const { isDragging, onPress, cancel } = usePointerDrag({
    at,
    captureRef: gridRef,
    onMove: update,
    onDrop: drop,
    onEnd: end,
  });

  const onPressRow = useCallback(
    (event: React.PointerEvent, key: number): void => {
      if (event.button !== 0) {
        return;
      }
      const { shiftKey, ctrlKey, metaKey } = event;
      // The arrow of a row has a click of its own.
      const isDraggable = canDrag(event) && !(event.target as Element).closest('.wave-twistie');
      const isPlain = !shiftKey && !ctrlKey && !metaKey;
      const isSelected = (): boolean => latest.current.list.selection.keys.has(key);
      /** Maybe with others, which stay selected until it is clear what comes. */
      const isHeld = isDraggable && isPlain && isSelected();
      dispatch(
        isHeld
          ? { type: 'activate', key }
          : { type: 'click', key, modifiers: { shiftKey, ctrlKey, metaKey } }
      );
      if (!isDraggable) {
        return;
      }
      isOfPanel.current = false;
      onPress(event, {
        start: () => {
          const { list: rows } = latest.current;
          if (!isSelected()) {
            // The press has deselected it.
            return false;
          }
          const isAlone = isInOnlyGroup(rows, key);
          if (isAlone) {
            dispatch({ type: 'select', key });
          }
          setDragged({ kind: 'rows', keys: isAlone ? new Set([key]) : rows.selection.keys });
          return true;
        },
        click: () => {
          if (isHeld && isSelected()) {
            dispatch({ type: 'select', key });
          }
        },
      });
    },
    [dispatch, onPress]
  );

  const onPressSignals = useCallback<PressSignals>(
    (event, start) => {
      isOfPanel.current = true;
      onPress(event, {
        start: () => {
          const signals = start();
          setDragged(signals && { kind: 'signals', ...signals });
          return signals !== null;
        },
      });
    },
    [onPress]
  );

  useLayoutEffect(() => {
    if (moves?.moved.length === 0) {
      cancel();
    } else if (places) {
      update();
    }
  }, [moves, places, cancel, update]);

  useLayoutEffect(() => {
    if (isOfPanel.current) {
      cancel();
    }
  }, [runId, cancel]);

  useLayoutEffect(() => {
    const scroller = scrollerRef.current;
    if (!isDragging || !scroller) {
      return;
    }
    scroller.addEventListener('scroll', update, { passive: true });
    return () => scroller.removeEventListener('scroll', update);
  }, [isDragging, scrollerRef, update]);

  // The scrolling must not outlive the page.
  useEffect(() => stop, [stop]);

  const label = dragged?.kind === 'signals' ? dragged.label : undefined;
  const shown = useMemo(() => places && { moves, label, place }, [places, moves, label, place]);
  return { shown, labelRef, onPressRow, onPressSignals };
}
