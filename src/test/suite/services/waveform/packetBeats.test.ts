import {
  LAST_BEAT,
  TRUNCATED_FRAME,
  type WaveSignalData,
} from '../../../../shared/messages/waveform';
import type { ResolvedFormat, ResolvedSection } from '../../../../shared/packetFormat';
import { findBeats, signalIdsOf } from '../../../../services/waveform/packetBeats';
import { clock, placesOf, vector, wordAt } from './streamSignals';

const field = (name: string, lsb: number, width: number) => ({
  name,
  path: name,
  lsb,
  width,
  type: 'uint',
  description: '',
});

function format(...beats: Array<Partial<ResolvedSection> & { name: string }>): ResolvedFormat {
  return {
    name: 'test',
    description: '',
    dataWidth: 8,
    busTypes: [],
    extends: [],
    beats: beats.map((beat) => ({ description: '', count: 1, signals: {}, ...beat })),
  };
}

/** A header with a length, and as many beats as it says. */
const counted = format(
  { name: 'header', signals: { data: [field('length', 0, 4)] } },
  { name: 'body', count: { field: 'length', perBeat: 1, add: 0 } }
);
const open = format({ name: 'header' }, { name: 'body', count: 'untilLast' });

const CLOCK = 1;
const VALID = 2;
const READY = 3;
const LAST = 4;
const DATA = 5;
const RESET = 6;

type Changes = Array<[number, string]>;
const HIGH: Changes = [[0, '1']];

/** Runs the stream with the signals given; the clock rises at 10, 20, 30 and so on. */
function run(
  signals: {
    clock?: WaveSignalData;
    valid?: Changes;
    ready?: Changes;
    last?: Changes;
    data?: Changes;
    reset?: Changes;
  },
  { edges = 6, layout = open, asLogic = false } = {}
) {
  const { valid = HIGH, ready, last, data = [[0, '00000001']], reset } = signals;
  const loaded = [
    signals.clock ?? clock(CLOCK, edges),
    vector(VALID, valid, asLogic),
    vector(DATA, data, asLogic),
    ...(ready ? [vector(READY, ready, asLogic)] : []),
    ...(last ? [vector(LAST, last, asLogic)] : []),
    ...(reset ? [vector(RESET, reset, asLogic)] : []),
  ];
  const beats = findBeats(
    loaded,
    {
      clock: CLOCK,
      valid: VALID,
      ports: { tdata: DATA },
      ...(ready && { ready: READY }),
      ...(last && { last: LAST }),
      ...(reset && { reset: { signalId: RESET, activeLow: true } }),
    },
    layout
  );
  return {
    beats,
    spans: Array.from(beats.ends, (end, i) => [beats.starts[i], end]),
    words: Array.from(beats.ends, (_, i) => wordAt(beats.ports.tdata, i)),
    places: placesOf(beats, layout),
    flags: Array.from(beats.flags),
  };
}

