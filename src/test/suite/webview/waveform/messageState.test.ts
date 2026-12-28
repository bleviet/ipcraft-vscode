import type { WaveformToWebviewMessage } from '../../../../shared/messages/waveform';
import {
  isReading,
  reduceWaveformMessage,
  type OpenedState,
  type WaveformAction,
  type WaveformState,
} from '../../../../webview/waveform/logic/messageState';
import { getSignal, withSignals } from '../../../../webview/waveform/logic/signalPages';
import { indexStates } from '../../../../webview/waveform/logic/valueState';
import { file } from './runFiles';

const progress: WaveformToWebviewMessage = {
  type: 'progress',
  fileName: 'a.vcd',
  bytesRead: 1,
  totalBytes: 2,
};
const opened: WaveformToWebviewMessage = {
  type: 'opened',
  run: 1,
  fileName: 'a.vcd',
  timescale: { factor: 1, exponent: -9 },
  endTime: 10,
  hierarchy: { scopes: [], vars: [], enums: [] },
};
const signal = (signalId: number): WaveformToWebviewMessage => ({
  type: 'signals',
  signals: [{ signalId, kind: 'event', times: new Float64Array(0) }],
});
const reduce = (...messages: WaveformAction[]): WaveformState =>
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
      supply: 'ended',
      notice: { kind: 'problem', message: 'truncated' },
    });
  });
});

describe('the time unit', () => {
  const unitOf = (state: WaveformState) => (state as OpenedState).timeUnit;

  it('is the one that came last, with a run or alone', () => {
    const chosen: WaveformAction = { type: 'timeUnit', unit: 'ps' };
    expect(unitOf(reduce(opened))).toBeUndefined();
    expect(unitOf(reduce(opened, chosen))).toBe('ps');
    expect(unitOf(reduce(opened, chosen, { type: 'timeUnit' }))).toBeUndefined();
    const next: WaveformAction = { ...opened, run: 2, isTimescaleAssumed: true, timeUnit: 'us' };
    const state = reduce(opened, chosen, next) as OpenedState;
    expect(state.timeUnit).toBe('us');
    expect(state.run.isTimescaleAssumed).toBe(true);
    expect((reduce(next, { ...opened, run: 3 }) as OpenedState).run.isTimescaleAssumed).toBeFalsy();
  });
});

describe('the clocks', () => {
  const hierarchy = file('tb.clk', 'tb.a');
  const first: WaveformAction = { ...opened, hierarchy };
  const answer = (signalId: number, isIncomplete?: true): WaveformAction => ({
    ...{ type: 'clockDomains', clocks: [{ varIndex: 0, period: 4 }], isIncomplete },
    domains: [{ signalId, kind: 'none' }],
  });
  const known = (state: WaveformState) => {
    const { clocks, domains, isIncomplete } = (state as OpenedState).clocks;
    const signals = [0, 1].filter((id) => getSignal(domains, id));
    return { names: clocks?.map(({ name }) => name), signals, isIncomplete };
  };

  it('are kept over the answers of a run, and gone with the next', () => {
    expect(known(reduce(first))).toEqual({ signals: [], isIncomplete: false });
    const one = reduce(first, answer(0));
    const both = [answer(1, true)].reduce(reduceWaveformMessage, one);
    expect(known(both)).toEqual({ names: ['clk'], signals: [0, 1], isIncomplete: true });
    expect((both as OpenedState).clocks.clocks).toBe((one as OpenedState).clocks.clocks);
    expect(known(reduceWaveformMessage(both, { ...first, run: 2 }))).toEqual({
      ...{ signals: [], isIncomplete: false },
    });
  });

  it('have colors as the host said last, with a run or alone', () => {
    const isShown = (...messages: WaveformAction[]) =>
      (reduce(...messages) as OpenedState).isClockDomainsShown;
    const on: WaveformAction = { type: 'clockDomainsShown', isOn: true };
    expect(isShown(first)).toBe(false);
    expect(isShown({ ...first, clockDomainsShown: true })).toBe(true);
    expect(isShown(first, on)).toBe(true);
    expect(isShown(first, on, { ...on, isOn: false })).toBe(false);
    expect(isShown(first, on, first)).toBe(false);
  });
});

