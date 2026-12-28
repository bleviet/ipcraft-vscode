/** Random registers of known clocks: how often a domain is sure and wrong. */
import { clock, domainsIn, type Changes, type Design } from './clockDesign';

const TRIALS = 120;

/** `reset`: whether half of the signals have one more change at any time. */
const FAMILIES: Record<string, () => Changes[]> = {
  unrelated: () => [
    clock(10, { edges: 300 }),
    clock(14, { edges: 220 }),
    clock(26, { edges: 120 }),
  ],
  aligned: () => [clock(4, { edges: 600 }), clock(8, { edges: 300 }), clock(16, { edges: 150 })],
  'of 125, 100 and 50 MHz': () => [
    clock(8, { edges: 300 }),
    clock(10, { edges: 240 }),
    clock(20, { edges: 120 }),
  ],
  'shifted in phase': () => [
    clock(10, { edges: 300 }),
    clock(10, { first: 15, edges: 300 }),
    clock(20, { edges: 150 }),
  ],
  'with a late one': () => [
    clock(10, { edges: 300 }),
    clock(14, { first: 1008, edges: 150 }),
    clock(20, { edges: 150 }),
  ],
  'with one that stops': () => [
    clock(10, { edges: 60 }),
    clock(14, { edges: 220 }),
    clock(20, { edges: 150 }),
  ],
  'with an irregular gate': () => [
    clock(10, { edges: 300 }),
    // Open for about a third of the periods.
    clock(10, { edges: 300 }).filter(
      ([time]) => time === 0 || (Math.floor(time / 10) ** 2 * 7) % 31 < 10
    ),
    clock(14, { edges: 220 }),
  ],
  'with a gated one': () => [
    clock(10, { edges: 300 }),
    clock(10, { edges: 300 }).filter(([time]) => time === 0 || time % 1000 > 700),
    clock(14, { edges: 220 }),
  ],
};

describe.each(Object.entries(FAMILIES))('registers of clocks %s', (_, clocksOf) => {
  it.each([false, true])('are almost never sure of a wrong one, with resets: %s', (hasReset) => {
    // Pseudorandom, always the same.
    let random = 12345;
    const below = (limit: number) => {
      random = (random * 48271) % 2147483647;
      return random % limit;
    };
    let [sure, wrong] = [0, 0];
    for (let trial = 0; trial < TRIALS; trial++) {
      const design: Design = {};
      const own = new Map<string, number>();
      const clocks = clocksOf();
      clocks.forEach((changes, i) => (design[`tb.clk_${i}`] = changes));
      clocks.forEach((changes, i) => {
        const rises = changes.filter(([, bit]) => bit === '1').map(([time]) => time);
        for (const activity of [5, 30, 90]) {
          const count = [3, 8, Infinity][below(3)];
          const times = new Set(rises.filter(() => below(100) < activity).slice(0, count));
          if (hasReset && below(2)) {
            times.add(1 + below(rises[rises.length - 1]));
          }
          const path = `tb.q${i}_${activity}`;
          const sorted = [0, ...[...times].sort((a, b) => a - b)];
          design[path] = sorted.map((time, k) => [time, String(k % 2)]);
          own.set(path, i);
        }
      });
      const { of } = domainsIn(design);
      own.forEach((index, path) => {
        const [kind, name] = of(path).split(' ');
        if (kind === 'sure') {
          sure++;
          wrong += name === `tb.clk_${index}` ? 0 : 1;
        }
      });
    }
    expect(sure).toBeGreaterThan(TRIALS);
    expect(wrong / sure).toBeLessThanOrEqual(0.01);
  });
});
