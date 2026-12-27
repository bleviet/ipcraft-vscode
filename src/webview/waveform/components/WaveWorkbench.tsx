import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import type { WaveformToExtensionMessage } from '../../../shared/messages/waveform';
import { usePacketStreams } from '../hooks/usePacketStreams';
import { useRowList } from '../hooks/useRowList';
import { useSignalsInView } from '../hooks/useSignalsInView';
import { useTextUndo } from '../hooks/useTextUndo';
import { initialColumnWidths, MIN_TREE_WIDTH } from '../logic/columnWidths';
import { createGroupPlanner, findScopeInterfaces } from '../logic/groupPlan';
import type { OpenedMessage } from '../logic/messageState';
import { packetSources, type PacketState } from '../logic/packetState';
import { createPacketViewSource } from '../logic/packetView';
import type { WaveSource } from '../logic/rowEntries';
import type { RowRange } from '../logic/rowGeometry';
import { activeEntry, canGroup, hasSelectedGroup, selectedRadix } from '../logic/rowList';
import { createRowViewSource, jumpTimes, type RowView } from '../logic/rowView';
import type { SignalPages } from '../logic/signalPages';
import { buildSignalTree } from '../logic/signalTree';
import { findStreams } from '../logic/streams';
import { historyKeyAction, isSelectAll, type WaveAction } from '../logic/waveKeys';
import { createWaveRows } from '../logic/waveRows';
import { WaveView } from '../WaveView';
import { ColumnResizer } from './ColumnResizer';
import { CursorReadout } from './CursorReadout';
import { SignalPanel } from './SignalPanel';
import { WaveArea } from './WaveArea';
import { WaveToolbar } from './WaveToolbar';

const MAX_TREE_WIDTH = 800;
const ZOOM_STEP = 2;
const PAN_STEP = 0.1;

interface WaveWorkbenchProps {
  file: OpenedMessage;
  signals: SignalPages;
  problem?: string;
  packets: PacketState;
  requestSignals: (signalIds: number[]) => void;
  send: (message: WaveformToExtensionMessage) => void;
}

export function WaveWorkbench({
  file,
  signals,
  packets,
  problem,
  requestSignals,
  send,
}: WaveWorkbenchProps) {
  const { hierarchy, timescale, endTime } = file;
  const tree = useMemo(() => buildSignalTree(hierarchy), [hierarchy]);
  const interfaces = useMemo(() => findScopeInterfaces(tree), [tree]);
  const planGroups = useMemo(() => createGroupPlanner(tree, interfaces), [tree, interfaces]);
  const [view] = useState(() => new WaveView(endTime, flushSync));
  const streams = useMemo(() => findStreams(tree, interfaces), [tree, interfaces]);
  const { formats } = packets;
  const sources = useMemo(() => packetSources(streams, formats), [streams, formats]);
  const { list, canUndo, canRedo, dispatch } = useRowList(sources);
  const [initialWidths] = useState(() => initialColumnWidths(window.innerWidth));
  const [treeWidth, setTreeWidth] = useState(initialWidths.tree);
  const gridRef = useRef<HTMLDivElement>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  const toolbarRef = useRef<HTMLDivElement>(null);

  const hasProblem = problem !== undefined;
  const { stateOf, showPackets, choicesFor } = usePacketStreams({
    tree,
    streams,
    packets,
    hasEnded: hasProblem,
    rows: list.rows,
    send,
  });

  const viewOfSignal = useMemo(() => createRowViewSource(hierarchy), [hierarchy]);
  const [viewOfPacketRow] = useState(createPacketViewSource);
  const rows = useMemo(() => {
    const viewOf = (source: WaveSource): RowView =>
      source.kind === 'signal'
        ? viewOfSignal(source, signals, hasProblem)
        : viewOfPacketRow(source, stateOf(source.stream));
    return createWaveRows(list, viewOf);
  }, [list, viewOfSignal, viewOfPacketRow, signals, stateOf, hasProblem]);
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

  const focusSearch = useCallback(() => {
    searchRef.current?.focus();
    searchRef.current?.select();
  }, []);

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
        radix={radix}
        canJump={activeView !== null}
        canUndo={canUndo}
        canRedo={canRedo}
        canGroup={canGroup(list)}
        canUngroup={hasSelectedGroup(list)}
        onAction={runAction}
        onRadixChange={(next) => dispatch({ type: 'setRadix', radix: next })}
      />
      {hasProblem && (
        <div role="alert" className="wave-problem">
          <span aria-hidden="true" className="codicon codicon-error wave-error-icon" />
          {problem}
        </div>
      )}
      <div className="wave-body">
        <SignalPanel
          tree={tree}
          searchRef={searchRef}
          width={treeWidth}
          onAdd={(varIndices) => {
            acceptName();
            dispatch({ type: 'add', request: planGroups(varIndices) });
            // After a click on a button nothing may have the focus; then the keys go to the waves.
            if (document.activeElement === document.body) {
              gridRef.current?.focus({ preventScroll: true });
            }
          }}
          onLeave={() => gridRef.current?.focus()}
        />
        <ColumnResizer
          label="Resize the signal tree"
          value={treeWidth}
          min={MIN_TREE_WIDTH}
          max={MAX_TREE_WIDTH}
          onChange={setTreeWidth}
        />
        <div className="wave-main">
          <WaveArea
            gridRef={gridRef}
            view={view}
            list={list}
            rows={rows}
            choicesFor={choicesFor}
            timescale={timescale}
            initialWidths={initialWidths}
            dispatch={dispatch}
            onAction={runAction}
            onView={showRows}
          />
          <CursorReadout view={view} timescale={timescale} />
        </div>
      </div>
    </div>
  );
}
