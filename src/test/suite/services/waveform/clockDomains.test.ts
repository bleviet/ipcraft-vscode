import { CLOCK_LIMITS, isClockName } from '../../../../services/waveform/clocks';
import {
  at,
  clock,
  domainsIn,
  EDGES,
  every,
  inverse,
  type Changes,
  type Design,
} from './clockDesign';
import { vector } from './streamSignals';

describe('the names of clocks', () => {
  it.each([
    ...[
      'clk',
      'CLK',
      'aclk',
      's_axi_aclk',
      'clk_i',
      'sysClk',
      'CLK100MHZ',
      'clock',
      'pixel_clock_2x',
    ],
    ...['ck', 'ck_p', 'cp', 'clk_n', 'clk_gated', 'clk_div2', 'clk_div_4', 'clkDiv8', 'tx_clkout1'],
    ...['clk_div', 'div_clk', 'DIVCLK', 'sck', 'i2s_sck', 'tck', 'TCK'],
  ])('%s is one', (name) => expect(isClockName(name)).toBe(true));

  it.each([
    ...['clk_en', 'clkEn', 'aclken', 'clock_enable', 'clk_count', 'clkcnt', 'clk_sel'],
    ...['clk_locked', 'pll_locked', 'pll_clk_valid', 'rst_clk', 'clocked', 'block', 'pack', 'back'],
    ...['stick', 'cpu', 'data', ''],
  ])('%s is none', (name) => expect(isClockName(name)).toBe(false));
});

