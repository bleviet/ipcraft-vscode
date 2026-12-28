import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import { useClockDomains } from '../hooks/useClockDomains';
import { usePacketStreams } from '../hooks/usePacketStreams';
import { useReturningFocus } from '../hooks/useReturningFocus';
import { useRowList } from '../hooks/useRowList';
import { useSaveLayout } from '../hooks/useSaveLayout';
import { useShowLayout } from '../hooks/useShowLayout';
import { useSignalsInView } from '../hooks/useSignalsInView';
import { useTextUndo } from '../hooks/useTextUndo';
import { useViewerKeys } from '../hooks/useViewerKeys';
import { useWaveActions } from '../hooks/useWaveActions';
import type { PressSignals } from '../hooks/useWaveDrag';
import type { LayoutRequest, RunRequest } from '../hooks/useWaveformHost';
import { collapsibleEntries } from '../logic/collapseRows';
import { initialColumnWidths, MIN_TREE_WIDTH } from '../logic/columnWidths';
import { createGroupPlanner } from '../logic/groupPlan';
import type { OpenedState } from '../logic/messageState';
import { packetSources } from '../logic/packetState';
import { createPacketViewSource } from '../logic/packetView';
import { hasWave, type WaveSource } from '../logic/rowEntries';
import type { RowRange } from '../logic/rowGeometry';
import { activeEntry, canGroup, hasSelectedGroup } from '../logic/rowList';
import { selectedRadix } from '../logic/rowRadix';
import { canHaveValues, createRowViewSource, edgeSignal, type RowView } from '../logic/rowView';
import { stepRatio } from '../logic/timeFormat';
import { shownTimescale } from '../logic/timeStep';
import { createWaveRows } from '../logic/waveRows';
import { WaveView } from '../WaveView';
import { ClockBar } from './ClockBar';
import { ColumnResizer } from './ColumnResizer';
import { EmptyWaves } from './EmptyWaves';
import { FileBar } from './FileBar';
import { KeysDialog } from './KeysDialog';
import { SignalPanel } from './SignalPanel';
import { WaveArea } from './WaveArea';
import { WaveFooter } from './WaveFooter';
import { WaveToolbar } from './WaveToolbar';

const MAX_TREE_WIDTH = 800;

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
  const { clocks, isClockDomainsShown } = state;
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
  const [isHelpOpen, setIsHelpOpen] = useState(false);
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

  const { domains, showClocks } = useClockDomains({
    ...{ isOn: isClockDomainsShown, runId: run.id, hierarchy, clocks, supply, timescale, send },
    rows: list.rows,
  });

  const viewOfSignal = useMemo(() => createRowViewSource(hierarchy), [hierarchy]);
  const [viewOfPacketRow] = useState(createPacketViewSource);
  const rows = useMemo(() => {
    const viewOf = (source: WaveSource): RowView =>
      source.kind === 'signal'
        ? viewOfSignal(source, signals, supply)
        : viewOfPacketRow(source, stateOf(source.stream));
    return createWaveRows(list, viewOf, domains?.rowClocks);
  }, [list, viewOfSignal, viewOfPacketRow, signals, stateOf, supply, domains]);
  const active = activeEntry(list);
  const activeView = rows.active === -1 ? null : rows.viewAt(rows.active);
  const choices = choicesFor(active);
  const radix = useMemo(() => selectedRadix(list), [list]);
  const showSignals = useSignalsInView(list.rows, hierarchy, requestSignals);
  const showRows = useCallback(
    (range: RowRange) => {
      showSignals(range);
      showPackets(range);
      // The last one: finding the clocks takes the host longer.
      showClocks(range);
    },
    [showSignals, showPackets, showClocks]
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

  const loadLayout = (): void => {
    acceptName();
    sendLayoutRequest({ type: 'loadLayout' });
  };

  const { runAction, hint } = useWaveActions({
    ...{ view, toolbarRef, activeView, choices, dispatch, acceptName, focusSearch, togglePanel },
    activeKey: list.selection.active,
    canCollapse: () => collapsibleEntries(entries, list.selection.keys).length > 0,
    toggleClocks: () => sendLayoutRequest({ type: 'toggleClockDomains' }),
    showKeys: () => setIsHelpOpen(true),
  });
  const closeHelp = (): void => setIsHelpOpen(false);
  useViewerKeys({
    ...{ isHelpOpen, focusSearch, dispatch },
    toggleHelp: () => (isHelpOpen ? closeHelp() : runAction({ type: 'showKeys' })),
  });
  const focusGrid = (): void => gridRef.current?.focus({ preventScroll: true });

  return (
    <div className="wave-workbench">
      <WaveToolbar
        toolbarRef={toolbarRef}
        view={view}
        isPanelShown={isPanelShown}
        radix={radix}
        canJump={activeView !== null && canHaveValues(activeView)}
        canJumpToEdge={activeView !== null && edgeSignal(activeView) !== undefined}
        canPickFormat={choices !== null}
        isClockDomainsShown={isClockDomainsShown}
        canUndo={canUndo}
        canRedo={canRedo}
        canGroup={canGroup(list)}
        canUngroup={hasSelectedGroup(list)}
        onAction={runAction}
        onSaveLayout={saveLayout}
        onLoadLayout={loadLayout}
        onReload={onReload}
      />
      {domains && (
        <ClockBar
          domains={domains}
          timescale={timescale}
          active={active && hasWave(active) ? active : null}
          onAction={runAction}
          onLeave={focusGrid}
        />
      )}
      <FileBar notice={notice} reload={reload} onReload={onReload} onLeave={focusGrid} />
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
            choices={choices}
            domains={domains}
            hierarchy={hierarchy}
            timescale={timescale}
            initialWidths={initialWidths}
            emptyWaves={
              <EmptyWaves
                isPanelShown={isPanelShown}
                onAction={runAction}
                onLoadLayout={loadLayout}
                onLeave={focusGrid}
              />
            }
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
            hint={hint}
            timescale={timescale}
            onAction={runAction}
            isTimescaleAssumed={run.isTimescaleAssumed}
            isChosen={timeUnit !== undefined}
            onChoose={(unit) => sendLayoutRequest({ type: 'chooseTimeUnit', unit })}
            onLeave={focusGrid}
          />
        </div>
      </div>
      {isHelpOpen && <KeysDialog onClose={closeHelp} onLeave={focusGrid} />}
    </div>
  );
}
