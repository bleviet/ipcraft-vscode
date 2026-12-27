import type { WaveformToWebviewMessage } from '../../../shared/messages/waveform';
import { NO_PACKETS, reducePacketMessage, type PacketState } from './packetState';
import { withSignals, type SignalPages } from './signalPages';
import { indexStates } from './valueState';

export type OpenedMessage = Extract<WaveformToWebviewMessage, { type: 'opened' }>;
export type ProgressMessage = Extract<WaveformToWebviewMessage, { type: 'progress' }>;

export type WaveformState =
  | { status: 'opening'; progress?: ProgressMessage }
  | {
      status: 'opened';
      file: OpenedMessage;
      signals: SignalPages;
      packets: PacketState;
      /** Why no more signals can be loaded; what is on screen stays usable. */
      problem?: string;
    }
  | { status: 'error'; message: string };

/** The message of the host, with what helps after an error: its session has ended. */
function reopenAdvice(message: string): string {
  if (/\breopen\b/i.test(message)) {
    return message;
  }
  return `${message.replace(/\.$/, '')}. Reopen the file to load more signals.`;
}

export function reduceWaveformMessage(
  state: WaveformState,
  message: WaveformToWebviewMessage
): WaveformState {
  switch (message.type) {
    case 'progress':
      return state.status === 'opened' ? state : { status: 'opening', progress: message };
    case 'opened':
      return { status: 'opened', file: message, signals: [], packets: NO_PACKETS };
    case 'signals':
      return state.status === 'opened'
        ? { ...state, signals: withSignals(state.signals, message.signals.map(indexStates)) }
        : state;
    case 'error':
      return state.status === 'opened'
        ? { ...state, problem: reopenAdvice(message.message) }
        : { status: 'error', message: message.message };
    default:
      return state.status === 'opened'
        ? { ...state, packets: reducePacketMessage(state.packets, message) }
        : state;
  }
}