describe('the clocks', () => {
  it('are those with a name and a steady pace, the shallow ones first', () => {
    const { clocks } = domainsIn({
      'tb.dut.core.clk': clock(14),
      'tb.dut.clk_n': clock(22),
      'tb.dut.clk_p': clock(26),
      'tb.dut.clk_en': clock(80),
      'tb.dut.clk_count': clock(160),
      'tb.dut.pll_locked': at(100),
      'tb.dut.bus_clk': vector(
        0,
        clock(10).map(([time, bit]) => [time, `0${bit}`])
      ),
      'tb.few_clk': clock(10, { edges: 7 }),
      'tb.odd_clk': at(
        ...[1, 2, 5, 9, 15, 23, 24, 40, 42, 60, 61, 90, 99, 130, 131, 170, 190, 200]
      ).map(([time, bits]) => [time, bits.slice(-1)]),
      'tb.eight_clk': clock(10, { edges: 8 }),
    });
    expect(clocks).toEqual([
      'tb.eight_clk 10',
      'tb.dut.clk_p 26',
      'tb.dut.clk_n 22',
      'tb.dut.core.clk 14',
    ]);
  });

  it('are the shallow ones first, also when a deep one is before them in the file', () => {
    const { clocks } = domainsIn({ 'tb.a.core.clk': clock(14), 'tb.b.clk': clock(10) });
    expect(clocks).toEqual(['tb.b.clk 10', 'tb.a.core.clk 14']);
  });

  it('may jitter by a step, and be off for a while', () => {
    const jittering = clock(13, { edges: 60 }).map(([time, bit], i): [number, string] => [
      Math.floor(time) + (i % 3 === 1 ? 1 : 0),
      bit,
    ]);
    const gated = clock(10, { edges: 100 }).filter(([time]) => time % 200 < 170);
    const { clocks } = domainsIn({ 'tb.clk_a': jittering, 'tb.clk_b': gated });
    expect(clocks).toEqual(['tb.clk_a 13', 'tb.clk_b 10']);
  });

  it('stand for their copies and inverses', () => {
    const clk = clock(10);
    const { clocks, of } = domainsIn({
      'tb.clk_n': inverse(clk),
      'tb.clk_p': clk,
      'tb.a.clk': clk,
      'tb.a.b.clk': 'tb.a.clk',
      'tb.a.b.q': at(20, 30),
      'tb.other_clk': clock(10, { first: 13 }),
    });
    expect(clocks).toEqual(['tb.clk_p 10', 'tb.other_clk 10']);
    for (const path of ['tb.clk_n', 'tb.clk_p', 'tb.a.clk', 'tb.a.b.clk']) {
      expect(of(path)).toBe('clock tb.clk_p');
    }
    // The copy in the module makes its clock the near one.
    expect(of('tb.a.b.q')).toBe('sure tb.clk_p rising 2/2');
  });

  it('are found by their pace when no name helps, without enables and counters', () => {
    const count = (bit: number) =>
      at(...every(10 * 2 ** bit, 10 * 2 ** bit, EDGES)).map(([time, bits]): [number, string] => [
        time,
        bits.slice(-1),
      ]);
    const { clocks, of } = domainsIn({
      'tb.count_1': count(1),
      'tb.count_0': count(0),
      'tb.osc': clock(10, { edges: 200 }),
      'tb.count_2': count(2),
      'tb.enable': clock(40),
      'tb.other': clock(14),
    });
    expect(clocks).toEqual(['tb.osc 10', 'tb.other 14']);
    expect(of('tb.count_0')).toBe('sure tb.osc rising 40/40');
  });

  describe('without a name, among many changes', () => {
    /** Longer than the parts that are looked at first. */
    const long = clock(10, { edges: 5000 });
    const irregular = (seed: number): Changes => {
      let [random, time] = [seed, 0];
      return Array.from({ length: 10_000 }, (_, i): [number, string] => {
        random = (random * 48271) % 2147483647;
        time += i === 0 ? 0 : 1 + (random % 97);
        return [time, String(i % 2)];
      });
    };
    const bit = (time: number, i: number): [number, string] => [time, String(i % 2)];
    /** Pulses at a steady pace, but for one in five, which comes at any time. */
    const oneInFive = (isUnsteady: (pulse: number) => boolean): Changes => {
      let [random, time] = [5, 0];
      const pulses = Array.from({ length: 5000 }, (_, pulse) => {
        random = (random * 48271) % 2147483647;
        time += isUnsteady(pulse) ? 12 + (random % 500) : 10;
        return [time, time + 5];
      });
      return [0, ...pulses.flat()].map(bit);
    };

    it.each([
      ['a steady one', long, 10],
      ['one that starts late', [long[0], ...long.filter(([time]) => time > 45_000)] as Changes, 10],
      ['one that is off half of the time', long.filter(([time]) => time % 2000 < 1000), 10],
      ['one in bursts of eight', long.filter(([time]) => time % 160 < 80), 10],
      ['one with an unsteady start', oneInFive((pulse) => pulse < 975), 10],
      ['one with an unsteady end', oneInFive((pulse) => pulse > 4025), 10],
      // The first two and the last two of the 16 parts, though less than a fifth of all.
      ['one with both ends unsteady', oneInFive((pulse) => pulse < 480 || pulse > 4520), 10],
      ['one with an unsteady middle', oneInFive((pulse) => pulse > 2000 && pulse < 2975), 10],
      [
        'one with unsteady pulses all over',
        oneInFive((pulse) => pulse % 5 === 4 && pulse > 200),
        10,
      ],
    ])('finds %s', (_, osc, period) => {
      const others = Object.fromEntries(
        Array.from({ length: 5 }, (_, i) => [`tb.r${i}`, irregular(i + 1)])
      );
      expect(domainsIn({ ...others, 'tb.osc': osc }).clocks).toEqual([`tb.osc ${period}`]);
    });

    it('stops after a number of changes, and says so', () => {
      const signals = Object.fromEntries(
        Array.from({ length: 60 }, (_, i) => [`tb.r${i}`, irregular(i + 1)])
      );
      const design = { 'tb.osc': long, ...signals, 'tb.last_osc': clock(14, { edges: 5000 }) };
      const limited = domainsIn(design, { ...CLOCK_LIMITS, unnamedChanges: 200_000 });
      expect(limited.clocks).toEqual(['tb.osc 10']);
      expect(limited.isIncomplete).toBe(true);
      const all = domainsIn(design);
      expect(all.clocks).toEqual(['tb.osc 10', 'tb.last_osc 14']);
      expect(all.isIncomplete).toBe(false);

      expect(limited.searched.length).toBeGreaterThanOrEqual(20);
      expect(limited.searched.length).toBeLessThanOrEqual(21);
    });
  });

  it.each([
    ['0 and 1', clock(10)],
    ['weak levels', clock(10, { levels: 'lh' })],
    ['X between the levels', clock(10, { levels: 'x1' })],
    ['an unknown start', [[0, 'x'], ...clock(10).slice(1)] as Changes],
    // The first value is no edge: with it, the interval to the first edge would be another one.
    ['a high start', [[0, '1'], [5, '0'], ...clock(10).slice(1)] as Changes],
  ])('have edges to a level from any other: %s', (_, clk) => {
    const { clocks, of } = domainsIn({
      'tb.clk': clk,
      'tb.q': at(20, 50, 70),
      'tb.first': at(10),
    });
    expect(clocks).toEqual(['tb.clk 10']);
    expect(of('tb.q')).toBe('sure tb.clk rising 3/3');
    // The first rising edge is one as any other.
    expect(of('tb.first')).toBe('sure tb.clk rising 1/1');
  });

  it('are none in a file without them', () => {
    const { clocks, of } = domainsIn({ 'tb.a': at(5, 9), 'tb.b': at() });
    expect(clocks).toEqual([]);
    expect(of('tb.a')).toBe('none');
    expect(of('tb.b')).toBe('constant');
  });
});

