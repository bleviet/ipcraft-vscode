import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import { usePacketStreams } from '../hooks/usePacketStreams';
import { useReturningFocus } from '../hooks/useReturningFocus';
import { useRowList } from '../hooks/useRowList';
import { useSaveLayout } from '../hooks/useSaveLayout';
import { useShowLayout } from '../hooks/useShowLayout';
import { useSignalsInView } from '../hooks/useSignalsInView';
import { useTextUndo } from '../hooks/useTextUndo';
import type { PressSignals } from '../hooks/useWaveDrag';
import type { LayoutRequest, RunRequest } from '../hooks/useWaveformHost';
import { initialColumnWidths, MIN_TREE_WIDTH } from '../logic/columnWidths';
import { createGroupPlanner } from '../logic/groupPlan';
import type { OpenedState } from '../logic/messageState';
import { packetSources } from '../logic/packetState';
import { createPacketViewSource } from '../logic/packetView';
import type { WaveSource } from '../logic/rowEntries';
import type { RowRange } from '../logic/rowGeometry';
import { activeEntry, canGroup, hasSelectedGroup, selectedRadix } from '../logic/rowList';
import { createRowViewSource, jumpTimes, type RowView } from '../logic/rowView';
import { stepRatio } from '../logic/timeFormat';
import { shownTimescale } from '../logic/timeStep';
import { historyKeyAction, isSelectAll, type WaveAction } from '../logic/waveKeys';
import { createWaveRows } from '../logic/waveRows';
import { WaveView } from '../WaveView';
import { ColumnResizer } from './ColumnResizer';
import { FileBar } from './FileBar';
import { SignalPanel } from './SignalPanel';
import { WaveArea } from './WaveArea';
import { WaveFooter } from './WaveFooter';
import { WaveToolbar } from './WaveToolbar';

const MAX_TREE_WIDTH = 800;
const ZOOM_STEP = 2;
const PAN_STEP = 0.1;

interface WaveWorkbenchProps {
  state: OpenedState;
  requestSignals: (signalIds: number[]) => void;
  send: (request: RunRequest) => void;
  sendLayoutRequest: (request: LayoutRequest) => void;
  onReload: () => void;
}

