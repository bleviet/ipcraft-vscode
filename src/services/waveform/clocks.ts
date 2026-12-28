/** Finds the clocks of a waveform: by their names, and by edges that come at a steady pace. Pure. */

import type { WaveClock, WaveHierarchy, WaveSignalData } from '../../shared/messages/waveform';
import { isBitSignal, isHigh, type BitSignal } from './beatWords';
import { edgesOf, EdgesCursor, isSame, type ClockEdges } from './clockEdges';
import { loadInBlocks, type LoadSignals } from './loadInBlocks';

export interface Clock extends WaveClock, ClockEdges {}

export interface FoundClocks {
  clocks: Clock[];
  /**
   * Named like a clock, but with few edges or without a steady pace. They are no clocks to show,
   * but they can be the reason of changes. The period is the median all the same.
   */
  doubtful: Clock[];
  /** By the id of the signal, also for the copies: of all clocks, then the doubtful ones. */
  clockOf: ReadonlyMap<number, number>;
  /** A limit may have left out a clock. */
  isIncomplete: boolean;
}

/** Those of memory and time, not of what a page can show. */
export const CLOCK_LIMITS = {
  /** Signals looked at because of their names. */
  named: 10_000,
  /** Signals looked at when no name helps. */
  unnamed: 2_000,
  /** Of these signals: that many take up to a second, in which no waves load. */
  unnamedChanges: 15_000_000,
  /** Also of the doubtful ones. */
  clocks: 1_000,
  /** Kept, rising and falling, of all clocks. */
  edges: 20_000_000,
};

/** Signals in memory at a time. */
const BLOCK = 50;

const MIN_EDGES = 8;
const MIN_STEADY = 0.8;
const TOLERANCE = 0.02;

/** The parts of a signal that are looked at before all of it, spread evenly, and their changes. */
const SAMPLES = 16;
const SAMPLE_CHANGES = 64;
/** Less than `MIN_STEADY`: the samples can have more of the unsteady parts than the whole. */
const MIN_STEADY_SAMPLES = 0.6;

const CLOCKS = new Set(['clk', 'ck', 'cp', 'sck', 'tck']);
/** What a one-bit signal with a clock in its name is when it is not the clock. */
const OTHERS = new Set([
  ...['en', 'ena', 'enable', 'enabled', 'ce', 'cen', 'gate', 'on', 'off', 'run', 'running'],
  ...['cnt', 'count', 'counter', 'sel', 'select', 'mode', 'bypass', 'ed'],
  ...['lock', 'locked', 'valid', 'vld', 'ready', 'rdy', 'ok', 'good', 'stable', 'active'],
  ...['rst', 'reset', 'req', 'ack', 'start', 'stop', 'done', 'busy', 'status', 'detect'],
  ...['fail', 'err', 'error', 'lost', 'loss', 'tick', 'edge', 'rise', 'fall'],
]);

/** Named so, a signal can be a slower clock or the counter that makes it. */
const DIVIDERS = new Set(['div', 'divider', 'divided']);

/** Lowercase, without digits: `clkEn` and `sysclken0` have `clk` and `en`. */
function wordsOf(name: string): string[] {
  return name
    .replace(/([a-z\d])([A-Z])/g, '$1_$2')
    .toLowerCase()
    .replace(/clk|clock/g, '_clk_')
    .split(/[^a-z]+/);
}

export function isClockName(name: string): boolean {
  const words = wordsOf(name);
  return words.some((word) => CLOCKS.has(word)) && !words.some((word) => OTHERS.has(word));
}

