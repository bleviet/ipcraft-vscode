import { createRowMoves, type RowMoves } from '../../../../webview/waveform/logic/dropPlace';
import { packetFields } from '../../../../webview/waveform/logic/packetFields';
import { withPacketRows } from '../../../../webview/waveform/logic/packetRows';
import { forEachEntry, type WaveEntry } from '../../../../webview/waveform/logic/rowEntries';
import { nameIndent, ROW_HEIGHT } from '../../../../webview/waveform/logic/rowGeometry';
import {
  createRowList,
  EMPTY_ROW_LIST,
  reduceRowList,
  type RowList,
} from '../../../../webview/waveform/logic/rowList';
import { EMPTY_SELECTION } from '../../../../webview/waveform/logic/selection';
import { field, format, section } from './packetData';
import { showEntries } from './showEntries';

const signal = (varIndex: number): WaveEntry => ({ kind: 'signal', varIndex, radix: 'hex' });
const divider = (id: number): WaveEntry => ({ kind: 'divider', id, name: `${id}` });
const group = (id: number, members: WaveEntry[], isCollapsed = false): WaveEntry => ({
  ...{ kind: 'group', id, name: `G${id}`, origin: null },
  ...{ isCollapsed, members },
});

const listOf = (entries: readonly WaveEntry[]): RowList => ({
  ...EMPTY_ROW_LIST,
  ...createRowList(entries, EMPTY_SELECTION),
});
const movesOf = (list: RowList, keys: number[]): RowMoves => createRowMoves(list, new Set(keys));

/** Parts of a row from its top. */
const TOP = 0.1;
const UPPER = 0.4;
const LOWER = 0.6;
const BOTTOM = 0.9;

/** Points at a part of a row, over the names of a level. */
const pointAt = (moves: RowMoves, row: number, part: number, level: number) =>
  moves.placeAt(nameIndent(level), (row + part) * ROW_HEIGHT);

/** The entries after a drop there; null where nothing can land. */
function drop(list: RowList, keys: number[], row: number, part: number, level = 0) {
  const place = pointAt(movesOf(list, keys), row, part, level);
  if (!place) {
    return null;
  }
  const next = reduceRowList(list, { type: 'drop', keys: new Set(keys), place });
  expect(next).not.toBe(list);
  return showEntries(next.entries);
}

describe('the place under the pointer', () => {
  /** 0, G1 (1, 2), 3, G2- (4), 5; rows 0 to 6 */
  const list = listOf([
    signal(0),
    group(1, [signal(1), signal(2)]),
    signal(3),
    group(2, [signal(4)], true),
    signal(5),
  ]);
  const G2 = ['G2-', 4];

  it.each<[string, number, number, unknown[]]>([
    ['before a row, on its upper half', 0, TOP, [5, 0, ['G1', 1, 2], 3, G2]],
    ['before a row, up to its middle', 0, UPPER, [5, 0, ['G1', 1, 2], 3, G2]],
    ['after a row, on its lower half', 0, LOWER, [0, 5, ['G1', 1, 2], 3, G2]],
    ['before an open group', 1, UPPER, [0, 5, ['G1', 1, 2], 3, G2]],
    ['first in an open group, on the lower half', 1, LOWER, [0, ['G1', 5, 1, 2], 3, G2]],
    ['first in it, on the upper half of the row below', 2, TOP, [0, ['G1', 5, 1, 2], 3, G2]],
    ['between its members', 2, BOTTOM, [0, ['G1', 1, 5, 2], 3, G2]],
    ['before a collapsed group, on its upper quarter', 5, TOP, [0, ['G1', 1, 2], 3, 5, G2]],
    ['last in it, above its middle', 5, UPPER, [0, ['G1', 1, 2], 3, ['G2-', 4, 5]]],
    ['last in it, below its middle', 5, LOWER, [0, ['G1', 1, 2], 3, ['G2-', 4, 5]]],
  ])('is %s', (_, row, part, expected) => {
    expect(drop(list, [5], row, part)).toEqual(expected);
  });

  it('is after a collapsed group on its lower quarter', () => {
    expect(drop(list, [0], 5, BOTTOM)).toEqual([['G1', 1, 2], 3, G2, 0, 5]);
  });

  it('is the end, outside of all groups, below the last row', () => {
    const grouped = listOf([signal(0), group(1, [signal(1)])]);
    expect(drop(grouped, [0], 3, TOP, 1)).toEqual([['G1', 1], 0]);
    expect(drop(grouped, [0], 500, TOP, 1)).toEqual([['G1', 1], 0]);
  });

  it('says where the line and the header are', () => {
    const moves = movesOf(list, [5]);
    expect(pointAt(moves, 0, TOP, 3)).toEqual({
      ...{ parent: null, before: 0 },
      ...{ line: 0, depth: 0, header: -1 },
    });
    expect(pointAt(moves, 2, BOTTOM, 0)).toEqual({
      ...{ parent: -1, before: 2 },
      ...{ line: 3, depth: 1, header: 1 },
    });
    expect(pointAt(moves, 5, UPPER, 0)).toEqual({
      ...{ parent: -2, before: null },
      ...{ line: 6, depth: 1, header: 5 },
    });
  });

  it('changes nothing at the rows themselves', () => {
    const moves = movesOf(list, [3]);
    for (const [row, part] of [
      [3, BOTTOM],
      [4, TOP],
      [4, BOTTOM],
      [5, TOP],
    ]) {
      expect(pointAt(moves, row, part, 0)).toBeNull();
    }
    expect(pointAt(movesOf(list, [1, 2]), 2, BOTTOM, 1)).toBeNull();
    expect(pointAt(movesOf(list, [5]), 7, TOP, 0)).toBeNull();
  });

  it('is there between rows that are not adjacent', () => {
    expect(drop(list, [0, 3], 0, TOP)).toEqual([0, 3, ['G1', 1, 2], G2, 5]);
    expect(drop(list, [0, 3], 4, TOP, 0)).toEqual([['G1', 1, 2], 0, 3, G2, 5]);
    expect(drop(list, [0, 3], 2, BOTTOM, 1)).toEqual([['G1', 1, 0, 3, 2], G2, 5]);
  });
});

