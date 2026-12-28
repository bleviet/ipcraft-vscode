import React, {
  useCallback,
  useImperativeHandle,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { flushSync } from 'react-dom';
import type { WaveTimescale } from '../../../shared/messages/waveform';
import type { MenuPosition } from '../../shared/hooks/useClampedMenuPosition';
import { useHeldScroll } from '../hooks/useHeldScroll';
import type { ClockDomains } from '../hooks/useClockDomains';
import type { StreamChoices } from '../hooks/usePacketStreams';
import { useRowLabels } from '../hooks/useRowLabels';
import { useWaveDrag, type PressSignals } from '../hooks/useWaveDrag';
import { useWaveWheel } from '../hooks/useWaveWheel';
import { MIN_COLUMN_WIDTH, type ColumnWidths } from '../logic/columnWidths';
import type { Place } from '../logic/moveEntries';
import type { RunHierarchy } from '../logic/nextRun';
import { movedText } from '../logic/movedText';
import { createPinnedGroups, NO_PINNED_GROUPS, rowsInView } from '../logic/pinnedGroups';
import {
  HEADER_HEIGHT,
  nameIndent,
  ROW_HEIGHT,
  scrollToRow,
  type RowRange,
} from '../logic/rowGeometry';
import { activeEntry, type RowList, type RowListAction } from '../logic/rowList';
import { isLabelsKey, isMenuKey, waveKeyAction, type WaveAction } from '../logic/waveKeys';
import type { WavePoint } from '../logic/wavePoint';
import type { WaveRows } from '../logic/waveRows';
import type { WaveView } from '../WaveView';
import { ClockMenu } from './ClockMenu';
import { ColumnResizer } from './ColumnResizer';
import { DragLabel, DropLine, DropTarget } from './RowDragMarks';
import { RowLabels } from './RowLabels';
import { RowMenu } from './RowMenu';
import { TimeSlider } from './TimeSlider';
import { WavePane } from './WavePane';
import { WavesMenu } from './WavesMenu';
import { WaveTable } from './WaveTable';

const MAX_COLUMN_WIDTH = 800;
/** Distance of a menu opened by a key from the left end of its row. */
const MENU_INDENT = 24;

interface WaveAreaProps {
  gridRef: React.RefObject<HTMLDivElement>;
  view: WaveView;
  list: RowList;
  /** What to show of the rows of `list`. */
  rows: WaveRows;
  /** What the user can pick for the stream of the active row, if it has one. */
  choices: StreamChoices | null;
  /** Null while waves have no colors of clocks. */
  domains: ClockDomains | null;
  hierarchy: RunHierarchy;
  timescale: WaveTimescale;
  /** The widths the columns start with; resizing by the user takes over. */
  initialWidths: ColumnWidths;
  /** Shows in the place of the waves while there are no rows. */
  emptyWaves: React.ReactNode;
  /** Tells the runs of the file apart. */
  runId: number;
  /** Gets what the panel calls when a button goes down on an entry, which can be dragged here. */
  pressSignalsRef: React.Ref<PressSignals>;
  /** Signals of the panel were dropped. */
  onDropSignals: (varIndices: readonly number[], place: Place) => void;
  dispatch: (action: RowListAction) => void;
  onAction: (action: WaveAction) => void;
  /** The rows in view changed. */
  onView: (range: RowRange) => void;
}

/** The name, value and wave columns in one vertical scroll, the slider below, and their keys. */
export function WaveArea({
  gridRef,
  view,
  list,
  rows,
  choices,
  domains,
  hierarchy,
  timescale,
  initialWidths,
  emptyWaves,
  runId,
  pressSignalsRef,
  onDropSignals,
  dispatch,
  onAction,
  onView,
}: WaveAreaProps) {
  const areaRef = useRef<HTMLDivElement>(null);
  const scrollerRef = useRef<HTMLDivElement>(null);
  const paneRef = useRef<HTMLDivElement>(null);
  const [nameWidth, setNameWidth] = useState(initialWidths.name);
  const [valueWidth, setValueWidth] = useState(initialWidths.value);
  const [menu, setMenu] = useState<MenuPosition | null>(null);
  const [wavesMenu, setWavesMenu] = useState<{ at: MenuPosition; point: WavePoint } | null>(null);
  const [clockMenu, setClockMenu] = useState<MenuPosition | null>(null);
  const [moved, setMoved] = useState('');
  const { renaming, reveal } = list;
  const latest = useRef({ list, rows });
  latest.current = { list, rows };
  const groups = useMemo(() => createPinnedGroups(list.rows), [list.rows]);

  useLayoutEffect(() => {
    const scroller = scrollerRef.current;
    if (scroller && reveal.first !== -1) {
      const viewHeight = scroller.clientHeight - HEADER_HEIGHT;
      const { first, last } = reveal;
      const scrollTo = (from: number, row: number, end: number): number =>
        scrollToRow(row, from, viewHeight, ROW_HEIGHT, end, groups.coverAbove(row, viewHeight));
      const top = scrollTo(scroller.scrollTop, first, last);
      // The headers above the active row may leave it no place.
      scroller.scrollTop = scrollTo(top, rows.active, rows.active);
    }
  }, [reveal]);

  useWaveWheel({ areaRef, scrollerRef, paneRef, view });

  const focusGrid = useCallback(() => gridRef.current?.focus({ preventScroll: true }), [gridRef]);
  const openMenu = useCallback((x: number, y: number) => setMenu({ x, y }), []);
  const closeMenu = useCallback(() => setMenu(null), []);
  const closeClockMenu = useCallback(() => setClockMenu(null), []);
  const closeWavesMenu = useCallback(() => setWavesMenu(null), []);

  const labels = useRowLabels({
    gridRef,
    scrollerRef,
    changedRows: list.changedRows,
    onPick: (key) => dispatch({ type: 'select', key }),
  });

  const drag = useWaveDrag({ gridRef, scrollerRef, list, runId, dispatch, onDropSignals });
  // The drag is here, so that the panel and the toolbar do not render with each move of it.
  useImperativeHandle(pressSignalsRef, () => drag.onPressSignals, [drag.onPressSignals]);

  // Nothing may cover the places to drop at.
  const pinnedGroups = drag.shown ? NO_PINNED_GROUPS : groups;
  useHeldScroll(scrollerRef, list, pinnedGroups);

  const findRowsInView = (): number[] => {
    const { scrollTop, clientHeight } = scrollerRef.current!;
    return rowsInView(groups, scrollTop, clientHeight - HEADER_HEIGHT, rows.count);
  };

  const showLabels = (): void =>
    labels.show(
      findRowsInView().map((index) => {
        return { key: list.keys[index], index, nameStart: nameIndent(rows.rowAt(index).depth) };
      })
    );

  /** Opens the menu below the active row, which it scrolls into view first. */
  const openMenuAtActiveRow = (): void => {
    flushSync(() => dispatch({ type: 'reveal' }));
    const scroller = scrollerRef.current!;
    const { left, top } = scroller.getBoundingClientRect();
    const bottom = HEADER_HEIGHT + (rows.active + 1) * ROW_HEIGHT - scroller.scrollTop;
    setMenu({ x: left + MENU_INDENT, y: top + bottom });
  };

  /** Moves the selected rows and tells assistive technology where they are now. */
  const moveSelected = (action: WaveAction): void => {
    flushSync(() => {
      setMoved('');
      onAction(action);
    });
    const { list: next, rows: nextRows } = latest.current;
    if (next !== list) {
      setMoved(movedText(next, nextRows.nameOf));
    }
  };

  const onKeyDown = (event: React.KeyboardEvent<HTMLElement>): void => {
    // Keys typed into a name are no commands.
    if (event.target !== event.currentTarget) {
      return;
    }
    if (labels.takeKey(event)) {
      event.preventDefault();
      return;
    }
    if (isLabelsKey(event)) {
      event.preventDefault();
      showLabels();
      return;
    }
    if (isMenuKey(event)) {
      event.preventDefault();
      if (rows.active !== -1) {
        openMenuAtActiveRow();
      }
      return;
    }
    const action = waveKeyAction(event, activeEntry(list)?.kind);
    if (action?.type === 'moveRows') {
      event.preventDefault();
      moveSelected(action);
    } else if (action) {
      event.preventDefault();
      // The user must see what goes, or would not know that there is something to undo.
      const isUnseen = action.type === 'remove' && !findRowsInView().some(rows.isSelected);
      onAction(isUnseen ? { type: 'reveal' } : action);
    } else if (event.key === ' ') {
      // Held down: the browser would scroll the rows.
      event.preventDefault();
    }
  };

  const onPress = useCallback(
    (row: number | null) => {
      focusGrid();
      if (row !== null) {
        dispatch({ type: 'activate', key: list.keys[row] });
      }
    },
    [focusGrid, dispatch, list.keys]
  );

  /** The button that was used is often disabled then, and cannot keep the focus. */
  const onHeaderAction = (action: WaveAction): void => {
    onAction(action);
    focusGrid();
  };

  const openWavesMenu = (event: React.MouseEvent, point: WavePoint): void => {
    onPress(point.row);
    setWavesMenu({ at: { x: event.clientX, y: event.clientY }, point });
  };

  return (
    <>
      <div ref={areaRef} className="wave-area">
        <div ref={scrollerRef} className="wave-scroller">
          <div className="wave-columns" style={{ height: HEADER_HEIGHT + rows.count * ROW_HEIGHT }}>
            <DropTarget place={drag.shown?.place ?? null} width={nameWidth + valueWidth} />
            <WaveTable
              gridRef={gridRef}
              scrollerRef={scrollerRef}
              view={view}
              entries={list.entries}
              rows={rows}
              pinnedGroups={pinnedGroups}
              renaming={renaming === null ? -1 : list.keys.indexOf(renaming)}
              nameWidth={nameWidth}
              valueWidth={valueWidth}
              drag={drag.shown}
              dispatch={dispatch}
              onHeaderAction={onHeaderAction}
              onPress={drag.onPressRow}
              onView={onView}
              onMenu={openMenu}
              onRenameEnd={focusGrid}
              onKeyDown={onKeyDown}
            />
            <RowLabels shown={labels.shown} nameWidth={nameWidth} />
            <WavePane
              paneRef={paneRef}
              scrollerRef={scrollerRef}
              view={view}
              rows={rows}
              pinnedGroups={pinnedGroups}
              timescale={timescale}
              emptyWaves={emptyWaves}
              onPress={onPress}
              onGrab={focusGrid}
              onMenu={openWavesMenu}
            />
            <ColumnResizer
              label="Resize the name column"
              value={nameWidth}
              min={MIN_COLUMN_WIDTH}
              max={MAX_COLUMN_WIDTH}
              onChange={setNameWidth}
              style={{ left: nameWidth }}
            />
            <ColumnResizer
              label="Resize the value column"
              value={valueWidth}
              min={MIN_COLUMN_WIDTH}
              max={MAX_COLUMN_WIDTH}
              onChange={setValueWidth}
              style={{ left: `min(${nameWidth + valueWidth}px, 70%)` }}
            />
            <DropLine place={drag.shown?.place ?? null} count={rows.count} />
          </div>
        </div>
        <TimeSlider view={view} paneRef={paneRef} />
      </div>
      <div role="status" className="sr-only">
        {moved}
      </div>
      {drag.shown && <DragLabel drag={drag.shown} labelRef={drag.labelRef} nameOf={rows.nameOf} />}
      {menu && (
        <RowMenu
          list={list}
          choices={choices}
          onPickClock={domains?.clocks.length ? () => setClockMenu(menu) : undefined}
          position={menu}
          dispatch={dispatch}
          onClose={closeMenu}
        />
      )}
      {clockMenu && domains && (
        <ClockMenu
          list={list}
          domains={domains}
          hierarchy={hierarchy}
          timescale={timescale}
          position={clockMenu}
          dispatch={dispatch}
          onClose={closeClockMenu}
        />
      )}
      {wavesMenu && (
        <WavesMenu
          position={wavesMenu.at}
          point={wavesMenu.point}
          list={list}
          onAction={onAction}
          onClose={closeWavesMenu}
        />
      )}
    </>
  );
}
