/** How well the edges of clocks explain the changes of a signal, and how sure that is. Pure. */

import { EdgeCursor, EdgesCursor, seek } from './clockEdges';
import type { Clock } from './clocks';

export type Edge = 'rising' | 'falling' | 'both';

interface ClockEdge {
  /** Index of the clock. */
  clock: number;
  edge: Edge;
}

export interface Fit extends ClockEdge {
  /** Changes on these edges, of all from the first rising edge of the clock on. */
  hits: number;
  changes: number;
  /** Those that are not, and those before that edge while other clocks were running. */
  misses: number;
}

/** The part of the changes that may miss the edges of the clock. */
const MAX_MISSES = 0.05;
/** With as many hits one change may miss: an asynchronous reset. */
const HITS_FOR_A_MISS = 4;
/** The least chance that a change of another domain is on an edge of a clock by accident. */
const MIN_CHANCE = 0.1;
/** The part of the edges of a clock that are also edges of the one that it is made of. */
const MIN_PART = 0.95;
/** A domain is sure when an accident with all changes, and with any rival, is no more likely. */
const MAX_CHANCE = 0.01;
/** A clock is off when its next rising edge takes longer, in periods. */
const MAX_PAUSE = 1.5;

/**
 * Changes looked at before all of them, and how many of these may miss. That is far more than
 * `MAX_MISSES`, so that a clock that fits is not given up because of the sample.
 */
const SAMPLE = 64;
const MAX_SAMPLE_MISSES = 16;
/** The same for the first of the sample, which are also spread over all changes. */
const FIRST_SAMPLE = 16;
const MAX_FIRST_MISSES = 8;
/** Without a common divisor with `SAMPLE`. */
const SAMPLE_STRIDE = 25;
const GOLDEN = 0.6180339887498949;
/** Where the changes are that the most likely clocks have on their edges. */
const LIKELY_PARTS = [0.9, 0.6, 0.3];

const maxMisses = (changes: number): number => Math.max(1, Math.floor(MAX_MISSES * changes));

/** On both edges no change may miss for a reset: a few changes of other clocks would do as well. */
const isFitting = (edge: Edge, hits: number, misses: number): boolean =>
  hits > 0 &&
  (misses <= MAX_MISSES * (hits + misses) ||
    (misses === 1 && hits >= HITS_FOR_A_MISS && edge !== 'both'));

/**
 * False when too many of a few changes, spread over all from `from` on, are on none of the edges:
 * more than are allowed for all, or far more than may be. They are not evenly spaced, as every
 * twentieth change may miss.
 */
export function isPromising(
  times: Float64Array,
  from: number,
  [rising, falling]: readonly Float64Array[],
  allowed: number
): boolean {
  const step = (times.length - from) / SAMPLE;
  if (step < 2) {
    return true;
  }
  let misses = 0;
  for (let i = 0; i < SAMPLE; i++) {
    const part = (i * SAMPLE_STRIDE) % SAMPLE;
    const time = times[from + Math.floor((part + ((part * GOLDEN) % 1)) * step)];
    if (
      !hasEdge(rising, time) &&
      !(falling && hasEdge(falling, time)) &&
      ++misses > Math.min(allowed, i < FIRST_SAMPLE ? MAX_FIRST_MISSES : MAX_SAMPLE_MISSES)
    ) {
      return false;
    }
  }
  return true;
}

/** As `EdgeCursor.has`, quick at any time: the search starts where a steady clock has the edge. */
function hasEdge(edges: Float64Array, time: number): boolean {
  const last = edges.length - 1;
  const part = (time - edges[0]) / (edges[last] - edges[0]);
  const guess = Math.max(0, Math.floor(part * last) - 1);
  return edges[seek(edges, time, guess <= last && edges[guess] <= time ? guess : 0)] === time;
}

export class ClockFits {
  private readonly shares = new Map<string, number>();

  /** `start`: when the first of all clocks starts. */
  constructor(
    private readonly clocks: readonly Clock[],
    private readonly start: number
  ) {}

  /**
   * The fit with the fewest misses, on both edges only when one alone fits none of the clocks.
   * `than`: only one that is better than this.
   */
  best(times: Float64Array, clocks: readonly number[], than?: Fit): Fit | undefined {
    let single: Fit | undefined;
    let both: Fit | undefined;
    for (const clock of this.likelyFirst(times, clocks)) {
      // To be better than one on a single edge it must not have more misses.
      const bar = single ?? (than?.edge === 'both' ? undefined : than);
      const counted = this.count(times, clock, bar?.misses);
      if (!counted) {
        continue;
      }
      const { rising, falling, changes, early } = counted;
      const fit = (edge: Edge, hits: number, other: Fit | undefined): Fit | undefined => {
        const misses = changes - hits + early;
        const made = { clock, edge, hits, changes, misses };
        return isFitting(edge, hits, misses) && (!other || this.isBetter(made, other))
          ? made
          : other;
      };
      single = fit('falling', falling, fit('rising', rising, single));
      both = fit('both', rising + falling, both);
    }
    const best = single ?? both;
    return best && than && !this.isBetter(best, than) ? undefined : best;
  }

