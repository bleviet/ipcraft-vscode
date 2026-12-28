import { useCallback, useEffect, useMemo, useReducer } from 'react';
import type {
  WaveformToExtensionMessage,
  WaveformToWebviewMessage,
} from '../../../shared/messages/waveform';
import { vscode } from '../../vscode';
import { isReading, reduceWaveformMessage, type WaveformState } from '../logic/messageState';

function post(message: WaveformToExtensionMessage): void {
  vscode?.postMessage(message);
}

type WithoutRun<T> = T extends { run: number } ? Omit<T, 'run'> : never;

/** A message about the run on show, whose number the connection adds. */
export type RunRequest = WithoutRun<WaveformToExtensionMessage>;

/** What the page tells and asks the host about the layout on show. */
export type LayoutRequest = Extract<
  WaveformToExtensionMessage,
  { type: 'saveLayout' | 'showLayout' | 'loadLayout' | 'chooseTimeUnit' | 'toggleClockDomains' }
>;

export interface WaveformHost {
  state: WaveformState;
  /** Asks for signals, each one once, while the host can load any. */
  requestSignals: (signalIds: number[]) => void;
  /** Sends another request, unless the run has ended. */
  send: (request: RunRequest) => void;
  /** Sends a request that needs no run, so also after the run has ended. */
  sendLayoutRequest: (request: LayoutRequest) => void;
  /** Asks for the file to be read again, unless it is being read. */
  reload: () => void;
}

/** The connection to the extension host. */
export function useWaveformHost(): WaveformHost {
  const [state, dispatch] = useReducer(reduceWaveformMessage, { status: 'opening' });

  useEffect(() => {
    const onMessage = (event: MessageEvent<WaveformToWebviewMessage>): void => dispatch(event.data);
    window.addEventListener('message', onMessage);
    post({ type: 'ready' });
    return () => window.removeEventListener('message', onMessage);
  }, []);

  // From the state that is rendered, not from the last message: until the page shows a new run,
  // its requests have the signal ids of the run before.
  const supply = state.status === 'opened' ? state.supply : 'ended';
  const run = state.status === 'opened' && supply !== 'ended' ? state.run.id : null;
  const send = useCallback(
    (request: RunRequest): void => {
      if (run !== null) {
        post({ ...request, run });
      }
    },
    [run]
  );

  const canLoad = supply === 'open';
  const requested = useMemo(() => new Set<number>(), [run]);
  const requestSignals = useCallback(
    (ids: number[]): void => {
      const signalIds = [...new Set(ids)].filter((id) => !requested.has(id));
      if (canLoad && signalIds.length > 0) {
        signalIds.forEach((id) => requested.add(id));
        send({ type: 'loadSignals', signalIds });
      }
    },
    [canLoad, requested, send]
  );

  const isBusy = isReading(state);
  const reload = useCallback((): void => {
    if (!isBusy) {
      post({ type: 'reload' });
      dispatch({ type: 'reload' });
    }
  }, [isBusy]);

  return { state, requestSignals, send, sendLayoutRequest: post, reload };
}