describe('reading the file again', () => {
  const reload: WaveformAction = { type: 'reload' };
  const failed: WaveformAction = { type: 'reloadFailed', message: 'empty' };
  const changed = (canLoad = true): WaveformAction => ({ type: 'fileChanged', canLoad });
  const next: WaveformAction = {
    ...opened,
    run: 2,
    endTime: 20,
    hierarchy: file('tb.b', 'tb.a'),
  };
  const first: WaveformAction = { ...opened, hierarchy: file('tb.a') };
  const error: WaveformAction = { type: 'error', message: 'stopped' };

  it('says that the file has changed, and whether the run can still load', () => {
    expect(reduce(first, changed())).toMatchObject({
      supply: 'open',
      notice: { kind: 'changed' },
    });
    expect(reduce(first, changed(), changed(false))).toMatchObject({ supply: 'outdated' });
    expect(reduce(first, changed(false), changed())).toMatchObject({ supply: 'outdated' });
    expect(reduce(first, error, changed())).toMatchObject({
      supply: 'ended',
      notice: { kind: 'changed' },
    });
  });

  it('goes on with the run on show until the new one is open', () => {
    const before = reduce(first, signal(0), changed(false));
    const during = [reload, progress].reduce(reduceWaveformMessage, before) as OpenedState;
    expect(during).toMatchObject({ ...before, reload: { progress } });
    expect([before, during].map(isReading)).toEqual([false, true]);

    const after = reduceWaveformMessage(during, next) as OpenedState;
    expect(after).toMatchObject({ supply: 'open', signals: [], run: { id: 2, endTime: 20 } });
    expect([after.notice, after.reload]).toEqual([undefined, undefined]);
    // `tb.a` keeps its index, and has the signal of the new file.
    expect(after.run.tree.hierarchy.vars.map(({ name, signalId }) => [name, signalId])).toEqual([
      ['a', 1],
      ['b', 0],
    ]);
  });

  it('keeps the run when the new one cannot be read', () => {
    const before = reduce(first, signal(0)) as OpenedState;
    const after = [reload, progress, failed].reduce(reduceWaveformMessage, before) as OpenedState;
    expect(after).toMatchObject({ supply: 'open', notice: { kind: 'failed', message: 'empty' } });
    expect(after.reload).toBeUndefined();
    expect([after.run, after.signals]).toEqual([before.run, before.signals]);
    expect(reduceWaveformMessage(after, changed())).toMatchObject({ notice: { kind: 'changed' } });
  });

  it('goes on reading when the run on show ends meanwhile', () => {
    expect(reduce(first, reload, error)).toMatchObject({ supply: 'ended', reload: {} });
  });

  it('ends reading with an error when there was no run left to go on with', () => {
    const empty: WaveformAction = { type: 'error', message: 'empty' };
    for (const state of [
      reduce(first, error, reload, empty),
      reduce(first, reload, error, empty),
    ]) {
      expect(isReading(state)).toBe(false);
      expect(state).toMatchObject({
        status: 'opened',
        supply: 'ended',
        notice: { kind: 'failed', message: 'empty' },
      });
    }
  });

  it('ignores progress that nobody waits for', () => {
    const state = reduce(first);
    expect(reduceWaveformMessage(state, progress)).toBe(state);
  });

  it('starts again after a failed first opening', () => {
    const state = reduce(error, changed());
    expect(state).toEqual({ status: 'error', message: 'stopped', isChanged: true });
    expect(isReading(state)).toBe(false);
    expect([reload].reduce(reduceWaveformMessage, state)).toEqual({ status: 'opening' });
    expect(reduce(error, reload, first)).toMatchObject({ status: 'opened' });
    expect(reduce(changed())).toEqual({ status: 'opening' });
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