/** The variables of one bit, the first of each signal, in the order in which they are preferred. */
function candidates({ scopes, vars }: WaveHierarchy, isWanted: (name: string) => boolean) {
  const depths: number[] = [];
  scopes.forEach(({ parent }, scope) => (depths[scope] = parent < 0 ? 1 : depths[parent] + 1));
  const rank = (varIndex: number) => {
    const { name, scope } = vars[varIndex];
    return { depth: depths[scope] ?? 0, scope, isInverse: /_[nb]$/i.test(name) ? 1 : 0, varIndex };
  };
  const sorted = vars
    .flatMap(({ width, name }, index) => (width === 1 && isWanted(name) ? [rank(index)] : []))
    .sort(
      (a, b) =>
        a.depth - b.depth ||
        a.scope - b.scope ||
        a.isInverse - b.isInverse ||
        a.varIndex - b.varIndex
    );
  const first = new Map<number, number>();
  for (const { varIndex } of sorted) {
    const { signalId } = vars[varIndex];
    if (!first.has(signalId)) {
      first.set(signalId, varIndex);
    }
  }
  return first;
}

/** From each rising edge to the next, ascending. */
function intervalsOf(rising: Float64Array): Float64Array {
  const intervals = new Float64Array(Math.max(0, rising.length - 1));
  for (let i = 0; i < intervals.length; i++) {
    intervals[i] = rising[i + 1] - rising[i];
  }
  return intervals.sort();
}

const medianOf = (sorted: Float64Array): number => sorted[sorted.length >> 1];

/** Whether at least this part of ascending intervals equals the median. */
function isSteady(intervals: Float64Array, minSteady: number): boolean {
  const period = medianOf(intervals);
  const tolerance = Math.max(1, TOLERANCE * period);
  let steady = 0;
  for (const interval of intervals) {
    steady += Math.abs(interval - period) <= tolerance ? 1 : 0;
  }
  return steady >= minSteady * intervals.length;
}

/** False only for signals without a steady pace; looks at a bounded number of their changes. */
function maybeSteady(signal: BitSignal): boolean {
  const { times } = signal;
  if (times.length <= SAMPLES * SAMPLE_CHANGES) {
    return true;
  }
  const intervals = new Float64Array((SAMPLES * SAMPLE_CHANGES) / 2);
  let count = 0;
  for (let sample = 0; sample < SAMPLES; sample++) {
    const from = Math.floor((sample * (times.length - SAMPLE_CHANGES)) / (SAMPLES - 1));
    let previous = -1;
    for (let change = Math.max(1, from); change < from + SAMPLE_CHANGES; change++) {
      if (isHigh(signal, change) && !isHigh(signal, change - 1)) {
        if (previous >= 0) {
          intervals[count++] = times[change] - previous;
        }
        previous = times[change];
      }
    }
  }
  return isSteady(intervals.subarray(0, count).sort(), MIN_STEADY_SAMPLES);
}

const keyOf = (edges: Float64Array): string =>
  `${edges.length} ${edges[0]} ${edges[edges.length - 1]}`;

interface MeasuredClock extends Clock {
  /** Ascending. */
  intervals: Float64Array;
}

class ClockCollection {
  private readonly clocks = new Set<Clock>();
  private readonly doubtful = new Set<Clock>();
  /** By `keyOf` their rising edges. */
  private readonly byEdges = new Map<string, Clock[]>();
  private readonly clockOfSignal = new Map<number, Clock>();
  private edges = 0;
  private isFull = false;

  constructor(private readonly limits: typeof CLOCK_LIMITS) {}

  /** A signal that is named like a clock. */
  addNamed(signal: WaveSignalData, varIndex: number, name: string): void {
    const clock = this.newClock(signal, varIndex);
    if (!clock) {
      return;
    }
    if (this.isClock(clock)) {
      this.keep(clock, signal.signalId, this.clocks);
    } else if (
      isSteady(clock.intervals, MIN_STEADY) ||
      !wordsOf(name).some((word) => DIVIDERS.has(word))
    ) {
      this.keep(clock, signal.signalId, this.doubtful);
    }
  }

  /** Any other. Slower ones on the edges of a faster one are left out: enables and counters. */
  addUnnamed(signal: WaveSignalData, varIndex: number): void {
    const clock =
      isBitSignal(signal) && maybeSteady(signal) ? this.newClock(signal, varIndex) : undefined;
    if (!clock || !this.isClock(clock)) {
      return;
    }
    for (const other of this.clocks) {
      if (isDerived(clock, other)) {
        return;
      }
      if (isDerived(other, clock)) {
        this.remove(other);
      }
    }
    this.keep(clock, signal.signalId, this.clocks);
  }