describe('the end of nested groups', () => {
  /** G1 (0, G2 (1, G3 (2))), 3; rows 0 to 6 */
  const list = listOf([
    group(1, [signal(0), group(2, [signal(1), group(3, [signal(2)])])]),
    signal(3),
    signal(4),
  ]);

  it.each([
    [0, [['G1', 0, ['G2', 1, ['G3', 2]]], 4, 3]],
    [1, [['G1', 0, ['G2', 1, ['G3', 2]], 4], 3]],
    [2, [['G1', 0, ['G2', 1, ['G3', 2], 4]], 3]],
    [3, [['G1', 0, ['G2', 1, ['G3', 2, 4]]], 3]],
    [9, [['G1', 0, ['G2', 1, ['G3', 2, 4]]], 3]],
  ])('has a place at level %i, from both sides', (level, expected) => {
    expect(drop(list, [4], 5, BOTTOM, level)).toEqual(expected);
    expect(drop(list, [4], 6, TOP, level)).toEqual(expected);
  });

  it('gives the pointer the nearest one', () => {
    const levelAt = (x: number) => movesOf(list, [4]).placeAt(x, 5.9 * ROW_HEIGHT)?.depth;
    expect([-50, 15, 17, 31, 33, 49, 900].map(levelAt)).toEqual([0, 0, 1, 1, 2, 3, 3]);
  });

  it('is left by its last row to the left only', () => {
    expect(drop(list, [2], 5, BOTTOM, 3)).toBeNull();
    // The group is empty then and disappears.
    expect(drop(list, [2], 5, BOTTOM, 2)).toEqual([['G1', 0, ['G2', 1, 2]], 3, 4]);
    expect(drop(list, [2], 6, TOP, 0)).toEqual([['G1', 0, ['G2', 1]], 2, 3, 4]);
  });

  it('is there for a group below its own rows, but not inside of it', () => {
    // Over the names in G3, which is where it is.
    expect(drop(list, [-3], 5, BOTTOM, 3)).toBeNull();
    expect(drop(list, [-3], 5, BOTTOM, 2)).toBeNull();
    expect(drop(list, [-3], 5, BOTTOM, 1)).toEqual([['G1', 0, ['G2', 1], ['G3', 2]], 3, 4]);
  });
});

