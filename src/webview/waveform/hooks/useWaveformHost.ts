import { useCallback, useEffect, useReducer, useRef } from 'react';
import type {
  WaveformToExtensionMessage,
  WaveformToWebviewMessage,
} from '../../../shared/messages/waveform';
import { vscode } from '../../vscode';
import { reduceWaveformMessage, type WaveformState } from '../logic/messageState';

function post(message: WaveformToExtensionMessage): void {
  vscode?.postMessage(message);
}

export interface WaveformHost {
  state: WaveformState;
  /** Asks for signals, each one once. After an error the host has ended and is asked no more. */
  requestSignals: (signalIds: number[]) => void;
  /** Sends another message, unless the host has ended. */
  send: (message: WaveformToExtensionMessage) => void;
}

/** The connection to the extension host. */
export function useWaveformHost(): WaveformHost {
  const [state, dispatch] = useReducer(reduceWaveformMessage, { status: 'opening' });
  const requested = useRef(new Set<number>());
  const hasEnded = useRef(false);

  useEffect(() => {
    const onMessage = (event: MessageEvent<WaveformToWebviewMessage>): void => {
      const message = event.data;
      if (message.type === 'error') {
        hasEnded.current = true;
      }
      dispatch(message);
    };
    window.addEventListener('message', onMessage);
    post({ type: 'ready' });
    return () => window.removeEventListener('message', onMessage);
  }, []);

  const send = useCallback((message: WaveformToExtensionMessage): void => {
    if (!hasEnded.current) {
      post(message);
    }
  }, []);

  const requestSignals = useCallback(
    (ids: number[]): void => {
      const signalIds = [...new Set(ids)].filter((id) => !requested.current.has(id));
      if (signalIds.length > 0) {
        signalIds.forEach((id) => requested.current.add(id));
        send({ type: 'loadSignals', signalIds });
      }
    },
    [send]
  );

  return { state, requestSignals, send };
}
