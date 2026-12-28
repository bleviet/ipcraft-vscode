import type { WaveSignalData } from '../../../../shared/messages/waveform';
import { findEdge, hasEdges } from '../../../../webview/waveform/logic/edges';

/** A signal of one bit whose values change every 10 steps, from 0 on. */
const logic = (bits: string): WaveSignalData => ({
  signalId: 0,
  kind: 'logic',
  width: 1,
  times: Float64Array.from(bits, (_, i) => i * 10),
  values: Uint8Array.from(bits, (bit) => bit.charCodeAt(0)),
});
const binary = (bits: number[]): WaveSignalData => ({
  signalId: 0,
  kind: 'binary',
  width: 1,
  times: Float64Array.from(bits, (_, i) => i * 10),
  values: Uint8Array.from(bits),
});

it('says which signals can have edges', () => {
  const times = Float64Array.of(0);
  expect(hasEdges(binary([0]))).toBe(true);
  expect(hasEdges(logic('x'))).toBe(true);
  expect(hasEdges({ ...binary([0]), width: 2 } as WaveSignalData)).toBe(false);
  expect(hasEdges({ signalId: 0, kind: 'event', times })).toBe(false);
  expect(hasEdges({ signalId: 0, kind: 'real', times, values: Float64Array.of(1) })).toBe(false);
});

describe('findEdge', () => {
  it('finds edges before, after and between them, never the one at the time', () => {
    const clock = binary([0, 1, 0, 1, 0]);
    expect(findEdge(clock, 'rising', -5, 1)).toBe(10);
    expect(findEdge(clock, 'rising', 10, 1)).toBe(30);
    expect(findEdge(clock, 'rising', 15, 1)).toBe(30);
    expect(findEdge(clock, 'rising', 30, -1)).toBe(10);
    expect(findEdge(clock, 'rising', 35, -1)).toBe(30);
    expect(findEdge(clock, 'falling', 10, 1)).toBe(20);
    expect(findEdge(clock, 'falling', 40, -1)).toBe(20);
    expect(findEdge(clock, 'falling', 999, -1)).toBe(40);
  });

  it('gives null without a further edge', () => {
    const clock = binary([0, 1, 0]);
    expect(findEdge(clock, 'rising', 10, 1)).toBeNull();
    expect(findEdge(clock, 'rising', 10, -1)).toBeNull();
    expect(findEdge(clock, 'falling', 20, 1)).toBeNull();
    expect(findEdge(binary([]), 'rising', 0, 1)).toBeNull();
  });

  it.each([
    ['rising', binary([1, 0])],
    ['falling', binary([0, 1])],
    ['rising', logic('1x')],
    ['falling', logic('lz')],
  ] as const)('does not count the first value as a %s edge', (edge, data) => {
    expect(findEdge(data, edge, -5, 1)).toBeNull();
    expect(findEdge(data, edge, 99, -1)).toBeNull();
  });

  it.each([
    ['rising', 'x1z1', [10, 30]],
    ['rising', '0h', [10]],
    ['rising', 'lhxhu1', [10, 30, 50]],
    ['rising', '01h1', [10]],
    ['rising', '0xz-w', []],
    ['falling', 'x0z0', [10, 30]],
    ['falling', '1l', [10]],
    ['falling', 'h0l0', [10]],
    ['falling', '1xzu', []],
  ] as const)('finds the %s edges of %s in both directions', (edge, bits, times) => {
    const walk = (from: number, direction: 1 | -1): number[] => {
      const time = findEdge(logic(bits), edge, from, direction);
      return time === null ? [] : [time, ...walk(time, direction)];
    };
    expect(walk(-1, 1)).toEqual(times);
    expect(walk(1000, -1)).toEqual([...times].reverse());
  });

  it('has none for signals that are not one bit', () => {
    const times = Float64Array.of(0, 10);
    const others: WaveSignalData[] = [
      { signalId: 0, kind: 'binary', width: 2, times, values: Uint8Array.of(0, 1) },
      { signalId: 0, kind: 'logic', width: 2, times, values: Uint8Array.of(48, 48, 49, 49) },
      { signalId: 0, kind: 'real', times, values: Float64Array.of(0, 1) },
      { signalId: 0, kind: 'string', times, values: ['0', '1'] },
      { signalId: 0, kind: 'event', times },
    ];
    others.forEach((data) => expect(findEdge(data, 'rising', -1, 1)).toBeNull());
  });
});