describe('the domain of a signal', () => {
  /** Rising edges at the same time only every 70. */
  const twoClocks = { 'tb.clk_a': clock(10), 'tb.clk_b': clock(14, { edges: 29 }) };

  it('is the clock on whose edges it changes', () => {
    const { of } = domainsIn({
      ...twoClocks,
      'tb.a': at(...every(10, 20, 30)),
      'tb.b': at(...every(14, 28, 20)),
      'tb.falling': at(...every(10, 25, 20)),
      'tb.both': at(...every(5, 20, 40)),
      'tb.mixed': at(...[...every(20, 20, 15), ...every(28, 28, 10)].sort((x, y) => x - y)),
      'tb.late': at(...every(10, 21, 20)),
      'tb.constant': at(),
    });
    expect(of('tb.a')).toBe('sure tb.clk_a rising 30/30');
    expect(of('tb.b')).toBe('sure tb.clk_b rising 20/20');
    expect(of('tb.falling')).toBe('sure tb.clk_a falling 20/20');
    expect(of('tb.both')).toBe('sure tb.clk_a both 40/40');
    expect(of('tb.mixed')).toBe('mixed');
    expect(of('tb.late')).toBe('none');
    expect(of('tb.constant')).toBe('constant');
  });

  it('is judged by the times also for reals, strings and events', () => {
    const times = Float64Array.from([0, 20, 30, 50]);
    const { of } = domainsIn({
      ...twoClocks,
      'tb.real': { signalId: 0, times, kind: 'real', values: new Float64Array(4) },
      'tb.string': { signalId: 0, times, kind: 'string', values: ['a', 'b', 'c', 'd'] },
      'tb.event': { signalId: 0, times, kind: 'event' },
    });
    for (const path of ['tb.real', 'tb.string', 'tb.event']) {
      expect(of(path)).toBe('sure tb.clk_a rising 3/3');
    }
  });

  it('is unsure after one change beside another clock, and sure without one', () => {
    const design = { 'tb.clk_a': clock(10), 'tb.reset': at(20), 'tb.two': at(20, 50) };
    expect(domainsIn(design).of('tb.reset')).toBe('sure tb.clk_a rising 1/1');
    const beside = domainsIn({ ...design, ...twoClocks });
    expect(beside.of('tb.reset')).toBe('unsure tb.clk_a rising 1/1');
    expect(beside.of('tb.two')).toBe('sure tb.clk_a rising 2/2');
  });

  it('needs more changes the more clocks there are', () => {
    const others = Object.fromEntries(
      [22, 26, 34, 38, 46].map((period) => [`tb.clk_${period}`, clock(period)])
    );
    const design = {
      ...twoClocks,
      ...others,
      'tb.two': at(20, 50),
      'tb.four': at(20, 50, 80, 100),
    };
    const { of } = domainsIn(design);
    expect(of('tb.two')).toBe('unsure tb.clk_a rising 2/2');
    expect(of('tb.four')).toBe('sure tb.clk_a rising 4/4');
  });

  it('allows an asynchronous reset as the one miss, on no edge or on another one', () => {
    const { of } = domainsIn({
      'tb.clk': clock(10),
      'tb.four': at(20, 30, 40, 53, 60),
      'tb.three': at(20, 30, 43, 50),
      'tb.many': at(...every(10, 20, 35), 373, 377),
      'tb.other_edge': at(20, 30, 40, 55, 60),
    });
    expect(of('tb.four')).toBe('sure tb.clk rising 4/5');
    expect(of('tb.three')).toBe('none');
    // 2 of 37 are more than 5 %.
    expect(of('tb.many')).toBe('none');
    expect(of('tb.other_edge')).toBe('sure tb.clk rising 4/5');
  });

  it('is not on both edges because of a few changes that other clocks explain', () => {
    // As `done` of the sample waveforms, which waits for modules of two clocks.
    const { of } = domainsIn({ ...twoClocks, 'tb.done': at(20, 25, 42, 75, 100, 115) });
    expect(of('tb.done')).toBe('none');
  });

  it('is unsure when all changes are on edges of two clocks, as those of a slow timer', () => {
    const { of } = domainsIn({
      'tb.clk_100': clock(10, { edges: 420 }),
      'tb.clk_125': clock(8, { edges: 525 }),
      'tb.microseconds': at(...every(1000, 1000, 4)),
      'tb.divided': at(...every(40, 40, 100)),
    });
    expect(of('tb.microseconds')).toBe('unsure tb.clk_100 rising 4/4');
    expect(of('tb.divided')).toBe('unsure tb.clk_100 rising 100/100');
  });

  it('is unsure when the falling edges of another clock explain all changes too', () => {
    const { of } = domainsIn({
      'tb.clk': clock(10, { edges: 100 }),
      'tb.clk_div2': clock(20, { first: 10, edges: 50 }),
      'tb.q': at(...every(20, 20, 30)),
    });
    expect(of('tb.q')).toBe('unsure tb.clk rising 30/30');
  });

  describe('beside aligned clocks', () => {
    const aligned = {
      'tb.clk_100': clock(10, { edges: 100 }),
      'tb.clk_200': clock(5, { edges: 200 }),
    };
    const domains = domainsIn({
      ...aligned,
      'tb.slow': at(...every(10, 20, 7)),
      'tb.slow_few': at(...every(10, 20, 6)),
      'tb.fast': at(...every(5, 15, 8)),
      'tb.fast_few': at(15, 20, 30),
      'tb.fast_by_accident': at(20, 40, 50, 80),
    });

    it('is the slower one that explains all changes, sure after more of them', () => {
      expect(domains.of('tb.slow')).toBe('sure tb.clk_100 rising 7/7');
      expect(domains.of('tb.slow_few')).toBe('unsure tb.clk_100 rising 6/6');
      expect(domains.of('tb.fast_by_accident')).toBe('unsure tb.clk_100 rising 4/4');
    });

    it('is the faster one after changes that are on no edge of the slower one', () => {
      expect(domains.of('tb.fast')).toBe('sure tb.clk_200 rising 8/8');
      expect(domains.of('tb.fast_few')).toBe('unsure tb.clk_200 rising 3/3');
    });
  });

  it('is not a gated clock that started after the signal had changed', () => {
    const clk = clock(10, { edges: 200 });
    const { of } = domainsIn({
      'tb.clk': clk,
      'tb.clk_gated': [[0, '0'], ...clk.filter(([time]) => time >= 1000)],
      'tb.free': at(...every(10, 20, 190)),
      'tb.gated': at(...every(10, 1010, 90)),
      'tb.core.clk': 'tb.clk_gated',
      'tb.core.q': at(...every(10, 1010, 90)),
    });
    expect(of('tb.free')).toBe('sure tb.clk rising 190/190');
    // It could be one of the other clock with an enable, but not in a module without that clock.
    expect(of('tb.gated')).toBe('unsure tb.clk_gated rising 90/90');
    expect(of('tb.core.q')).toBe('sure tb.clk_gated rising 90/90');
  });

  describe('with clocks in several modules', () => {
    // `few` changes on edges of both.
    const design: Design = {
      'tb.clk_a': clock(10, { edges: 100 }),
      'tb.clk_b': clock(14, { edges: 70 }),
      'tb.few': at(70, 140, 210),
      'tb.a.clk': 'tb.clk_a',
      'tb.a.inner.few': at(70, 140, 210),
      'tb.a.inner.foreign': at(...every(14, 28, 20)),
      'tb.a.crossing': at(...every(10, 20, 20)),
      'tb.b.clk': 'tb.clk_b',
      'tb.b.crossing': 'tb.a.crossing',
      'tb.b.one': at(28),
    };

    it('is a near one before others', () => {
      const { of } = domainsIn(design);
      expect(of('tb.a.inner.few')).toBe('sure tb.clk_a rising 3/3');
      expect(of('tb.b.one')).toBe('sure tb.clk_b rising 1/1');
      expect(of('tb.few')).toBe('unsure tb.clk_b rising 3/3');
      expect(of('tb.a.inner.foreign')).toBe('sure tb.clk_b rising 20/20');
      expect(of('tb.a.crossing')).toBe('sure tb.clk_a rising 20/20');
    });
  });

  it('is asked for once when the page names a signal twice', () => {
    const { found, load } = domainsIn({ 'tb.clk': clock(10), 'tb.q': at(20) });
    load.mockClear();
    expect(found.answer([1, 1, 0]).domains).toHaveLength(2);
    expect(load.mock.calls).toEqual([[[1]]]);
    load.mockClear();
    expect(found.answer([]).clocks).toHaveLength(1);
    expect(load).not.toHaveBeenCalled();
  });
});

