import type { WaveformToWebviewMessage } from '../../../../shared/messages/waveform';
import {
  reduceWaveformMessage,
  type WaveformState,
} from '../../../../webview/waveform/logic/messageState';
import { getSignal, withSignals } from '../../../../webview/waveform/logic/signalPages';
import { indexStates } from '../../../../webview/waveform/logic/valueState';

const progress: WaveformToWebviewMessage = {
  type: 'progress',
  fileName: 'a.vcd',
  bytesRead: 1,
  totalBytes: 2,
};
const opened: WaveformToWebviewMessage = {
  type: 'opened',
  fileName: 'a.vcd',
  timescale: { factor: 1, exponent: -9 },
  endTime: 10,
  hierarchy: { scopes: [], vars: [], enums: [] },
};
const signal = (signalId: number): WaveformToWebviewMessage => ({
  type: 'signals',
  signals: [{ signalId, kind: 'event', times: new Float64Array(0) }],
});
const reduce = (...messages: WaveformToWebviewMessage[]): WaveformState =>
  messages.reduce(reduceWaveformMessage, { status: 'opening' } as WaveformState);

describe('reduceWaveformMessage', () => {
  it('shows progress, then the file with the signals received so far', () => {
    expect(reduce(progress)).toEqual({ status: 'opening', progress });
    const state = reduce(progress, opened, signal(1), signal(2));
    const { signals } = state as Extract<WaveformState, { status: 'opened' }>;
    expect([0, 1, 2].map((id) => getSignal(signals, id)?.signalId)).toEqual([undefined, 1, 2]);
  });

  it('fails while opening, but keeps an open file on screen', () => {
    const error: WaveformToWebviewMessage = { type: 'error', message: 'truncated' };
    expect(reduce(progress, error)).toEqual({ status: 'error', message: 'truncated' });
    expect(reduce(opened, signal(1), error)).toMatchObject({
      status: 'opened',
      problem: 'truncated. Reopen the file to load more signals.',
    });
    expect(reduce(opened, { type: 'error', message: 'It changed. Reopen it.' })).toMatchObject({
      problem: 'It changed. Reopen it.',
    });
  });
});

describe('signal pages', () => {
  const event = (signalId: number) =>
    indexStates({ signalId, kind: 'event', times: new Float64Array(0) });

  it('adds signals without changing the pages before, and copies only what it touches', () => {
    const before = withSignals([], [event(0), event(70000)]);
    const after = withSignals(before, [event(1), event(2)]);
    expect(getSignal(before, 1)).toBeUndefined();
    expect([0, 1, 2, 70000].map((id) => getSignal(after, id)?.signalId)).toEqual([0, 1, 2, 70000]);
    expect(getSignal(after, 5000)).toBeUndefined();
    expect(after[after.length - 1]).toBe(before[before.length - 1]);
  });
});