  /**
   * Whether no rival is a likely reason of the changes that are on the edges of the best clock.
   * The best one can be among the rivals.
   */
  isSure(times: Float64Array, best: Fit, clocks: readonly number[]): boolean {
    const rivals = clocks.filter((clock) => clock !== best.clock);
    // The more clocks there are, the more likely one of them fits by accident. The bit more is for
    // the rounding of products such as 0.1 * 0.1.
    const limit = (MAX_CHANCE / rivals.length) * (1 + 1e-9);
    const enough = Math.ceil(Math.log(limit) / Math.log(MIN_CHANCE));
    const onBest = new EdgesCursor(this.edgesOf(best));
    const changes = times.subarray(times.length - best.changes);
    const hits = best.hits === best.changes ? changes : changes.filter((time) => onBest.has(time));
    return rivals.every(
      (rival) =>
        this.isUnlikely(hits, best, { clock: rival, edge: 'rising' }, limit, enough) &&
        this.isUnlikely(hits, best, { clock: rival, edge: 'falling' }, limit, enough)
    );
  }

  /** Once a clock with few misses is found, others are quickly seen to have more. */
  private likelyFirst(times: Float64Array, clocks: readonly number[]): number[] {
    const picked = LIKELY_PARTS.map((part) => times[Math.floor(part * times.length)]);
    const likely: number[] = [];
    const others: number[] = [];
    for (const clock of clocks) {
      const { rising, falling } = this.clocks[clock];
      const isLikely = picked.every((time) => hasEdge(rising, time) || hasEdge(falling, time));
      (isLikely ? likely : others).push(clock);
    }
    return [...likely, ...others];
  }

  /** Undefined as soon as more changes than allowed are on no edge at all. */
  private count(times: Float64Array, clock: number, maxAllowed = Infinity) {
    const edges = this.clocks[clock];
    const from = seek(times, edges.rising[0]);
    const changes = times.length - from;
    const early = from - Math.min(from, seek(times, this.start));
    const allowed = Math.min(maxAllowed, maxMisses(changes + early));
    if (
      changes === 0 ||
      early > allowed ||
      !isPromising(times, from, [edges.rising, edges.falling], allowed - early)
    ) {
      return undefined;
    }
    const risingEdges = new EdgeCursor(edges.rising);
    const fallingEdges = new EdgeCursor(edges.falling);
    let [rising, falling, misses] = [0, 0, early];
    for (let change = from; change < times.length; change++) {
      const time = times[change];
      if (risingEdges.has(time)) {
        rising++;
      } else if (fallingEdges.has(time)) {
        falling++;
      } else if (++misses > allowed) {
        return undefined;
      }
    }
    return { rising, falling, changes, early };
  }

  /** One edge before both; and a slower clock that explains as much is the better explanation. */
  private isBetter(a: Fit, b: Fit): boolean {
    const [clockA, clockB] = [this.clocks[a.clock], this.clocks[b.clock]];
    const order =
      Number(a.edge === 'both') - Number(b.edge === 'both') ||
      a.misses - b.misses ||
      Number(a.edge === 'falling') - Number(b.edge === 'falling') ||
      clockB.period - clockA.period ||
      // A gated clock against the one that it comes from.
      clockA.rising.length - clockB.rising.length ||
      a.clock - b.clock;
    return order < 0;
  }

  /**
   * `hits`: the changes on edges of the best clock. `enough`: with so many the least chance is
   * within the limit.
   * If the signal belonged to the rival, its changes on edges of the rival would be on those of the
   * best clock as often as edges of the rival are. A change that is on no edge of the rival speaks
   * against it as much as the least chance. A rival that has all changes on its edges is unlikely
   * only if the best clock is a part of it, such as a divided one: else the changes follow a slower
   * beat that both clocks have in common, and there is nothing to tell which one it comes from.
   */
  private isUnlikely(
    hits: Float64Array,
    best: ClockEdge,
    rival: ClockEdge,
    limit: number,
    enough: number
  ): boolean {
    const onRival = new EdgesCursor(this.edgesOf(rival));
    let [together, alone] = [0, 0];
    for (const time of hits) {
      if (onRival.has(time)) {
        together++;
      } else if (++alone >= enough) {
        return true;
      }
    }
    // The shares are looked at last, as they take long to find.
    return (
      together + alone >= enough &&
      (alone > 0 || this.shareOn(rival, best) >= MIN_PART) &&
      Math.max(MIN_CHANCE, this.shareOn(best, rival)) ** together * MIN_CHANCE ** alone <= limit
    );
  }

  /** The share of the edges of `of` that are also edges of `on`, while `on` is running. */
  private shareOn(on: ClockEdge, of: ClockEdge): number {
    const key = `${on.clock} ${on.edge} ${of.clock} ${of.edge}`;
    let share = this.shares.get(key);
    if (share === undefined) {
      let [hits, count] = [0, 0];
      for (const times of this.edgesOf(of)) {
        const cursor = new EdgesCursor(this.edgesOf(on));
        const running = new RunningCursor(this.clocks[on.clock]);
        for (let i = seek(times, this.startOf(on)); i < times.length; i++) {
          if (cursor.has(times[i])) {
            hits++;
            count++;
          } else if (running.has(times[i])) {
            count++;
          }
        }
      }
      share = count === 0 ? 0 : hits / count;
      this.shares.set(key, share);
    }
    return share;
  }

  private startOf({ clock }: ClockEdge): number {
    return this.clocks[clock].rising[0];
  }

  private edgesOf({ clock, edge }: ClockEdge): Float64Array[] {
    const { rising, falling } = this.clocks[clock];
    return edge === 'both' ? [rising, falling] : [edge === 'rising' ? rising : falling];
  }
}

/** Whether a clock is running at a time after its start. Asked for ascending times. */
class RunningCursor {
  private at = 0;

  constructor(private readonly clock: Clock) {}

  has(time: number): boolean {
    const { rising, period } = this.clock;
    this.at = seek(rising, time, this.at);
    const next = this.at < rising.length ? rising[this.at] : time;
    return next - rising[Math.max(0, this.at - 1)] <= MAX_PAUSE * period;
  }
}
