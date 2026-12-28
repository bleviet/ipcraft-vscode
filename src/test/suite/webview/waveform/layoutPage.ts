import type {
  WaveformToWebviewMessage,
  WaveHierarchy,
  WaveStreamFormat,
} from '../../../../shared/messages/waveform';
import type { LayoutRow } from '../../../../shared/waveLayout';
import { createGroupPlanner, type AddRequest } from '../../../../webview/waveform/logic/groupPlan';
import { layoutRows } from '../../../../webview/waveform/logic/layoutRows';
import {
  reduceWaveformMessage,
  type OpenedState,
} from '../../../../webview/waveform/logic/messageState';
import type { Place } from '../../../../webview/waveform/logic/moveEntries';
import { packetSources } from '../../../../webview/waveform/logic/packetState';
import { signalsOf } from '../../../../webview/waveform/logic/rowEntries';
import {
  EMPTY_ROW_HISTORY,
  historyWithLayout,
  reduceRowHistory,
  type RowHistory,
  type RowHistoryAction,
} from '../../../../webview/waveform/logic/rowHistory';
import { allVars, scopePath } from '../../../../webview/waveform/logic/signalTree';

/** What the page keeps: the state of the host and the rows, which follow it. */
export interface LayoutPage {
  state: OpenedState;
  history: RowHistory;
}

const opened = (hierarchy: WaveHierarchy, layout?: LayoutRow[]): WaveformToWebviewMessage => ({
  ...{ type: 'opened', run: 1, fileName: 'a.vcd', endTime: 10, hierarchy, layout },
  timescale: { factor: 1, exponent: -9 },
});

/** As `useRowList`. */
function follow(history: RowHistory, state: OpenedState, before: OpenedState): RowHistory {
  const packets = packetSources(state.run.streams, state.packets.formats);
  const next = reduceRowHistory(history, { type: 'setPackets', packets });
  return state.layout && state.layout !== before.layout
    ? reduceRowHistory(next, { type: 'load', ...state.layout })
    : next;
}

export function openPage(hierarchy: WaveHierarchy, layout?: LayoutRow[]): LayoutPage {
  const message = opened(hierarchy, layout);
  const state = reduceWaveformMessage({ status: 'opening' }, message) as OpenedState;
  return {
    state,
    history: state.layout ? historyWithLayout(state.layout) : EMPTY_ROW_HISTORY,
  };
}

export function receive(page: LayoutPage, message: WaveformToWebviewMessage): LayoutPage {
  const state = reduceWaveformMessage(page.state, message) as OpenedState;
  return { state, history: follow(page.history, state, page.state) };
}

export const reopen = (page: LayoutPage, hierarchy: WaveHierarchy): LayoutPage =>
  receive(page, opened(hierarchy));
export const load = (page: LayoutPage, rows: LayoutRow[], number = 1): LayoutPage =>
  receive(page, { type: 'layout', load: number, rows });
export const setFormats = (page: LayoutPage, ...formats: WaveStreamFormat[]): LayoutPage =>
  receive(page, { type: 'packetFormats', formats });

export const act = (page: LayoutPage, ...actions: RowHistoryAction[]): LayoutPage => ({
  ...page,
  history: actions.reduce(reduceRowHistory, page.history),
});

/** Path of a variable with its range. */
export function pathOf({ state }: LayoutPage, index: number): string {
  const { hierarchy } = state.run.tree;
  const { name, scope, range = '' } = hierarchy.vars[index];
  return `${scope === -1 ? '' : `${scopePath(hierarchy, scope)}.`}${name}${range}`;
}

function requestOf(page: LayoutPage, wanted: RegExp | ReadonlySet<number>): AddRequest {
  const { tree, interfaces } = page.state.run;
  const varIndices = allVars(tree).filter((index) =>
    wanted instanceof RegExp ? wanted.test(pathOf(page, index)) : wanted.has(index)
  );
  return createGroupPlanner(tree, interfaces)(varIndices);
}

/** Adds the variables of the file whose paths fit. */
export const add = (page: LayoutPage, fits: RegExp): LayoutPage =>
  act(page, { type: 'add', request: requestOf(page, fits) });
/** Drops them, or those with the indices, at a place. */
export const addAt = (
  page: LayoutPage,
  wanted: RegExp | ReadonlySet<number>,
  place: Place
): LayoutPage => {
  const { vars } = page.state.run.tree.hierarchy;
  return act(page, { type: 'addAt', request: requestOf(page, wanted), vars, place });
};

/** What the page sends to save, as it arrives at the host. */
export const save = ({ state, history }: LayoutPage): LayoutRow[] =>
  JSON.parse(
    JSON.stringify(layoutRows(state.run.tree.hierarchy, history.list.entries))
  ) as LayoutRow[];

/** The signals with their place in the file; "-" for those that it does not have. */
export const placesOf = (page: LayoutPage): string[] =>
  signalsOf(page.history.list.entries).map(({ varIndex }) => {
    const { signalId } = page.state.run.tree.hierarchy.vars[varIndex];
    return `${pathOf(page, varIndex)} ${signalId === -1 ? '-' : signalId}`;
  });
