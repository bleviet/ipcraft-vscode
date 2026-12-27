import { wordsBefore, type BitSignal } from '../../../../services/waveform/beatWords';
import { vector, wordAt } from './streamSignals';

/** Repeatable numbers from 0 up to `limit`. */
function randomNumbers(seed: number): (limit: number) => number {
  let state = seed;
  return (limit) => {
    state = (Math.imul(state, 1103515245) + 12345) >>> 0;
    return (state >>> 8) % limit;
  };
}

describe('wordsBefore', () => {
  const widths = [1, 2, 7, 8, 9, 15, 16, 17, 31, 33, 64, 65, 512];

  describe.each([
    ['binary signal', '01', false],
    ['logic signal with two states', '01', true],
    ['logic signal with other states', '01'.repeat(200) + 'xzhluw-', true],
  ])('%s', (_name, letters, asLogic) => {
    it.each(widths)('%i bits', (width) => {
      const random = randomNumbers(width);
      const changes = Array.from({ length: 40 }, (_, i): [number, string] => [
        10 + i * 5,
        Array.from({ length: width }, () => letters[random(letters.length)]).join(''),
      ]);
      const signal = vector(1, changes, asLogic) as BitSignal;
      // Some changes are used several times, some never, and at the time of a change the old value.
      for (const first of [12, 0]) {
        const times = Array.from({ length: 60 }, (_, i) => first + i * 3 + random(3));
        const expected = times.map((time) => {
          const before = changes.filter(([change]) => change < time);
          return before.length > 0 ? before[before.length - 1][1] : 'x'.repeat(width);
        });
        const words = wordsBefore(signal, Float64Array.from(times));
        expect(times.map((_, i) => wordAt(words, i))).toEqual(expected);
        expect(words.width).toBe(width);
        expect(words.kind).toBe(expected.some((w) => /[^01]/.test(w)) ? 'logic' : 'binary');
      }
    });
  });

  it('has no words without times', () => {
    const signal = vector(1, [[0, '1x']]) as BitSignal;
    expect(wordsBefore(signal, new Float64Array(0))).toEqual({
      kind: 'binary',
      width: 2,
      values: new Uint8Array(0),
    });
  });
});
