import type { WaveSignalData } from '../../../../shared/messages/waveform';
import { loadInBlocks } from '../../../../services/waveform/loadInBlocks';

/** The sizes of the blocks for signals with so many changes each. */
function blocksOf(changes: number[], limits: { signals: number; changes?: number }) {
  const load = jest.fn((ids: number[]) =>
    ids.map(
      (signalId): WaveSignalData => ({
        signalId,
        kind: 'event',
        // Only the length matters.
        times: { length: changes[signalId] } as Float64Array,
      })
    )
  );
  const visited: number[] = [];
  const loaded = loadInBlocks([...changes.keys()], load, limits, ({ signalId }) =>
    visited.push(signalId)
  );
  expect(visited).toEqual([...changes.keys()].slice(0, loaded));
  return load.mock.calls.map(([ids]) => ids.length);
}

describe('the blocks of signals', () => {
  it('grow to the limit when the signals have few changes', () => {
    expect(blocksOf(Array<number>(300).fill(10), { signals: 100 })).toEqual([
      4, 16, 64, 100, 100, 16,
    ]);
  });

  it('have at most two million changes, but at least one signal', () => {
    expect(blocksOf(Array<number>(12).fill(500_000), { signals: 100 })).toEqual([4, 4, 4]);
    expect(blocksOf(Array<number>(6).fill(9_000_000), { signals: 100 })).toEqual([4, 1, 1]);
  });

  it('end when there were enough changes', () => {
    expect(blocksOf(Array<number>(50).fill(1000), { signals: 100, changes: 10_000 })).toEqual([
      4, 6,
    ]);
  });

  it('are none without signals', () => {
    expect(blocksOf([], { signals: 100 })).toEqual([]);
  });
});
