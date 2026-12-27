import {
  LAST_BEAT,
  TRUNCATED_FRAME,
  TRAILING_SECTION,
  type WaveWords,
} from '../../../../shared/messages/waveform';
import { createBeatWaves } from '../../../../webview/waveform/logic/beatWave';
import { packetFields } from '../../../../webview/waveform/logic/packetFields';
import { valueAt } from '../../../../webview/waveform/logic/rowView';
import { bitsOf, sliceWord } from '../../../../webview/waveform/logic/valueFormat';
import {
  EMPTY,
  HIGH_Z,
  KNOWN,
  NO_BEAT,
  stateOf,
  stateOfRange,
  UNKNOWN,
} from '../../../../webview/waveform/logic/valueState';
import { beatsOf, field, format, section } from './packetData';

describe('the wave of beats', () => {
  // Two beats side by side, a gap, and a frame that is damaged and waits between its beats.
  const beats = beatsOf([
    [0, 10, 0, 0, 0, 0x1234],
    [10, 20, 1, 0, 1, 0x00ff],
    [30, 40, 0, 0, TRUNCATED_FRAME, 1],
    [42, 45, TRAILING_SECTION, 0, LAST_BEAT, 2],
  ]);

  it('holds a beat until the next one of its frame, and ends with the frame', () => {
    const { times, states } = createBeatWaves(beats).packet();
    expect([...times]).toEqual([0, 10, 20, 30, 42, 45]);
    expect([...(states.beats ?? [])]).toEqual([0, 1, NO_BEAT, 2, 3, NO_BEAT]);
    expect(times.map((_, index) => stateOf(states, index))).toEqual(
      Float64Array.from([KNOWN, KNOWN, EMPTY, UNKNOWN, UNKNOWN, EMPTY])
    );
    expect(stateOfRange(states, 1, 3)).toBe(KNOWN);
  });

  it('has a stop at the start of each beat for the packets', () => {
    expect([...createBeatWaves(beats).packet().stops]).toEqual([0, 10, 30, 42]);
  });

  it('has no value between the frames', () => {
    const data = createBeatWaves(beats).packet();
    const values = {
      text: (index: number) => `beat ${data.beats[index]}`,
      shortText: () => null,
    };
    const row = { name: '', scope: '', title: '', isScalar: false, data, values };
    expect(valueAt(row, 12)).toEqual({ text: 'beat 1', state: KNOWN });
    expect(valueAt(row, 25)).toBeNull();
    expect(valueAt(row, 41)?.text).toBe('beat 2');
    expect(valueAt(row, 99)).toBeNull();
  });

  it('holds the last beat of a frame that the end of the file cuts off', () => {
    const { beats: shown } = createBeatWaves(beatsOf([[0, 10, 0, 0, 0, 1]])).packet();
    expect([...shown]).toEqual([0]);
  });

  it('is empty without beats', () => {
    expect(createBeatWaves(beatsOf([])).packet().times).toHaveLength(0);
  });
});

describe('the wave of a field', () => {
  const [head] = packetFields(format(section('a', { data: [field('x', 0, 4)] })));
  const known = (rows: Parameters<typeof beatsOf>[0], more = {}): [number, number, unknown][] => {
    const beats = beatsOf(rows);
    const wave = createBeatWaves(beats).field({ ...head, ...more }, beats.ports.tdata);
    expect(wave.stops).toBe(wave.times);
    return [...wave.times].map((time, index) => [
      time,
      wave.beats[index],
      stateOf(wave.states, index),
    ]);
  };

  it('holds its value until a beat of its section brings another', () => {
    expect(
      known([
        [5, 10, 1, 0, 0, 9],
        [10, 20, 0, 0, 0, 0x12],
        // Other bits of the word do not count, nor do other sections, gaps and trailing beats.
        [30, 40, 0, 0, 0, 0x32],
        [40, 50, 1, 0, 0, 7],
        [50, 60, TRAILING_SECTION, 0, 1, 8],
        [80, 90, 0, 0, 0, 0x33],
        [90, 95, 1, 0, 0, 3],
      ])
    ).toEqual([
      [10, 1, KNOWN],
      [80, 5, KNOWN],
    ]);
  });

  it('holds its value in a truncated frame too', () => {
    expect(
      known([
        [0, 10, 0, 0, 1, 5],
        [10, 20, 0, 0, TRUNCATED_FRAME, 5],
        [20, 30, 0, 0, TRUNCATED_FRAME, 5],
        [30, 40, TRAILING_SECTION, 0, 1, 5],
        [50, 60, 0, 0, 1, 5],
        [70, 80, 0, 0, 1, 6],
      ])
    ).toEqual([
      [0, 0, KNOWN],
      [70, 5, KNOWN],
    ]);
  });

  it('is empty without a beat of its section', () => {
    expect(known([[0, 10, 1, 0, 0, 5]])).toEqual([]);
  });

  it('is computed once', () => {
    const beats = beatsOf([[0, 10, 0, 0, 0, 5]]);
    const waves = createBeatWaves(beats);
    expect(waves.field(head, beats.ports.tdata)).toBe(waves.field(head, beats.ports.tdata));
  });

  /** The bits of the field as text, for each beat. */
  const bitsAt = (words: WaveWords, lsb: number, width: number, count: number): string[] =>
    Array.from({ length: count }, (_, beat) => bitsOf(sliceWord(words, beat, lsb, width), 0));
  const stateOfBits = (bits: string): number =>
    /[^01zhl]/.test(bits) ? UNKNOWN : bits.includes('z') ? HIGH_Z : KNOWN;

  it.each(['binary', 'logic'] as const)('compares all bits of the field, %s', (kind) => {
    let seed = 1;
    const random = (below: number): number => {
      seed = (seed * 48271) % 2147483647;
      return seed % below;
    };
    const COUNT = 40;
    const rows = Array.from({ length: COUNT }, (_, i): Parameters<typeof beatsOf>[0][0] => [
      ...([i * 10, i * 10 + 5, 0, 0, 0, 0] as const),
    ]);
    for (let round = 0; round < 300; round++) {
      const wordWidth = 1 + random(40);
      const size = kind === 'binary' ? Math.ceil(wordWidth / 8) : wordWidth;
      const values = new Uint8Array(COUNT * size);
      for (let at = 0; at < values.length; at++) {
        // Mostly the value of the beat before, so that there is something to hold.
        const isNew = at < size || random(3 * size) === 0;
        const bit = '01xzhl'.charCodeAt(random(6));
        values[at] = isNew ? (kind === 'binary' ? random(256) : bit) : values[at - size];
        if (kind === 'binary' && at % size === 0) {
          values[at] &= 255 >> (8 * size - wordWidth);
        }
      }
      const words: WaveWords = { kind, width: wordWidth, values };
      const lsb = random(wordWidth + 4);
      const width = 1 + random(24);
      const wave = createBeatWaves(beatsOf(rows, { tdata: words })).field(
        { ...head, lsb, width },
        words
      );
      const bits = bitsAt(words, lsb, width, COUNT);
      const expected = bits.flatMap((text, beat) => (text === bits[beat - 1] ? [] : [beat]));
      expect([...wave.beats]).toEqual(expected);
      expect([...wave.times]).toEqual(expected.map((beat) => beat * 10));
      expect(expected.map((_, index) => stateOf(wave.states, index))).toEqual(
        expected.map((beat) => stateOfBits(bits[beat]))
      );
    }
  });
});
