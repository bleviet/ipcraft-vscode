import type {
  PacketToWebviewMessage,
  WaveformToWebviewMessage,
} from '../../../shared/messages/waveform';
import type { LayoutRow, LayoutTimeUnit } from '../../../shared/waveLayout';
import { NO_CLOCKS, withDomains, type ClockState } from './clockState';
import { readLayout, type LoadedLayout } from './layoutEntries';
import { NO_PACKETS, packetsOfNextRun, reducePacketMessage, type PacketState } from './packetState';
import { withSignals, type SignalPages } from './signalPages';
import type { StreamInfo } from './streams';
import type { Supply } from './supply';
import { indexStates } from './valueState';
import { openRun, type WaveRun } from './waveRun';

export type ProgressMessage = Extract<WaveformToWebviewMessage, { type: 'progress' }>;

/** What the user should know about the file; reading it again may help. */
export type Notice =
  | { kind: 'changed' }
  /** The new run could not be read; the one on show goes on. */
  | { kind: 'failed'; message: string }
  /** The run on show has ended; what is on screen stays usable. */
  | { kind: 'problem'; message: string };

export interface OpenedState {
  status: 'opened';
  run: WaveRun;
  signals: SignalPages;
  packets: PacketState;
  supply: Supply;
  /**
   * The last layout, whose rows replace all others once. It stays for the next run, as that can
   * come before the page has shown the rows.
   */
  layout?: LoadedLayout;
  /** How long a time step is, as chosen for a file that does not name its time unit. */
  timeUnit?: LayoutTimeUnit;
  clocks: ClockState;
  /** Waves have the colors of their clocks. */
  isClockDomainsShown: boolean;
  /** The latest one. */
  notice?: Notice;
  /** The file is being read again. */
  reload?: { progress?: ProgressMessage };
}

export type WaveformState =
  | { status: 'opening'; progress?: ProgressMessage }
  | OpenedState
  | { status: 'error'; message: string; isChanged?: boolean };

/** A message of the host, or `reload` when the user has asked for the file to be read again. */
export type WaveformAction = WaveformToWebviewMessage | { type: 'reload' };

/** Whether the file is being read, so that asking for it does nothing. */
export function isReading(state: WaveformState): boolean {
  return state.status === 'opening' || (state.status === 'opened' && state.reload !== undefined);
}

/** A stream that the run does not have keeps the format that its rows are made for. */
function withoutGone(
  message: PacketToWebviewMessage,
  streams: readonly StreamInfo[]
): PacketToWebviewMessage {
  return message.type === 'packetFormats'
    ? { ...message, formats: message.formats.filter(({ stream }) => !streams[stream]?.isGone) }
    : message;
}

function withLayoutRows(state: OpenedState, load: number, rows: readonly LayoutRow[]): OpenedState {
  const { run, entries } = readLayout(state.run, rows);
  return { ...state, run, layout: { load, entries } };
}

function withFailedReload(state: OpenedState, message: string): OpenedState {
  return { ...state, notice: { kind: 'failed', message }, reload: undefined };
}

export function reduceWaveformMessage(
  state: WaveformState,
  message: WaveformAction
): WaveformState {
  if (message.type === 'opened') {
    const before = state.status === 'opened' ? state : undefined;
    const opened: OpenedState = {
      status: 'opened',
      run: openRun(message, before?.run),
      signals: [],
      packets: before ? packetsOfNextRun(before.packets) : NO_PACKETS,
      supply: 'open',
      layout: before?.layout,
      timeUnit: message.timeUnit,
      clocks: NO_CLOCKS,
      isClockDomainsShown: message.clockDomainsShown === true,
    };
    return message.layout && !before ? withLayoutRows(opened, 0, message.layout) : opened;
  }
  if (state.status !== 'opened') {
    return reduceUnopened(state, message);
  }
  switch (message.type) {
    case 'reload':
      return { ...state, reload: {} };
    case 'progress':
      return state.reload ? { ...state, reload: { progress: message } } : state;
    case 'layout':
      return withLayoutRows(state, message.load, message.rows);
    case 'timeUnit':
      return { ...state, timeUnit: message.unit };
    case 'clockDomainsShown':
      return { ...state, isClockDomainsShown: message.isOn };
    case 'clockDomains':
      return { ...state, clocks: withDomains(state.clocks, message, state.run.tree.hierarchy) };
    case 'signals':
      return { ...state, signals: withSignals(state.signals, message.signals.map(indexStates)) };
    case 'fileChanged':
      return {
        ...state,
        supply: message.canLoad ? state.supply : 'outdated',
        notice: { kind: 'changed' },
      };
    case 'reloadFailed':
      return withFailedReload(state, message.message);
    case 'error':
      // After the run has ended, an error is the answer to `reload`.
      return state.reload && state.supply === 'ended'
        ? withFailedReload(state, message.message)
        : { ...state, supply: 'ended', notice: { kind: 'problem', message: message.message } };
    default:
      return {
        ...state,
        packets: reducePacketMessage(state.packets, withoutGone(message, state.run.streams)),
      };
  }
}

/** Without a run on show. */
function reduceUnopened(
  state: Exclude<WaveformState, OpenedState>,
  message: Exclude<WaveformAction, { type: 'opened' }>
): WaveformState {
  switch (message.type) {
    case 'reload':
      return { status: 'opening' };
    case 'progress':
      return { status: 'opening', progress: message };
    case 'error':
      return { status: 'error', message: message.message };
    case 'fileChanged':
      return state.status === 'error' ? { ...state, isChanged: true } : state;
    default:
      return state;
  }
}
