import { ClockFits, type Edge } from '../../../../services/waveform/clockFits';
import type { Clock } from '../../../../services/waveform/clocks';

// Pseudorandom, always the same.
let random = 11;
const below = (limit: number) => {
  random = (random * 48271) % 2147483647;
  return random % limit;
};

function clockOf(period: number, first: number, edges: number): Clock {
  const rising = Float64Array.from({ length: edges }, (_, i) => first + i * period);
  return { varIndex: 0, period, rising, falling: rising.map((time) => time + period / 2) };
}

/** Which changes miss the edges, of about this part of all. */
const MISSES: Record<string, (part: number, count: number) => (change: number) => boolean> = {
  random: (part) => () => below(10_000) < part * 10_000,
  periodic: (part) => {
    const [step, phase] = [Math.round(1 / part), below(20)];
    return (change) => (change + phase) % step === 0;
  },
  'in one place': (part, count) => {
    const from = below(Math.floor(count * (1 - part)));
    return (change) => change >= from && change < from + part * count;
  },
  'in a few places': (part, count) => {
    const phase = below(count);
    return (change) => ((change + phase) % (count / 4)) / (count / 4) < part;
  },
};

describe('the quick look at a sample', () => {
  it.each(Object.keys(MISSES))('keeps all clocks that fit, with %s misses', (kind) => {
    let [fitting, unfitting] = [0, 0];
    for (let trial = 0; trial < 400; trial++) {
      const count = 130 + below(4000);
      const clock = clockOf(10, 10, count + 1);
      const isMiss = MISSES[kind]([0.02, 0.04, 0.047, 0.05, 0.06][trial % 5], count);
      const edge: Edge = trial % 2 ? 'rising' : 'falling';
      let misses = 0;
      const times = clock[edge].slice(1).map((time, change) => {
        const isOff = isMiss(change);
        misses += isOff ? 1 : 0;
        return isOff ? time + 1 : time;
      });
      const fit = new ClockFits([clock], 10).best(times, [0]);
      if (misses <= 0.05 * count) {
        fitting++;
        expect(fit).toEqual({ clock: 0, edge, hits: count - misses, changes: count, misses });
      } else {
        unfitting++;
        expect(fit).toBeUndefined();
      }
    }
    expect(fitting).toBeGreaterThan(150);
    expect(unfitting).toBeGreaterThan(20);
  });

  it('and the order of the clocks do not change which one is found', () => {
    const clocks = Array.from({ length: 40 }, (_, i) =>
      clockOf(4 + 2 * (i % 13), 2 + below(6), 300 + below(600))
    );
    const all = clocks.map((_, i) => i);
    const fits = new ClockFits(clocks, 2);
    for (let trial = 0; trial < 200; trial++) {
      const { rising } = clocks[below(clocks.length)];
      const part = 1 + below(100);
      const times = rising
        .filter(() => below(100) < part)
        .map((time) => (below(100) < 3 ? time + 1 : time));
      // Each clock on its own, and the best of these.
      const single = all.flatMap((clock) => fits.best(times, [clock]) ?? []);
      const best = single.reduce<typeof single>(
        ([before], fit) => [before ? (fits.best(times, [fit.clock], before) ?? before) : fit],
        []
      )[0];
      expect(fits.best(times, all)).toEqual(best);
      expect(fits.best(times, [...all].reverse())).toEqual(best);
    }
  });

  it('nor when two clocks explain it as well', () => {
    const [clock, other] = [clockOf(10, 10, 50), clockOf(10, 10, 50)];
    other.rising[49] += 2;
    const fits = new ClockFits([clock, other], 10);
    const times = Float64Array.of(20, 50, 70, 90);
    expect(fits.best(times, [0, 1])?.clock).toBe(0);
    expect(fits.best(times, [1, 0])?.clock).toBe(0);
  });
});