describe('findBeats', () => {
  describe('acceptance', () => {
    it('takes the values just before the edge', () => {
      const { spans, words } = run(
        {
          valid: [
            [0, '0'],
            [10, '1'],
            [30, '0'],
          ],
          data: [
            [0, '00000000'],
            [10, '00000001'],
            [20, '00000010'],
            [30, '00000011'],
          ],
        },
        { edges: 4 }
      );
      expect(spans).toEqual([
        [10, 20],
        [20, 30],
      ]);
      expect(words).toEqual(['00000001', '00000010']);
    });

    it('waits for ready, and offers the beat since valid went high', () => {
      const { spans } = run({
        valid: [
          [0, '0'],
          [12, '1'],
          [50, '0'],
        ],
        ready: [
          [0, '0'],
          [30, '1'],
        ],
      });
      // Accepted at 40, then offered again until 50.
      expect(spans).toEqual([
        [12, 40],
        [40, 50],
      ]);
    });

    it('starts a beat with its data when that changes after the edge', () => {
      const { spans } = run(
        {
          data: [
            [0, '00000001'],
            [11, '00000010'],
          ],
        },
        { edges: 3 }
      );
      expect(spans).toEqual([
        [0, 10],
        [11, 20],
        [20, 30],
      ]);
    });

    it.each(['x', 'z', 'u'])('accepts nothing while valid or ready is %s', (state) => {
      const unknown: Changes = [
        [0, state],
        [25, '1'],
      ];
      expect(run({ valid: unknown }, { edges: 3 }).spans).toEqual([[25, 30]]);
      expect(run({ ready: unknown }, { edges: 3 }).spans).toEqual([[0, 30]]);
    });

    it('accepts nothing without a clock that rises', () => {
      expect(run({ clock: vector(CLOCK, []) }).spans).toEqual([]);
      expect(run({ clock: vector(CLOCK, [[0, '1']]) }).spans).toEqual([]);
      expect(run({ clock: vector(CLOCK, [[0, 'x']]) }).spans).toEqual([]);
    });

    it('takes an edge from x to 1, but not the first value or 1 to h', () => {
      const startsUnknown = vector(CLOCK, [
        [0, '1'],
        [10, 'x'],
        [20, '1'],
        [25, 'h'],
        [30, 'x'],
        [35, '0'],
        [40, '1'],
      ]);
      expect(run({ clock: startsUnknown }).spans).toEqual([
        [0, 20],
        [20, 40],
      ]);
    });

    it('reads h and l as levels', () => {
      const { spans, flags } = run({ valid: [[0, 'h']], last: [[0, 'h']] }, { edges: 1 });
      expect(spans).toEqual([[0, 10]]);
      expect(flags).toEqual([LAST_BEAT]);
    });

    it('ignores signals that are no bits', () => {
      const real: WaveSignalData = {
        signalId: DATA,
        kind: 'real',
        times: Float64Array.of(0),
        values: Float64Array.of(1),
      };
      const signals = { clock: CLOCK, valid: VALID, ports: { tdata: DATA } };
      const beats = findBeats([clock(CLOCK, 1), vector(VALID, HIGH), real], signals, open);
      expect(beats.ends).toHaveLength(1);
      expect(beats.ports).toEqual({});
      const noValid = findBeats([clock(CLOCK, 1), { ...real, signalId: VALID }], signals, open);
      expect(noValid.ends).toHaveLength(0);
    });
  });

  describe('words', () => {
    it.each([
      ['binary', false],
      ['logic', true],
    ])('reads widths that are no multiple of 8 from %s signals', (_kind, asLogic) => {
      const { beats, words } = run(
        {
          data: [
            [0, '10110000001'],
            [10, '01111111110'],
          ],
        },
        { edges: 2, asLogic }
      );
      expect(beats.ports.tdata).toMatchObject({ kind: 'binary', width: 11 });
      expect(beats.ports.tdata.values).toHaveLength(4);
      expect(words).toEqual(['10110000001', '01111111110']);
    });

    it('is binary when only words outside the beats are unknown', () => {
      const { beats } = run(
        {
          valid: [
            [0, '0'],
            [10, '1'],
            [20, '0'],
          ],
          data: [
            [0, 'xxx'],
            [10, '101'],
            [20, 'xxx'],
          ],
        },
        { edges: 3 }
      );
      expect(beats.ports.tdata).toEqual({ kind: 'binary', width: 3, values: Uint8Array.of(5) });
    });

    it('is logic when a word is unknown, or missing before the first change', () => {
      const unknown = run({
        data: [
          [0, '1x0'],
          [10, '101'],
        ],
      });
      expect(unknown.beats.ports.tdata.kind).toBe('logic');
      expect(unknown.words.slice(0, 2)).toEqual(['1x0', '101']);
      expect(run({ data: [[15, '101']] }).words.slice(0, 2)).toEqual(['xxx', '101']);
    });
  });

  describe('frames', () => {
    const last: Changes = [
      [0, '0'],
      [20, '1'],
      [30, '0'],
    ];

    it('ends a frame with last', () => {
      const { places, flags } = run({ last }, { edges: 5 });
      expect(places).toEqual(['header 0', 'body 0', 'body 1', 'header 0', 'body 0']);
      // The end of the file is no end of a frame.
      expect(flags).toEqual([0, 0, LAST_BEAT, 0, 0]);
    });

    it('reads the count from a field', () => {
      const { places, flags } = run({ data: [[0, '00000010']], last }, { layout: counted });
      expect(places.slice(0, 3)).toEqual(['header 0', 'body 0', 'body 1']);
      expect(flags[2]).toBe(LAST_BEAT);
    });

    it.each([
      ['partly', 2, ['header 0', 'body 0', 'body 1']],
      ['wholly', 8, ['header 0', 'trailing 0', 'trailing 1']],
    ])('reads bits as 0 that are %s above the width of the data', (_name, lsb, expected) => {
      const wide = format(
        { name: 'header', signals: { data: [field('length', lsb, 16)] } },
        { name: 'body', count: { field: 'length', perBeat: 1, add: 0 } }
      );
      for (const asLogic of [false, true]) {
        const { places } = run({ data: [[0, '1011']], last }, { layout: wide, asLogic });
        expect(places.slice(0, 3)).toEqual(expected);
      }
    });

    it('marks all beats of a truncated frame', () => {
      const { places, flags } = run(
        { data: [[0, '00000100']], last },
        { layout: counted, edges: 4 }
      );
      expect(places.slice(0, 3)).toEqual(['header 0', 'body 0', 'body 1']);
      expect(flags).toEqual([TRUNCATED_FRAME, TRUNCATED_FRAME, TRUNCATED_FRAME | LAST_BEAT, 0]);
    });

    it('marks a frame truncated when a section is missing, but not one until the last beat', () => {
      const onlyHeader: Changes = [[0, '1']];
      expect(run({ last: onlyHeader }, { layout: counted, edges: 1 }).flags).toEqual([
        TRUNCATED_FRAME | LAST_BEAT,
      ]);
      expect(run({ last: onlyHeader }, { layout: open, edges: 1 }).flags).toEqual([LAST_BEAT]);
    });

    it('numbers the beats after the last section', () => {
      const { places, flags } = run({ data: [[0, '00000000']], last }, { layout: counted });
      expect(places.slice(0, 3)).toEqual(['header 0', 'trailing 0', 'trailing 1']);
      expect(flags.slice(0, 3)).toEqual([0, 0, LAST_BEAT]);
    });

    it.each([
      ['binary', '00000001', ['header 0', 'body 0', 'trailing 0']],
      ['with an unknown count', '0000000x', ['header 0', 'trailing 0', 'trailing 1']],
      ['with unknown bits elsewhere', 'xxxx0001', ['header 0', 'body 0', 'trailing 0']],
    ])('takes no beats for an unreadable count: %s', (_name, bits, expected) => {
      const { places } = run({ data: [[0, bits]], last }, { layout: counted });
      expect(places.slice(0, 3)).toEqual(expected);
    });

    it('ends a frame without last when its sections are complete', () => {
      const { places, flags } = run({ data: [[0, '00000001']] }, { layout: counted, edges: 5 });
      expect(places).toEqual(['header 0', 'body 0', 'header 0', 'body 0', 'header 0']);
      expect(flags).toEqual([0, LAST_BEAT, 0, LAST_BEAT, 0]);
    });

    it('goes on without last while a section takes the beats until the last', () => {
      const { places, flags } = run({}, { edges: 4 });
      expect(places).toEqual(['header 0', 'body 0', 'body 1', 'body 2']);
      expect(flags).toEqual([0, 0, 0, 0]);
    });

    it('comes to an end with a format that takes no beats', () => {
      const { places, flags } = run({}, { layout: format({ name: 'none', count: 0 }), edges: 2 });
      expect(places).toEqual(['trailing 0', 'trailing 0']);
      expect(flags).toEqual([LAST_BEAT, LAST_BEAT]);
    });
  });

  describe('reset', () => {
    const data: Changes = [[0, '00000100']];

    it('ends a frame without a mark and accepts nothing while it is active', () => {
      const { spans, places, flags } = run(
        {
          data,
          reset: [
            [0, '1'],
            [20, '0'],
            [35, '1'],
          ],
        },
        { layout: counted, edges: 5 }
      );
      expect(spans).toEqual([
        [0, 10],
        [10, 20],
        [35, 40],
        [40, 50],
      ]);
      expect(places).toEqual(['header 0', 'body 0', 'header 0', 'body 0']);
      expect(flags).toEqual([0, LAST_BEAT, 0, 0]);
    });

    it('ends a frame also when it is over before the next edge', () => {
      const reset: Changes = [
        [0, '1'],
        [22, '0'],
        [28, '1'],
      ];
      const { places } = run({ data, reset }, { layout: counted, edges: 4 });
      expect(places).toEqual(['header 0', 'body 0', 'header 0', 'body 0']);
    });

    it('is not active while it is unknown', () => {
      expect(run({ data, reset: [[0, 'x']] }, { edges: 2 }).spans).toHaveLength(2);
    });
  });

  it('lists the signals to load', () => {
    expect(
      signalIdsOf({
        clock: 1,
        reset: { signalId: 6, activeLow: true },
        valid: 2,
        last: 4,
        ports: { tdata: 5 },
      })
    ).toEqual([1, 6, 2, 4, 5]);
  });
});