  get isEmpty(): boolean {
    return this.clocks.size === 0;
  }

  found(isCut: boolean): FoundClocks {
    const clocks = [...this.clocks];
    const doubtful = [...this.doubtful];
    const indices = new Map([...clocks, ...doubtful].map((clock, index) => [clock, index]));
    const clockOf = new Map<number, number>();
    for (const [signalId, clock] of this.clockOfSignal) {
      const index = indices.get(clock);
      if (index !== undefined) {
        clockOf.set(signalId, index);
      }
    }
    return { clocks, doubtful, clockOf, isIncomplete: isCut || this.isFull };
  }

  /** Undefined for a signal without rising edges, and for a copy, which it takes note of. */
  private newClock(signal: WaveSignalData, varIndex: number): MeasuredClock | undefined {
    const edges = isBitSignal(signal) ? edgesOf(signal) : undefined;
    if (!edges || edges.rising.length === 0) {
      return undefined;
    }
    const copied = this.withRising(edges.rising) ?? this.withRising(edges.falling);
    if (copied) {
      this.clockOfSignal.set(signal.signalId, copied);
      return undefined;
    }
    const intervals = intervalsOf(edges.rising);
    return { varIndex, period: medianOf(intervals) ?? 0, ...edges, intervals };
  }

  private isClock({ rising, intervals }: MeasuredClock): boolean {
    return rising.length >= MIN_EDGES && isSteady(intervals, MIN_STEADY);
  }

  private keep({ intervals: _, ...clock }: MeasuredClock, signalId: number, to: Set<Clock>): void {
    const added = clock.rising.length + clock.falling.length;
    if (
      this.clocks.size + this.doubtful.size >= this.limits.clocks ||
      this.edges + added > this.limits.edges
    ) {
      this.isFull = true;
      return;
    }
    this.edges += added;
    to.add(clock);
    const key = keyOf(clock.rising);
    this.byEdges.set(key, [...(this.byEdges.get(key) ?? []), clock]);
    this.clockOfSignal.set(signalId, clock);
  }

  private withRising(edges: Float64Array): Clock | undefined {
    return this.byEdges.get(keyOf(edges))?.find(({ rising }) => isSame(rising, edges));
  }

  private remove(clock: Clock): void {
    this.clocks.delete(clock);
    this.edges -= clock.rising.length + clock.falling.length;
    const key = keyOf(clock.rising);
    this.byEdges.set(
      key,
      this.byEdges.get(key)!.filter((other) => other !== clock)
    );
  }
}

/** Whether all edges of a clock are on those of a faster one, as with an enable or a counter. */
function isDerived(clock: Clock, faster: Clock): boolean {
  if (faster.period >= clock.period) {
    return false;
  }
  return [clock.rising, clock.falling].every((edges) => {
    const cursor = new EdgesCursor([faster.rising, faster.falling]);
    return edges.every((time) => cursor.has(time));
  });
}

export function findClocks(
  hierarchy: WaveHierarchy,
  load: LoadSignals,
  limits = CLOCK_LIMITS
): FoundClocks {
  const collection = new ClockCollection(limits);
  const named = candidates(hierarchy, isClockName);
  const namedIds = [...named.keys()];
  loadInBlocks(namedIds.slice(0, limits.named), load, { signals: BLOCK }, (signal) => {
    const varIndex = named.get(signal.signalId)!;
    collection.addNamed(signal, varIndex, hierarchy.vars[varIndex].name);
  });
  if (!collection.isEmpty) {
    return collection.found(namedIds.length > limits.named);
  }
  const all = candidates(hierarchy, () => true);
  const ids = [...all.keys()];
  const loaded = loadInBlocks(
    ids.slice(0, limits.unnamed),
    load,
    { signals: BLOCK, changes: limits.unnamedChanges },
    (signal) => collection.addUnnamed(signal, all.get(signal.signalId)!)
  );
  return collection.found(loaded < ids.length);
}
