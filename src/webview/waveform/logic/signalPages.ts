import type { IndexedSignal } from './valueState';

/**
 * The loaded signals, or something else about each of them, by id and in pages: a message copies
 * the pages it touches instead of every signal loaded so far.
 */
export type SignalPages<T = IndexedSignal> = readonly (readonly (T | undefined)[] | undefined)[];

const PAGE_SIZE = 256;

export function getSignal<T>(pages: SignalPages<T>, signalId: number): T | undefined {
  return pages[Math.floor(signalId / PAGE_SIZE)]?.[signalId % PAGE_SIZE];
}

export function withSignals<T extends { signalId: number }>(
  pages: SignalPages<T>,
  signals: readonly T[]
): SignalPages<T> {
  const next = [...pages];
  const copied = new Map<number, (T | undefined)[]>();
  for (const signal of signals) {
    const number = Math.floor(signal.signalId / PAGE_SIZE);
    const page = copied.get(number) ?? [...(next[number] ?? [])];
    page[signal.signalId % PAGE_SIZE] = signal;
    copied.set(number, page);
    next[number] = page;
  }
  return next;
}