describe('rows that cannot go somewhere', () => {
  it('do not go into themselves', () => {
    const list = listOf([
      signal(0),
      group(1, [signal(1), group(2, [signal(2)], true), signal(3)]),
      signal(4),
    ]);
    const moves = movesOf(list, [-1]);
    for (const [row, part] of [
      [1, LOWER],
      [2, LOWER],
      [3, UPPER],
      [4, TOP],
    ]) {
      expect(pointAt(moves, row, part, 2)).toBeNull();
    }
    expect([0, 1, 2, 3, 4, 5].map(moves.isMoved)).toEqual([false, true, true, true, true, false]);
    // Not even when only the group inside is where the pointer is.
    expect(pointAt(movesOf(list, [-2]), 3, UPPER, 2)).toBeNull();
  });

  const a = field('a', 0, 4);
  const b = field('b', 4, 4, {
    fields: [field('low', 4, 2, { fields: [field('bit', 4, 1)] }), field('high', 6, 2)],
  });
  const source = (stream: number) => ({
    stream,
    formatKey: 'f',
    fields: packetFields(format(section('all', { data: [a, b] }))),
  });
  const packed = withPacketRows(
    [signal(0), signal(1), signal(2), group(1, [signal(3)])],
    new Map([
      [1, source(0)],
      [2, source(1)],
    ])
  );
  const ids = new Map<string, number>();
  forEachEntry(packed, (entry) => {
    if (entry.kind === 'field' || entry.kind === 'packet') {
      ids.set(`${entry.stream} ${entry.kind === 'field' ? entry.field.name : ''}`, -entry.id);
    }
  });
  const key = (name: string, stream = 0): number => ids.get(`${stream} ${name}`)!;
  const open = (list: RowList, ...keys: number[]): RowList =>
    keys.reduce(
      (each, one) => reduceRowList(each, { type: 'collapse', key: one, isCollapsed: false }),
      list
    );
  /**
   * Rows 0: 0, 1: data 1, 2: packet, 3: a, 4: b, 5: low, 6: bit, 7: high, 8: data 2, 9: packet,
   * 10: a, 11: b-, 12: G1, 13: 3
   */
  const list = open(listOf(packed), key('b'), key('low'));
  const B = ['b', ['low', 'bit'], 'high'];
  const closedB = ['b-', ['low-', 'bit'], 'high'];
  const second = ['2', 'packet', 'a', closedB];
  const rest = [second, ['G1', 3]];

  it('are signals among packet rows', () => {
    const moves = movesOf(list, [0]);
    for (let row = 2; row < 7; row++) {
      expect(pointAt(moves, row, LOWER, 1)).toBeNull();
    }
    expect(pointAt(moves, 1, LOWER, 1)).toBeNull();
    const withGroup = movesOf(list, [-1]);
    expect(pointAt(withGroup, 3, LOWER, 1)).toBeNull();
  });

  it('go beside the data of a stream, at the end of its rows also from the names there', () => {
    expect(drop(list, [3], 1, UPPER, 5)).toEqual([0, 3, ['1', 'packet', 'a', B], second]);
    expect(drop(list, [0], 7, LOWER, 2)).toEqual([['1', 'packet', 'a', B], 0, ...rest]);
  });

  it('are packet rows outside of the rows of their stream', () => {
    const moves = movesOf(list, [key('a')]);
    for (const row of [0, 9, 10, 12, 13, 20]) {
      expect(pointAt(moves, row, LOWER, 1)).toBeNull();
    }
    expect(drop(list, [key('a')], 7, LOWER, 0)).toEqual([0, ['1', 'packet', B, 'a'], ...rest]);
    expect(drop(list, [key('a')], 1, LOWER, 0)).toEqual([0, ['1', 'a', 'packet', B], ...rest]);
  });

  it('are fields in another field than theirs', () => {
    expect(pointAt(movesOf(list, [key('a')]), 4, LOWER, 2)).toBeNull();
    expect(pointAt(movesOf(list, [key('')]), 5, UPPER, 2)).toBeNull();
    expect(pointAt(movesOf(list, [key('high')]), 5, LOWER, 3)).toBeNull();
  });

  it('are not the fields of a field, out of it and back', () => {
    const out = ['1', 'high', 'packet', 'a', ['b', ['low', 'bit']]];
    const place = pointAt(movesOf(list, [key('high')]), 1, LOWER, 1)!;
    const next = reduceRowList(list, { type: 'drop', keys: new Set([key('high')]), place });
    expect(showEntries(next.entries)).toEqual([0, out, ...rest]);
    expect(drop(next, [key('high')], 5, LOWER, 2)).toEqual([
      0,
      ['1', 'packet', 'a', ['b', 'high', ['low', 'bit']]],
      ...rest,
    ]);
    // Also a level further out than it was.
    expect(drop(list, [key('bit')], 7, LOWER, 2)).toEqual([
      0,
      ['1', 'packet', 'a', ['b', 'low', 'high', 'bit']],
      ...rest,
    ]);
  });

  it('go into groups of their stream; such a group goes where all of its rows can', () => {
    const click = (each: RowList, one: number, ctrlKey: boolean): RowList =>
      reduceRowList(each, {
        type: 'click',
        key: one,
        modifiers: { ctrlKey, shiftKey: false, metaKey: false },
      });
    const selected = click(click(list, key('a'), false), key('high'), true);
    const grouped = reduceRowList(selected, { type: 'group' });
    const grouped1 = ['Group 1', 'a', 'high'];
    expect(showEntries(grouped.entries)[1]).toEqual([
      ...['1', 'packet', grouped1],
      ['b', ['low', 'bit']],
    ]);
    const header = grouped.selection.active!;
    expect(drop(grouped, [key('')], 3, LOWER, 2)![1]).toEqual([
      ...['1', ['Group 1', 'packet', 'a', 'high']],
      ['b', ['low', 'bit']],
    ]);
    expect(drop(grouped, [header], 1, LOWER, 1)![1]).toEqual([
      ...['1', grouped1, 'packet'],
      ['b', ['low', 'bit']],
    ]);
    // Only one of its fields comes from there.
    expect(pointAt(movesOf(grouped, [header]), 6, LOWER, 2)).toBeNull();
    expect(pointAt(movesOf(grouped, [header]), 12, LOWER, 0)).toBeNull();
    expect(pointAt(movesOf(grouped, [0]), 3, LOWER, 2)).toBeNull();
  });

  it('are not those that a group has brought into another field', () => {
    const [low, body] = [key('low'), key('a')];
    const both = [body, low].reduce<RowList>(
      (each, one, at) =>
        reduceRowList(each, {
          type: 'click',
          key: one,
          modifiers: { ctrlKey: at === 1, shiftKey: false, metaKey: false },
        }),
      reduceRowList(list, {
        type: 'drop',
        keys: new Set([body]),
        place: { parent: 1, before: null },
      })
    );
    const grouped = reduceRowList(both, { type: 'group' });
    const shown = (...members: unknown[]) => ['1', 'packet', ['b', ...members, 'high']];
    expect(showEntries(grouped.entries)[1]).toEqual(shown(['Group 1', ['low', 'bit'], 'a']));
    const header = grouped.selection.active!;
    expect(drop(grouped, [body], 4, LOWER, 3)![1]).toEqual(shown(['Group 1', 'a', ['low', 'bit']]));
    expect(drop(grouped, [header], 8, LOWER, 2)![1]).toEqual([
      ...['1', 'packet', ['b', 'high', ['Group 1', ['low', 'bit'], 'a']]],
    ]);
    expect(pointAt(movesOf(grouped, [body]), 5, LOWER, 4)).toBeNull();
  });

  it('are moved by their data when they are selected together with rows outside', () => {
    expect(drop(list, [0, key('a'), key('high')], 13, LOWER, 1)).toEqual([
      second,
      ['G1', 3, 0, ['1', 'packet', 'a', B]],
    ]);
    expect(movesOf(list, [key('a'), key('high', 1)]).moved).toEqual(list.entries.slice(1, 3));
  });

  it('are no dividers', () => {
    const divided = listOf([...list.entries, divider(90)]);
    expect(drop(divided, [-90], 4, LOWER, 2)).toEqual([
      ...[0, ['1', 'packet', 'a', ['b', '|90', ['low', 'bit'], 'high']]],
      ...rest,
    ]);
    expect(drop(divided, [-90], 2, UPPER, 2)).toEqual([
      ...[0, ['1', '|90', 'packet', 'a', B]],
      ...rest,
    ]);
  });

  it('are none that are gone', () => {
    const moves = movesOf(list, [-99]);
    expect(moves.moved).toEqual([]);
    expect(pointAt(moves, 0, TOP, 0)).toBeNull();
    expect(moves.placeBeside(1)).toBeNull();
    expect(reduceRowList(list, { type: 'moveRows', direction: 1, isRepeat: false })).toBe(list);
  });

  it('stay when the place has gone in the meantime', () => {
    const move = (parent: number | null, before: number | null) =>
      reduceRowList(list, { type: 'drop', keys: new Set([0]), place: { parent, before } });
    expect(move(-99, null)).toBe(list);
    expect(move(null, -99)).toBe(list);
    // The row is there, but in no group or in another one.
    expect(move(-1, 2)).toBe(list);
    expect(move(null, 3)).toBe(list);
    // Not allowed.
    expect(move(1, null)).toBe(list);
    expect(move(null, 0)).toBe(list);
    expect(move(-1, 3)).not.toBe(list);
  });
});
