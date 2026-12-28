import { renderHook } from '@testing-library/react';
import { useLayoutEffect } from 'react';
import { useClockRequests } from '../../../../webview/waveform/hooks/useClockRequests';
import type { RunRequest } from '../../../../webview/waveform/hooks/useWaveformHost';
import { NO_CLOCKS, type ClockState } from '../../../../webview/waveform/logic/clockState';
import type { ListRow } from '../../../../webview/waveform/logic/rowEntries';
import type { Supply } from '../../../../webview/waveform/logic/supply';

/** The last variable is only in an earlier run. */
const hierarchy = {
  ...{ scopes: [], enums: [] },
  vars: Array.from({ length: 5001 }, (_, i) => ({
    ...{ name: `s${i}`, scope: -1, width: 1 },
    signalId: i === 5000 ? -1 : i,
  })),
};
const rowOf = (varIndex: number): ListRow => ({
  ...{ depth: 0, modulePath: null },
  entry: { kind: 'signal', varIndex, radix: 'hex' },
});
const ALL = hierarchy.vars.map((_, index) => rowOf(index));

describe('asking for the clocks of the rows', () => {
  let sent: RunRequest[];
  const send = (request: RunRequest): void => void sent.push(request);
  const blocks = () =>
    sent.map((request) => (request.type === 'loadClockDomains' ? request.signalIds : []));
  const first = {
    ...{ isOn: true, runId: 1, clocks: NO_CLOCKS, supply: 'open' as Supply, rows: ALL },
    range: { first: 0, end: 20 },
  };
  const answered = (): ClockState => ({ ...NO_CLOCKS, clocks: [] });
  const setup = (props: Partial<typeof first>) =>
    renderHook(
      ({ range, ...next }: typeof first) => {
        const showClocks = useClockRequests({ ...next, hierarchy, send });
        // As the table does.
        useLayoutEffect(() => showClocks(range), [showClocks, range]);
      },
      { initialProps: { ...first, ...props } }
    );

  let frames: FrameRequestCallback[];
  const runFrame = (): void => frames.splice(0).forEach((callback) => callback(0));

  beforeEach(() => {
    sent = [];
    frames = [];
    jest.spyOn(window, 'requestAnimationFrame').mockImplementation((f) => frames.push(f));
  });
  afterEach(() => jest.restoreAllMocks());

  it('asks nothing while it is off', () => {
    const { rerender } = setup({ isOn: false });
    runFrame();
    expect(sent).toEqual([]);
    rerender(first);
    runFrame();
    expect(sent).toHaveLength(1);
  });

  it('asks in the next frame, after what was asked in this one', () => {
    setup({});
    expect(sent).toEqual([]);
    runFrame();
    expect(sent).toHaveLength(1);
  });

  it('asks in blocks, each after the answer to the one before, those in view first', () => {
    const range = { first: 4000, end: 4010 };
    const { rerender } = setup({ range });
    runFrame();
    rerender({ ...first, range, rows: [...ALL] });
    runFrame();
    expect(sent).toHaveLength(1);
    expect(blocks()[0].slice(0, 12)).toEqual([
      ...Array.from({ length: 10 }, (_, i) => 4000 + i),
      ...[0, 1],
    ]);
    for (let i = 0; i < 4; i++) {
      rerender({ ...first, clocks: answered() });
      runFrame();
    }
    expect(blocks().map(({ length }) => length)).toEqual([2000, 2000, 1000]);
    expect(new Set(blocks().flat()).size).toBe(5000);
  });

  it('looks at the rows no more when all are asked for', () => {
    const rows = ALL.slice(0, 2);
    const { rerender } = setup({ rows });
    runFrame();
    const clocks = answered();
    const iterate = jest.spyOn(rows, Symbol.iterator);
    rerender({ ...first, rows, clocks, range: { first: 1, end: 2 } });
    runFrame();
    expect(iterate).not.toHaveBeenCalled();
  });

  it('asks for new rows only, and again in another run', () => {
    const { rerender } = setup({ rows: ALL.slice(0, 2) });
    runFrame();
    const clocks = answered();
    for (const next of [
      { clocks, rows: ALL.slice(0, 2) },
      { clocks, rows: ALL.slice(0, 3) },
      { runId: 2, rows: ALL.slice(0, 3) },
    ]) {
      rerender({ ...first, ...next });
      runFrame();
    }
    expect(blocks()).toEqual([[0, 1], [2], [0, 1, 2]]);
  });

  it('asks for the clocks alone without rows', () => {
    const { rerender } = setup({ rows: [] });
    runFrame();
    rerender({ ...first, rows: [], clocks: answered() });
    runFrame();
    expect(blocks()).toEqual([[]]);
  });

  it('asks nothing of a run that can load no more', () => {
    const { rerender } = setup({ supply: 'outdated' });
    runFrame();
    rerender({ ...first, supply: 'ended' });
    runFrame();
    expect(sent).toEqual([]);
  });
});
