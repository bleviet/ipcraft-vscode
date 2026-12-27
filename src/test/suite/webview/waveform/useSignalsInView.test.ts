import { act, renderHook } from '@testing-library/react';
import type {
  WaveformToExtensionMessage,
  WaveformToWebviewMessage,
} from '../../../../shared/messages/waveform';
import { useSignalsInView } from '../../../../webview/waveform/hooks/useSignalsInView';
import { useWaveformHost } from '../../../../webview/waveform/hooks/useWaveformHost';
import {
  createGroupPlanner,
  findScopeInterfaces,
} from '../../../../webview/waveform/logic/groupPlan';
import { EMPTY_ROW_LIST, reduceRowList } from '../../../../webview/waveform/logic/rowList';
import { buildSignalTree } from '../../../../webview/waveform/logic/signalTree';
import { vscode } from '../../../../webview/vscode';

jest.mock('../../../../webview/vscode', () => ({ vscode: { postMessage: jest.fn() } }));

const hierarchy = {
  scopes: [],
  // Variables 0 and 1 are the same signal.
  vars: Array.from({ length: 10 }, (_, i) => ({
    name: `s${i}`,
    scope: -1,
    signalId: Math.max(i, 1),
    width: 1,
  })),
  enums: [],
};
const tree = buildSignalTree(hierarchy);
const all = reduceRowList(EMPTY_ROW_LIST, {
  type: 'add',
  request: createGroupPlanner(tree, findScopeInterfaces(tree))([...Array(10).keys()]),
});

describe('loading signals in view', () => {
  let frames: FrameRequestCallback[];
  const runFrame = () => act(() => frames.splice(0).forEach((callback) => callback(0)));
  const requests = () =>
    jest
      .mocked(vscode!.postMessage)
      .mock.calls.map(([message]) => message as WaveformToExtensionMessage)
      .flatMap((message) => (message.type === 'loadSignals' ? [message.signalIds] : []));

  beforeEach(() => {
    jest.mocked(vscode!.postMessage).mockClear();
    frames = [];
    jest.spyOn(window, 'requestAnimationFrame').mockImplementation((f) => frames.push(f));
  });
  afterEach(() => jest.restoreAllMocks());

  const send = (message: WaveformToWebviewMessage) =>
    act(() => {
      window.dispatchEvent(new MessageEvent('message', { data: message }));
    });
  const opened = (run: number): WaveformToWebviewMessage => ({
    type: 'opened',
    run,
    fileName: 'a.vcd',
    timescale: { factor: 1, exponent: -9 },
    endTime: 10,
    hierarchy,
  });
  const setup = () => {
    const rendered = renderHook(
      ({ rows }) => useSignalsInView(rows, hierarchy, useWaveformHost().requestSignals),
      { initialProps: { rows: all.rows } }
    );
    send(opened(1));
    return rendered;
  };

  it('asks once per frame, for the last range, and never twice for one signal', () => {
    const { result } = setup();
    result.current({ first: 5, end: 8 });
    result.current({ first: 0, end: 3 });
    expect(requests()).toEqual([]);
    runFrame();
    expect(requests()).toEqual([[1, 2]]);
    result.current({ first: 1, end: 5 });
    runFrame();
    expect(requests()).toEqual([
      [1, 2],
      [3, 4],
    ]);
    result.current({ first: 0, end: 5 });
    runFrame();
    expect(requests()).toHaveLength(2);
  });

  it('asks nothing for a divider', () => {
    const { result, rerender } = setup();
    const { rows } = reduceRowList(all, { type: 'insertDivider' });
    rerender({ rows });
    result.current({ first: 0, end: 3 });
    runFrame();
    // Of the three rows the first is the divider; the others are the same signal.
    expect(requests()).toEqual([[1]]);
  });

  it('asks nothing for the rows of a collapsed group', () => {
    const { result, rerender } = setup();
    const actions = [{ type: 'selectAll' }, { type: 'group' }, { type: 'collapse' }] as const;
    const { rows } = [...actions].reduce(reduceRowList, all);
    rerender({ rows });
    result.current({ first: 0, end: 10 });
    runFrame();
    expect(requests()).toEqual([]);
  });

  it('asks again in another run, each with its own number', () => {
    const { result } = setup();
    const runs = () =>
      jest
        .mocked(vscode!.postMessage)
        .mock.calls.map(([message]) => message as WaveformToExtensionMessage)
        .flatMap((message) => (message.type === 'loadSignals' ? [message.run] : []));
    const showFirst = result.current;
    showFirst({ first: 0, end: 2 });
    runFrame();
    send(opened(5));
    showFirst({ first: 5, end: 6 });
    runFrame();
    result.current({ first: 0, end: 2 });
    runFrame();
    expect(requests()).toEqual([[1], [5], [1]]);
    expect(runs()).toEqual([1, 1, 5]);
  });

  it('asks nothing of a run that can load no more', () => {
    const { result } = setup();
    send({ type: 'fileChanged', canLoad: false });
    result.current({ first: 0, end: 2 });
    runFrame();
    expect(requests()).toEqual([]);
  });
});
