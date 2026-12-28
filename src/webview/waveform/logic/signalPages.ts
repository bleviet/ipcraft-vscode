import type { IndexedSignal } from './valueState';

/**
 * The loaded signals by id, in pages: a message copies the pages it touches instead of every
 * signal loaded so far.
 */
export type SignalPages = readonly (readonly (IndexedSignal | undefined)[] | undefined)[];

const PAGE_SIZE = 256;

export function getSignal(pages: SignalPages, signalId: number): IndexedSignal | undefined {
  return pages[Math.floor(signalId / PAGE_SIZE)]?.[signalId % PAGE_SIZE];
}

export function withSignals(pages: SignalPages, signals: readonly IndexedSignal[]): SignalPages {
  const next = [...pages];
  const copied = new Map<number, (IndexedSignal | undefined)[]>();
  for (const signal of signals) {
    const number = Math.floor(signal.signalId / PAGE_SIZE);
    const page = copied.get(number) ?? [...(next[number] ?? [])];
    page[signal.signalId % PAGE_SIZE] = signal;
    copied.set(number, page);
    next[number] = page;
  }
  return next;
}