describe('the limits', () => {
  const design: Design = {
    'tb.a.clk': clock(10),
    'tb.b.clk': clock(14),
    'tb.c.clk': clock(22),
    'tb.a.q': at(...every(10, 20, 20)),
    'tb.c.q': at(...every(10, 20, 20)),
    'tb.c.own': at(...every(22, 44, 20)),
  };

  it.each([
    ['clocks', { clocks: 2 }],
    ['candidates', { named: 2 }],
    ['edges', { edges: 4 * EDGES }],
  ])('of %s leave a domain sure only for near clocks', (_, limit) => {
    const { clocks, isIncomplete, of } = domainsIn(design, { ...CLOCK_LIMITS, ...limit });
    expect(clocks).toEqual(['tb.a.clk 10', 'tb.b.clk 14']);
    expect(isIncomplete).toBe(true);
    expect(of('tb.a.q')).toBe('sure tb.a.clk rising 20/20');
    expect(of('tb.c.q')).toBe('unsure tb.a.clk rising 20/20');
    expect(of('tb.c.own')).not.toContain('sure');
  });

  it('are not reached by copies', () => {
    const copies = Object.fromEntries(
      Array.from({ length: 200 }, (_, i) => [
        `tb.m${i}.clk`,
        i % 2 ? clock(10) : inverse(clock(10)),
      ])
    );
    const limits = { ...CLOCK_LIMITS, clocks: 2, edges: 4 * EDGES };
    const { clocks, isIncomplete } = domainsIn({ ...copies, 'tb.z.clk': clock(14) }, limits);
    expect(clocks).toEqual(['tb.m0.clk 10', 'tb.z.clk 14']);
    expect(isIncomplete).toBe(false);
  });
});

