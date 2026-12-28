/**
 * Concludes from the times of the changes which clock a signal belongs to. A waveform does not say
 * it, so the answers are good guesses, and `unsure` where another clock could be right as well.
 * Pure.
 */

import type { WaveClock, WaveClockDomain, WaveHierarchy } from '../../shared/messages/waveform';
import { EdgeCursor, seek } from './clockEdges';
import { ClockFits, isPromising, type Fit } from './clockFits';
import { CLOCK_LIMITS, findClocks, type Clock, type FoundClocks } from './clocks';
import { loadInBlocks, type LoadSignals } from './loadInBlocks';

export interface ClockDomainAnswer {
  clocks: WaveClock[];
  domains: WaveClockDomain[];
  isIncomplete?: true;
}

/** Signals in memory at a time. */
const BLOCK = 200;

/** The part of the changes that may be on no edge of any clock when several feed a signal. */
const MAX_UNMIXED = 0.05;

/** What there is in the scopes of a signal, or in the nearest scopes around them with any. */
interface Near {
  clocks: Set<number>;
  /** In a nearest scope without any other clock. */
  doubtful: Set<number>;
  /** Doubtful as well, but beside a clock. */
  beside: Set<number>;
}

export class ClockDomains {
  private readonly found: FoundClocks;
  /** The clocks and the doubtful ones with a variable in the scope. */
  private readonly clocksIn = new Map<number, Set<number>>();
  /** Of the clocks, and of the doubtful ones. Their indices follow. */
  private readonly all: number[];
  private readonly doubtful: number[];
  /** The first rising edge of all clocks. */
  private readonly start: number;
  private readonly fits: ClockFits;
  private anyRising: Float64Array | undefined;

  constructor(
    private readonly hierarchy: WaveHierarchy,
    private readonly load: LoadSignals,
    limits = CLOCK_LIMITS
  ) {
    this.found = findClocks(hierarchy, load, limits);
    const { clocks, doubtful, clockOf } = this.found;
    this.all = clocks.map((_, index) => index);
    this.doubtful = doubtful.map((_, index) => clocks.length + index);
    this.start = clocks.reduce((first, { rising }) => Math.min(first, rising[0]), Infinity);
    this.fits = new ClockFits([...clocks, ...doubtful], this.start);
    for (const { scope, signalId } of hierarchy.vars) {
      const clock = clockOf.get(signalId);
      if (clock !== undefined) {
        this.clocksIn.set(scope, (this.clocksIn.get(scope) ?? new Set()).add(clock));
      }
    }
  }

  answer(signalIds: readonly number[]): ClockDomainAnswer {
    const { clocks, isIncomplete } = this.found;
    return {
      clocks: clocks.map(({ varIndex, period }) => ({ varIndex, period })),
      domains: this.domainsOf([...new Set(signalIds)]),
      ...(isIncomplete && { isIncomplete }),
    };
  }

  private domainsOf(signalIds: number[]): WaveClockDomain[] {
    const domains: WaveClockDomain[] = [];
    const others: number[] = [];
    for (const signalId of signalIds) {
      const clock = this.found.clockOf.get(signalId);
      if (clock === undefined || this.isDoubtful(clock)) {
        others.push(signalId);
      } else {
        domains.push({ signalId, kind: 'clock', clock });
      }
    }
    const near = this.nearOf(new Set(others));
    loadInBlocks(others, this.load, { signals: BLOCK }, ({ signalId, times }) =>
      domains.push({ signalId, ...this.judge(times, near.get(signalId)!) })
    );
    return domains;
  }

  private isDoubtful(clock: number): boolean {
    return clock >= this.found.clocks.length;
  }

  private nearOf(signalIds: ReadonlySet<number>): Map<number, Near> {
    const near = new Map<number, Near>();
    for (const { signalId, scope } of this.hierarchy.vars) {
      if (!signalIds.has(signalId)) {
        continue;
      }
      const { clocks, doubtful, beside } = near.get(signalId) ?? {
        clocks: new Set(),
        doubtful: new Set(),
        beside: new Set(),
      };
      near.set(signalId, { clocks, doubtful, beside });
      let isNearest = true;
      for (let around = scope; ; around = this.hierarchy.scopes[around].parent) {
        const found = [...(this.clocksIn.get(around) ?? [])];
        const sound = found.filter((clock) => !this.isDoubtful(clock));
        sound.forEach((clock) => clocks.add(clock));
        if (isNearest) {
          const to = sound.length > 0 ? beside : doubtful;
          found.filter((clock) => this.isDoubtful(clock)).forEach((clock) => to.add(clock));
        }
        isNearest &&= found.length === 0;
        if (around < 0 || sound.length > 0) {
          break;
        }
      }
    }
    return near;
  }

  private judge(times: Float64Array, near: Near) {
    // Without clocks: whether it changes at all.
    const from = seek(times, this.start === Infinity ? 1 : this.start);
    if (from === times.length) {
      return { kind: 'constant' } as const;
    }
    const nearClocks = [...near.clocks];
    const nearFit = this.fits.best(times, nearClocks);
    const fit = nearFit ?? this.fits.best(times, this.all);
    if (!fit) {
      return { kind: this.isMixed(times, from) ? 'mixed' : 'none' } as const;
    }
    const { clock, edge, hits, changes } = fit;
    const isSure =
      (nearFit
        ? this.fits.isSure(times, fit, nearClocks) && !this.isForeign(times, fit, near.clocks)
        : !this.found.isIncomplete && this.fits.isSure(times, fit, this.all)) &&
      !this.isDoubted(times, fit, near);
    return { kind: isSure ? 'sure' : 'unsure', clock, edge, hits, changes } as const;
  }

  /** Whether a clock that is not near is the better explanation, as for an input of a module. */
  private isForeign(times: Float64Array, fit: Fit, near: ReadonlySet<number>): boolean {
    const others = this.all.filter((clock) => !near.has(clock));
    const better = this.fits.best(times, others, fit);
    return better !== undefined && this.fits.isSure(times, better, [...near]);
  }

  /** Whether a doubtful clock can be the right one. */
  private isDoubted(times: Float64Array, fit: Fit, near: Near): boolean {
    const isNear = near.clocks.has(fit.clock);
    return (
      [...near.doubtful].some((index) => {
        const { rising, falling } = this.found.doubtful[index - this.found.clocks.length];
        // With fewer edges it cannot have made all these changes.
        return rising.length + falling.length >= fit.hits;
      }) ||
      this.fits.best(times, [...near.beside]) !== undefined ||
      this.fits.best(times, this.doubtful, isNear ? fit : undefined) !== undefined
    );
  }

  private isMixed(times: Float64Array, from: number): boolean {
    this.anyRising ??= risingOfAll(this.found.clocks);
    const cursor = new EdgeCursor(this.anyRising);
    let left = Math.floor(MAX_UNMIXED * (times.length - from));
    if (!isPromising(times, from, [this.anyRising], left)) {
      return false;
    }
    for (let change = from; change < times.length; change++) {
      if (!cursor.has(times[change]) && --left < 0) {
        return false;
      }
    }
    return true;
  }
}

/** Ascending; an edge of several clocks is there as often, which does not matter for searching. */
function risingOfAll(clocks: readonly Clock[]): Float64Array {
  const edges = new Float64Array(clocks.reduce((sum, { rising }) => sum + rising.length, 0));
  let to = 0;
  for (const { rising } of clocks) {
    edges.set(rising, to);
    to += rising.length;
  }
  return edges.sort();
}
