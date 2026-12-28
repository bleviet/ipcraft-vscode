import type { WaveSignalData } from '../../shared/messages/waveform';

export type LoadSignals = (signalIds: number[]) => WaveSignalData[];

/** The first block, before it is known how many changes the signals have, and how blocks grow. */
const FIRST_BLOCK = 4;
const GROWTH = 4;
/** In memory at a time, if the signals have as many changes as those before them. */
const BLOCK_CHANGES = 2_000_000;

export interface BlockLimits {
  /** Signals in memory at a time. */
  signals: number;
  /** Of all signals together. */
  changes?: number;
}

/**
 * Loads signals in blocks and visits them in the given order, until they have had `changes`
 * changes. Returns how many of the ids it has loaded.
 */
export function loadInBlocks(
  signalIds: readonly number[],
  load: LoadSignals,
  { signals: maxSignals, changes: maxChanges = Infinity }: BlockLimits,
  visit: (signal: WaveSignalData) => void
): number {
  let [from, size, changes] = [0, FIRST_BLOCK, 0];
  while (from < signalIds.length && changes < maxChanges) {
    const block = signalIds.slice(from, from + size);
    const loaded = new Map(load(block).map((signal) => [signal.signalId, signal]));
    let most = 1;
    for (const id of block) {
      const signal = loaded.get(id);
      if (signal) {
        most = Math.max(most, signal.times.length);
        changes += signal.times.length;
        visit(signal);
      }
    }
    from += block.length;
    const fitting = Math.floor(Math.min(BLOCK_CHANGES, maxChanges - changes) / most);
    size = Math.max(1, Math.min(maxSignals, GROWTH * size, fitting));
  }
  return from;
}