describe('300 asynchronous clocks', () => {
  // Pseudorandom, always the same.
  let random = 7;
  const below = (limit: number) => {
    random = (random * 48271) % 2147483647;
    return random % limit;
  };
  // Times in steps of 1 ns, so that edges of different clocks are often at the same time.
  const clocks = Array.from({ length: 300 }, (_, i) =>
    clock(26 + 2 * (i % 25), { first: 1 + Math.floor(i / 25), edges: 500 })
  );
  const design: Design = {};
  const own = new Map<string, number>();
  clocks.forEach((changes, i) => {
    design[`tb.clk_${i}`] = changes;
    design[`tb.m${i}.clk`] = changes;
    design[`tb.m${i}.inner.clk`] = changes;
  });
  for (let i = 0; i < 2000; i++) {
    const changes = clocks[i % 300].filter(([, bit]) => bit === '1').slice(1);
    const count = [1, 2, 3, 6, 30, 400][below(6)];
    const picked = new Set(Array.from({ length: count }, () => changes[below(changes.length)][0]));
    const path = [`tb.m${i % 300}.inner.q${i}`, `tb.q${i}`, `other.q${i}`][i % 3];
    design[path] = at(...[...picked].sort((a, b) => a - b));
    own.set(path, i % 300);
  }

  it('are one each with their copies, and no signal is sure of a wrong one', () => {
    const { clocks: found, of, isIncomplete } = domainsIn(design);
    expect(isIncomplete).toBe(false);
    expect(found).toHaveLength(300);
    const wrong: string[] = [];
    let sure = 0;
    own.forEach((index, path) => {
      const [kind, name] = of(path).split(' ');
      if (kind === 'sure') {
        sure++;
        if (name !== `tb.clk_${index}`) {
          wrong.push(`${path}: ${of(path)}`);
        }
      }
    });
    expect(wrong).toEqual([]);
    expect(sure).toBeGreaterThan(1000);
  });
});