export function WaveWorkbench({
  state,
  requestSignals,
  send,
  sendLayoutRequest,
  onReload,
}: WaveWorkbenchProps) {
  const { run, signals, packets, supply, layout, timeUnit, notice, reload } = state;
  const { tree, interfaces, streams } = run;
  const timescale = shownTimescale(run, timeUnit);
  const { hierarchy } = tree;
  const planGroups = useMemo(() => createGroupPlanner(tree, interfaces), [tree, interfaces]);
  const [view] = useState(() => new WaveView(run.endTime, flushSync));
  const { formats } = packets;
  const sources = useMemo(() => packetSources(streams, formats), [streams, formats]);
  const { list, load, canUndo, canRedo, dispatch } = useRowList(sources, layout);
  useShowLayout(load, layout, sendLayoutRequest);
  const [initialWidths] = useState(() => initialColumnWidths(window.innerWidth));
  const [treeWidth, setTreeWidth] = useState(initialWidths.tree);
  const [isPanelShown, setIsPanelShown] = useState(true);
  const panelRef = useRef<HTMLDivElement>(null);
  const gridRef = useRef<HTMLDivElement>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  const toolbarRef = useRef<HTMLDivElement>(null);
  const pressSignalsRef = useRef<PressSignals>(null);

  const { stateOf, showPackets, choicesFor } = usePacketStreams({
    tree,
    streams,
    packets,
    supply,
    rows: list.rows,
    onPickFormat: () => dispatch({ type: 'pickFormat' }),
    send,
  });

  const viewOfSignal = useMemo(() => createRowViewSource(hierarchy), [hierarchy]);
  const [viewOfPacketRow] = useState(createPacketViewSource);
  const rows = useMemo(() => {
    const viewOf = (source: WaveSource): RowView =>
      source.kind === 'signal'
        ? viewOfSignal(source, signals, supply)
        : viewOfPacketRow(source, stateOf(source.stream));
    return createWaveRows(list, viewOf);
  }, [list, viewOfSignal, viewOfPacketRow, signals, stateOf, supply]);
  const activeView = rows.active === -1 ? null : rows.viewAt(rows.active);
  const radix = useMemo(() => selectedRadix(list), [list]);
  const showSignals = useSignalsInView(list.rows, hierarchy, requestSignals);
  const showRows = useCallback(
    (range: RowRange) => {
      showSignals(range);
      showPackets(range);
    },
    [showSignals, showPackets]
  );

  useEffect(() => () => view.dispose(), [view]);

  const shownRun = useRef(run);
  useLayoutEffect(() => {
    // A layout can add signals to the run on show.
    if (shownRun.current.id !== run.id) {
      // The choice now is for both: a new one alone does not move the view.
      const before = shownTimescale(shownRun.current, timeUnit);
      view.changeRun(run.endTime, stepRatio(before, timescale));
      shownRun.current = run;
    }
  }, [view, run, timeUnit, timescale]);

  const focusSearch = useCallback(() => {
    // Nothing in a hidden panel takes the focus.
    flushSync(() => setIsPanelShown(true));
    searchRef.current?.focus();
    searchRef.current?.select();
  }, []);

  useReturningFocus(gridRef);
  useTextUndo();
  // Unlike the other keys, Ctrl+F works everywhere, as in the other viewers. Ctrl+A belongs to
  // the lists and the text inputs; elsewhere it must not select the text of the page. Undo is for
  // the rows, also with none to undo: the browser's own would change the search text. In a text
  // input `useTextUndo` keeps it from coming here.
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent): void => {
      const historyAction = historyKeyAction(event);
      const isFind = (event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'f';
      if (isFind && !event.shiftKey && !event.altKey) {
        event.preventDefault();
        focusSearch();
      } else if (historyAction) {
        event.preventDefault();
        dispatch(historyAction);
      } else if (isSelectAll(event) && !(event.target instanceof HTMLInputElement)) {
        event.preventDefault();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [focusSearch, dispatch]);

  /**
   * The buttons do not take the focus, so a name can still be edited when one is pressed. Moving
   * the focus out of its input accepts the name.
   */
  const acceptName = (): void => {
    if (list.renaming !== null) {
      gridRef.current?.focus({ preventScroll: true });
    }
  };

  const togglePanel = (): void => {
    const { activeElement } = document;
    // After a list of VS Code no element may have the focus, also when one in the panel had it.
    if (
      isPanelShown &&
      (activeElement === document.body || panelRef.current?.contains(activeElement))
    ) {
      gridRef.current?.focus({ preventScroll: true });
    }
    setIsPanelShown(!isPanelShown);
  };

  const { entries } = list;
  const saveLayout = useSaveLayout({
    ...{ hierarchy, entries, load, acceptName },
    send: sendLayoutRequest,
  });

  const runAction = (action: WaveAction): void => {
    acceptName();
    switch (action.type) {
      case 'zoomIn':
        return view.zoom(ZOOM_STEP);
      case 'zoomOut':
        return view.zoom(1 / ZOOM_STEP);
      case 'zoomInAtCursor':
        return view.zoomAtCursor(ZOOM_STEP);
      case 'fit':
        return view.fit();
      case 'pan':
        return view.panByFraction(action.direction * PAN_STEP);
      case 'panToEnd':
        return view.panToEnd(action.direction);
      case 'jump': {
        const times = activeView && jumpTimes(activeView);
        return times ? view.jump(times, action.direction) : undefined;
      }
      case 'jumpToEdge': {
        const data = activeView?.data;
        // A field has beats, not edges.
        return data && data.kind !== 'beats'
          ? view.jumpToEdge(data, action.edge, action.direction)
          : undefined;
      }
      case 'activateCursor':
        return view.activateCursor(action.cursor);
      case 'search':
        return focusSearch();
      case 'togglePanel':
        return togglePanel();
      case 'pickPacketFormat': {
        const choices = choicesFor(activeEntry(list));
        return choices?.needsClock && choices.pickClock
          ? choices.pickClock()
          : choices?.pickFormat();
      }
      case 'leave':
        return toolbarRef.current?.querySelector('button')?.focus();
      default:
        return dispatch(action);
    }
  };

  return (
    <div className="wave-workbench">
      <WaveToolbar
        toolbarRef={toolbarRef}
        view={view}
        isPanelShown={isPanelShown}
        radix={radix}
        canJump={activeView !== null}
        canUndo={canUndo}
        canRedo={canRedo}
        canGroup={canGroup(list)}
        canUngroup={hasSelectedGroup(list)}
        onAction={runAction}
        onRadixChange={(next) => dispatch({ type: 'setRadix', radix: next })}
        onSaveLayout={() => saveLayout(false)}
        onLoadLayout={() => {
          acceptName();
          sendLayoutRequest({ type: 'loadLayout' });
        }}
        onReload={onReload}
      />
      <FileBar
        notice={notice}
        reload={reload}
        onReload={onReload}
        onLeave={() => gridRef.current?.focus({ preventScroll: true })}
      />
      <div className="wave-body">
        <div ref={panelRef} className="wave-panel" data-hidden={!isPanelShown}>
          <SignalPanel
            tree={tree}
            searchRef={searchRef}
            width={treeWidth}
            waveEntries={isPanelShown ? entries : null}
            onAdd={(varIndices) => {
              acceptName();
              dispatch({ type: 'add', request: planGroups(varIndices) });
              // After a click on a button nothing may have the focus; then the keys go to the waves.
              if (document.activeElement === document.body) {
                gridRef.current?.focus({ preventScroll: true });
              }
            }}
            onPressEntry={(event, start) => pressSignalsRef.current?.(event, start)}
            onLeave={() => gridRef.current?.focus()}
            onHide={togglePanel}
          />
          <ColumnResizer
            label="Resize the signal tree"
            value={treeWidth}
            min={MIN_TREE_WIDTH}
            max={MAX_TREE_WIDTH}
            onChange={setTreeWidth}
          />
        </div>
        <div className="wave-main">
          <WaveArea
            gridRef={gridRef}
            view={view}
            list={list}
            rows={rows}
            choicesFor={choicesFor}
            timescale={timescale}
            initialWidths={initialWidths}
            isPanelShown={isPanelShown}
            runId={run.id}
            pressSignalsRef={pressSignalsRef}
            onDropSignals={(varIndices, place) => {
              const request = planGroups(varIndices);
              dispatch({ type: 'addAt', request, vars: hierarchy.vars, place });
              gridRef.current?.focus({ preventScroll: true });
            }}
            dispatch={dispatch}
            onAction={runAction}
            onView={showRows}
          />
          <WaveFooter
            view={view}
            timescale={timescale}
            isTimescaleAssumed={run.isTimescaleAssumed}
            isChosen={timeUnit !== undefined}
            onChoose={(unit) => sendLayoutRequest({ type: 'chooseTimeUnit', unit })}
            onLeave={() => gridRef.current?.focus({ preventScroll: true })}
          />
        </div>
      </div>
    </div>
  );
}