describe('no signal is sure of a wrong clock', () => {
  const free = clock(10, { edges: 400 });
  const rises = (from: number, count: number) => every(10, from, count);

  it('because it changes on the first rising edge', () => {
    const { of } = domainsIn({
      'tb.clk': clock(10),
      'tb.one_miss': at(10, 20, 33),
      'tb.two_misses': at(10, 20, 30, 43, 50, 57, 60),
      'tb.all': at(10, 20, 30),
      'tb.before': at(7),
    });
    expect(of('tb.one_miss')).toBe('none');
    expect(of('tb.two_misses')).toBe('none');
    expect(of('tb.all')).toBe('sure tb.clk rising 3/3');
    expect(of('tb.before')).toBe('constant');
  });

  it('because a gated clock runs just while it changes', () => {
    // Open for 20 of every 100 periods; the free registers change in the same transactions.
    const isOpen = (time: number) => time % 1000 >= 200 && time % 1000 < 400;
    const design: Design = {
      'tb.clk': free,
      'tb.clk_gated': free.filter(([time]) => time === 0 || isOpen(time)),
      'tb.state': at(...rises(210, 19), ...rises(1210, 19), ...rises(2210, 19)),
      'tb.u_gated.clk': 'tb.clk_gated',
      'tb.u_gated.data': at(...rises(210, 19), ...rises(1210, 19)),
      'tb.idle': at(...rises(210, 19), 500, 600, 700, 800),
    };
    const { of } = domainsIn(design);
    expect(of('tb.state')).toMatch(/^unsure/);
    expect(of('tb.u_gated.data')).toBe('sure tb.clk_gated rising 38/38');
    expect(of('tb.idle')).toBe('sure tb.clk rising 23/23');
  });

  it.each([60, 400])('because a clock stops after %i edges', (edges) => {
    const { of } = domainsIn({
      'tb.clk_50': clock(20, { edges: 200 }),
      'tb.clk_100': clock(10, { edges }),
      'tb.clk_30': clock(30, { edges: 130 }),
      'tb.of_50': at(...every(20, 40, 9)),
    });
    expect(of('tb.of_50')).not.toBe('sure tb.clk_100 rising 9/9');
    expect(of('tb.of_50')).toBe('sure tb.clk_50 rising 9/9');
  });

  it('because it is an input of a module with another clock', () => {
    const clk200 = clock(5, { edges: 800 });
    const { of } = domainsIn({
      'tb.clk_100': free,
      'tb.clk_200': clk200,
      'tb.u_dst.clk': 'tb.clk_200',
      // A vector port of clk_100, logic on it, and a register of the module.
      'tb.u_dst.bus': at(...rises(20, 300)),
      'tb.u_dst.masked': at(...rises(20, 150)),
      'tb.u_dst.own': at(...every(5, 15, 300)),
      'tb.u_dst.synced': at(...rises(25, 300)),
      'tb.u_slow.clk': 'tb.clk_100',
      'tb.u_slow.fast': at(...every(5, 15, 100)),
      'tb.u_slow.own': at(...rises(20, 100)),
    });
    expect(of('tb.u_dst.bus')).toBe('unsure tb.clk_200 rising 300/300');
    expect(of('tb.u_dst.masked')).toBe('unsure tb.clk_200 rising 150/150');
    expect(of('tb.u_dst.own')).toBe('sure tb.clk_200 rising 300/300');
    // A falling edge is no better explanation than the rising one of the own clock.
    expect(of('tb.u_dst.synced')).toBe('sure tb.clk_200 rising 300/300');
    expect(of('tb.u_slow.fast')).toBe('unsure tb.clk_100 both 100/100');
    expect(of('tb.u_slow.own')).toBe('sure tb.clk_100 rising 100/100');
  });

  describe('because the right one was rejected', () => {
    const slow = every(500, 500, 7);

    it('has too few edges', () => {
      const { clocks, of } = domainsIn({
        'tb.clk': free,
        'tb.clk_slow': clock(500, { edges: 7 }),
        'tb.u.clk': 'tb.clk_slow',
        'tb.u.count': at(...slow),
        'tb.u.few': at(1000, 1500),
        'tb.other.count': at(...slow),
        // More changes than the slow one has edges.
        'tb.free': at(...rises(20, 100)),
      });
      expect(clocks).toEqual(['tb.clk 10']);
      expect(of('tb.u.count')).toBe('unsure tb.clk rising 7/7');
      expect(of('tb.u.few')).toBe('unsure tb.clk rising 2/2');
      expect(of('tb.other.count')).toBe('unsure tb.clk rising 7/7');
      expect(of('tb.free')).toBe('sure tb.clk rising 100/100');
    });

    it('is in the nearest scope, or explains the changes better', () => {
      const { of } = domainsIn({
        'tb.clk': free,
        'tb.clk_slow': clock(500, { edges: 7 }),
        'tb.u.clk': 'tb.clk_slow',
        'tb.u.input': at(1010, 1510, 2010),
        'tb.v.clk': 'tb.clk',
        'tb.v.input': at(...slow),
        // On falling edges of the slow one, but on rising ones of its own.
        'tb.v.own': at(...every(500, 750, 6)),
      });
      expect(of('tb.u.input')).toBe('unsure tb.clk rising 3/3');
      expect(of('tb.v.input')).toBe('unsure tb.clk rising 7/7');
      expect(of('tb.v.own')).toBe('sure tb.clk rising 6/6');
    });

    it('changes its frequency', () => {
      const switching: Changes = [
        ...clock(20, { edges: 60 }),
        ...clock(40, { first: 1240, edges: 60 }).slice(1),
      ];
      const own = switching.filter(([, bit]) => bit === '1').map(([time]) => time);
      const { clocks, of } = domainsIn({
        'tb.clk': free,
        'tb.clk_v': switching,
        'tb.u.clk': 'tb.clk_v',
        'tb.u.count': at(...own),
        'tb.count': at(...own),
      });
      expect(clocks).toEqual(['tb.clk 10']);
      expect(of('tb.u.count')).toBe('unsure tb.clk rising 120/120');
      expect(of('tb.count')).toBe('unsure tb.clk rising 120/120');
    });
  });

  describe('beside an irregular clock gate', () => {
    const isOpen = (time: number) => [1, 2, 4, 7, 11, 12].includes((time / 10) % 17);
    const gated = free.filter(([time], i) => isOpen(i % 2 ? time : time - 5));
    const { clocks, of } = domainsIn({
      'tb.clk': free,
      'tb.u.clk': 'tb.clk',
      'tb.u.clk_g': [[0, '0'], ...gated],
      'tb.u.count': at(...rises(20, 60)),
      'tb.u.few': at(30, 50, 60, 80, 90),
      'tb.u.enable': at(...every(10, 25, 60)),
      'tb.u.gated': at(...gated.filter(([, bit]) => bit === '1').map(([time]) => time)),
      'tb.u.core.clk': 'tb.u.clk_g',
      'tb.u.core.few': at(30, 50, 60, 80, 90),
    });

    it('a register of the free clock is sure', () => {
      expect(clocks).toEqual(['tb.clk 10']);
      expect(of('tb.u.count')).toBe('sure tb.clk rising 60/60');
      expect(of('tb.u.few')).toBe('sure tb.clk rising 5/5');
      expect(of('tb.u.enable')).toBe('sure tb.clk falling 60/60');
    });

    it('one that the gate explains is not, nor any in a module with the gate only', () => {
      expect(of('tb.u.gated')).toMatch(/^unsure tb.clk rising/);
      expect(of('tb.u.core.few')).toBe('unsure tb.clk rising 5/5');
    });
  });

  it.each(['clk_div', 'div_clk', 'DIVCLK', 'sck', 'tck'])('because of the name %s', (name) => {
    const { clocks, of } = domainsIn({
      'tb.clk': free,
      [`tb.${name}`]: clock(40, { edges: 100 }),
      'tb.count': at(...every(40, 80, 90)),
    });
    expect(clocks).toEqual(['tb.clk 10', `tb.${name} 40`]);
    expect(of('tb.count')).toBe(`sure tb.${name} rising 90/90`);
  });

  it('nor unsure because of an enable that is named like a divided clock', () => {
    const pulses = [20, 50, 70, 130, 150, 220, 260, 290, 380].flatMap(
      (time): Changes => [
        [time, '1'],
        [time + 10, '0'],
      ]
    );
    const { clocks, of } = domainsIn({
      'tb.clk': free,
      'tb.clk_div': [[0, '0'], ...pulses],
      'tb.count': at(...rises(20, 10)),
    });
    expect(clocks).toEqual(['tb.clk 10']);
    expect(of('tb.count')).toBe('sure tb.clk rising 10/10');
  });
});

it('a signal with two names is near only to the nearest clocks of each', () => {
  const { of } = domainsIn({
    'tb.clk_a': clock(10),
    'tb.clk_b': clock(14),
    'tb.u.clk': 'tb.clk_a',
    'tb.u.done': at(20),
    'tb.u.inner.clk': 'tb.clk_a',
    'tb.u.inner.done': 'tb.u.done',
  });
  expect(of('tb.u.done')).toBe('sure tb.clk_a rising 1/1');
});
