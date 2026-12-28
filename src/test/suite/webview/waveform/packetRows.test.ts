import type { ResolvedField } from '../../../../shared/packetFormat/types';
import { packetFields, type PacketField } from '../../../../webview/waveform/logic/packetFields';
import { forEachEntry, type StreamRows } from '../../../../webview/waveform/logic/rowEntries';
import {
  EMPTY_ROW_LIST,
  reduceRowList,
  type RowList,
  type RowListAction,
} from '../../../../webview/waveform/logic/rowList';
import { selectedRadix } from '../../../../webview/waveform/logic/rowRadix';
import { field, format, section } from './packetData';
import { showEntries } from './showEntries';

const run = (list: RowList, ...actions: RowListAction[]): RowList =>
  actions.reduce(reduceRowList, list);
const add = (...varIndices: number[]): RowListAction => ({
  type: 'add',
  request: {
    varIndices,
    groups: [{ origin: null, count: varIndices.length, varIndices, inner: [] }],
  },
});
const rowsOf = (formatKey: string | null, ...fields: ResolvedField[]): StreamRows => ({
  stream: 0,
  formatKey,
  fields: packetFields(format(section('all', { data: fields }))),
});
/** Variable 1 is the data of the stream. */
const setPackets = (rows?: StreamRows): RowListAction => ({
  type: 'setPackets',
  packets: new Map(rows ? [[1, rows]] : []),
});

const a = field('a', 0, 4);
const b = field('b', 4, 4, { fields: [field('low', 4, 2), field('high', 6, 2)] });
const c = field('c', 8, 4);
const first = rowsOf('f', a, b);

const collapseAll = (isCollapsed: boolean): RowListAction => ({ type: 'collapseAll', isCollapsed });

const show = ({ entries }: RowList) => showEntries(entries);
/** The visible row that shows this, by name or variable. */
function keyOf({ rows, keys }: RowList, name: string | number): number {
  const index = rows.findIndex(({ entry }) => {
    switch (entry.kind) {
      case 'signal':
        return entry.varIndex === name;
      case 'field':
        return entry.field.name === name;
      default:
        return entry.kind === name;
    }
  });
  if (index === -1) {
    throw new Error(`no row ${name}`);
  }
  return keys[index];
}
const click = (list: RowList, name: string | number, isAdding = false): RowList =>
  run(list, {
    type: 'click',
    key: keyOf(list, name),
    modifiers: { shiftKey: false, ctrlKey: isAdding, metaKey: false },
  });
const names = ({ rows, selection, keys }: RowList) =>
  rows
    .filter((_, index) => selection.keys.has(keys[index]))
    .map(({ entry }) => showEntries([entry])[0])
    .map((shown) => (Array.isArray(shown) ? shown[0] : shown));

const three = run(EMPTY_ROW_LIST, add(0, 1, 2));
const packed = run(three, setPackets(first));

describe('rows of a packet format', () => {
  it('go below the data, whichever comes first, with sub-fields collapsed', () => {
    const expected = [0, ['1', 'packet', 'a', ['b-', 'low', 'high']], 2];
    expect(show(packed)).toEqual(expected);
    expect(show(run(EMPTY_ROW_LIST, setPackets(first), add(0, 1, 2)))).toEqual(expected);
    expect(packed.rows.map(({ depth }) => depth)).toEqual([0, 0, 1, 1, 1, 0]);
  });

  it('have keys of their own', () => {
    const ids: number[] = [];
    const grouped = run(three, { type: 'selectAll' }, { type: 'group' }, setPackets(first));
    forEachEntry(grouped.entries, (entry) => entry.kind !== 'signal' && ids.push(entry.id));
    expect(new Set(ids).size).toBe(ids.length);
  });

  it('are in view after adding the data last', () => {
    const list = run(EMPTY_ROW_LIST, setPackets(first), add(0), add(1));
    expect(list.reveal).toEqual({ first: 1, last: 4 });
  });

  it('disappear with the format', () => {
    expect(run(packed, setPackets()).entries).toEqual(three.entries);
  });

  it('are only a packet row for an error', () => {
    const error: StreamRows = { stream: 0, formatKey: null, fields: [] };
    expect(show(run(three, setPackets(error)))).toEqual([0, ['1', 'packet'], 2]);
    expect(show(run(three, setPackets(error), setPackets(first)))).toEqual(show(packed));
  });

  it('are new for another format', () => {
    const removed = run(click(packed, 'a'), { type: 'remove' });
    expect(show(removed)).toEqual([0, ['1', 'packet', ['b-', 'low', 'high']], 2]);
    expect(show(run(removed, setPackets(rowsOf('g', c, a))))).toEqual([
      0,
      ['1', 'packet', 'c', 'a'],
      2,
    ]);
  });

  describe('after an edit of the format', () => {
    it('keep their order, radix and state, without the fields that are gone', () => {
      const opened = run(
        click(packed, 'b'),
        { type: 'collapse' },
        { type: 'setRadix', radix: 'binary' }
      );
      const divided = run(click(opened, 'a'), { type: 'insertDivider' });
      const list = run(divided, setPackets(rowsOf('f', { ...b, lsb: 0 }, c)));
      expect(show(list)).toEqual([0, ['1', 'packet', '|', ['b', 'low', 'high'], 'c'], 2]);
      expect(selectedRadix(click(list, 'b'))).toEqual({ radix: 'binary', hasField: true });
      expect(keyOf(list, 'b')).toBe(keyOf(opened, 'b'));
    });

    it('get new fields after the one before them in the format', () => {
      const sub = field('mid', 5, 1);
      const [low, high] = b.fields!;
      const more = { ...b, fields: [sub, low, high] };
      const zero = field('zero', 12, 1);
      const list = run(packed, setPackets(rowsOf('f', zero, a, c, field('d', 9, 1), more)));
      expect(show(list)).toEqual([
        0,
        ['1', 'packet', 'zero', 'a', 'c', 'd', ['b-', 'mid', 'low', 'high']],
        2,
      ]);
    });

    it('stay away when the user removed them', () => {
      const removed = run(click(packed, 'a'), { type: 'remove' });
      const list = run(removed, setPackets(rowsOf('f', a, c, b)));
      expect(show(list)).toEqual([0, ['1', 'packet', 'c', ['b-', 'low', 'high']], 2]);
      const all = run(click(click(packed, 'packet'), 'a', true), { type: 'remove' });
      expect(show(run(all, setPackets(rowsOf('f', c, b))))).toEqual([
        0,
        ['1', 'c', ['b-', 'low', 'high']],
        2,
      ]);
    });

    describe('when the user removed all', () => {
      const all = click(click(click(packed, 'packet'), 'a', true), 'b', true);
      const none = run(all, { type: 'remove' });

      it('stay away after an edit or an error', () => {
        expect(show(none)).toEqual([0, 1, 2]);
        const edited = run(none, setPackets(rowsOf('f', a, b, c)));
        expect(show(edited)).toEqual([0, 1, 2]);
        expect(show(run(edited, setPackets(rowsOf('f', a))))).toEqual([0, 1, 2]);
      });

      it('come back when the user picks the same format, or for another one', () => {
        expect(show(run(none, setPackets({ ...first, isRepeated: true })))).toEqual(show(packed));
        expect(show(run(none, setPackets(rowsOf('g', c))))).toEqual([0, ['1', 'packet', 'c'], 2]);
      });

      it('come back above a divider that is left', () => {
        const divided = run(click(packed, 'packet'), { type: 'insertDivider' });
        const cleared = click(click(click(divided, 'packet'), 'a', true), 'b', true);
        const left = run(cleared, { type: 'remove' });
        expect(show(run(left, setPackets(rowsOf('f', a, c))))).toEqual([0, ['1', '|'], 2]);
        expect(show(run(left, setPackets({ ...first, isRepeated: true })))).toEqual([
          0,
          ['1', 'packet', 'a', ['b-', 'low', 'high'], '|'],
          2,
        ]);
      });
    });

    it('get a new field once when the packet row is in a group', () => {
      const old = run(three, setPackets(rowsOf('f', b)));
      const grouped = run(click(click(old, 'packet'), 'b', true), { type: 'group' });
      const list = run(grouped, setPackets(rowsOf('f', a, b)));
      expect(show(list)).toEqual([0, ['1', ['Group 1', 'packet', 'a', ['b-', 'low', 'high']]], 2]);
      expect(show(run(list, setPackets(rowsOf('f', b))))).toEqual(show(grouped));
    });

    it('keep a field that the user moved into one that is gone', () => {
      const opened = run(click(packed, 'b'), { type: 'collapse' });
      const moved = run(opened, setPackets(rowsOf('f', a, b, c)));
      const list = run(click(click(moved, 'high'), 'c', true), { type: 'group' });
      expect(show(list)).toEqual([
        0,
        ['1', 'packet', 'a', ['b', 'low', ['Group 1', 'high', 'c']]],
        2,
      ]);
      expect(show(run(list, setPackets(rowsOf('f', a, c))))).toEqual([
        0,
        ['1', 'packet', 'a', ['Group 1', 'c']],
        2,
      ]);
    });

    it('stay in the groups of the user, which vanish when empty', () => {
      const grouped = run(click(click(packed, 'packet'), 'a', true), { type: 'group' });
      expect(show(grouped)).toEqual([
        0,
        ['1', ['Group 1', 'packet', 'a'], ['b-', 'low', 'high']],
        2,
      ]);
      expect(show(run(grouped, setPackets(rowsOf('f', a, c, b))))).toEqual([
        0,
        ['1', ['Group 1', 'packet', 'a', 'c'], ['b-', 'low', 'high']],
        2,
      ]);
      const alone = run(click(packed, 'a'), { type: 'group' });
      expect(show(run(alone, setPackets(rowsOf('f', b))))).toEqual([
        0,
        ['1', 'packet', ['b-', 'low', 'high']],
        2,
      ]);
    });
  });
});

describe('what a message changes', () => {
  it('keeps the selection, and gives a lost one to the row above', () => {
    const list = click(packed, 'a');
    expect(names(run(list, setPackets(rowsOf('f', a, c))))).toEqual(['a']);
    const gone = run(list, setPackets(rowsOf('f', c)));
    expect(names(gone)).toEqual(['1']);
    expect(gone.selection.active).toBe(1);
    expect(names(run(click(packed, 2), setPackets()))).toEqual([2]);
    expect(run(packed, setPackets()).selection.keys).toEqual(packed.selection.keys);
  });

  it('keeps a name being edited', () => {
    const list = run(three, { type: 'insertDivider' });
    expect(list.renaming).not.toBeNull();
    expect(run(list, setPackets(first)).renaming).toBe(list.renaming);
  });

  it('asks for no scrolling, and tells the rows before', () => {
    expect(packed.reveal).toBe(three.reveal);
    expect(packed.changedRows).toEqual({ before: three.keys });
    expect(run(packed, setPackets(first)).changedRows).toBe(packed.changedRows);
    expect(run(EMPTY_ROW_LIST, setPackets(first)).changedRows).toBeNull();
  });

  it('selects new rows in a selected group', () => {
    const list = run(three, { type: 'selectAll' }, { type: 'group' }, setPackets(first));
    expect(list.selection.keys.size).toBe(list.rows.length);
  });
});

describe('actions on rows of a packet format', () => {
  it('collapse the data and a field', () => {
    const closed = run(click(packed, 'a'), { type: 'collapse', key: 1 });
    expect(closed.rows).toHaveLength(3);
    expect(closed.selection.active).toBe(1);
    const open = run(click(packed, 'b'), { type: 'collapse' });
    expect(open.rows.map(({ depth }) => depth)).toEqual([0, 0, 1, 1, 1, 2, 2, 0]);
    expect(run(click(packed, 'a'), { type: 'collapse' }).rows).toHaveLength(6);
  });

  it('select the data without its fields, and remove it with them', () => {
    const list = click(packed, 1);
    expect(names(list)).toEqual(['1']);
    expect(show(run(list, { type: 'remove' }))).toEqual([0, 2]);
  });

  it('go on to the next field after removing one', () => {
    const list = run(click(packed, 'a'), { type: 'remove' });
    expect(names(list)).toEqual(['b-']);
  });

  it('take the data along into a group with other rows', () => {
    const list = run(click(click(packed, 'a'), 2, true), { type: 'group' });
    expect(show(list)).toEqual([0, ['Group 1', ['1', 'packet', 'a', ['b-', 'low', 'high']], 2]]);
  });

  it('set the radix of fields, which alone can follow the format', () => {
    const list = click(packed, 'a');
    expect(selectedRadix(list)).toEqual({ radix: 'format', hasField: true });
    const all = run(packed, { type: 'selectAll' });
    expect(selectedRadix(all)).toEqual({ radix: 'mixed', hasField: true });
    const hex = run(all, { type: 'setRadix', radix: 'hex' });
    expect(selectedRadix(hex)).toEqual({ radix: 'hex', hasField: true });
    const back = run(hex, { type: 'setRadix', radix: 'format' });
    expect(selectedRadix(back)?.radix).toBe('mixed');
    expect(selectedRadix(click(back, 0))).toEqual({ radix: 'hex', hasField: false });
    expect(selectedRadix(click(packed, 'packet'))).toBeUndefined();
  });

  it('keep the radix of a selected group away from the fields', () => {
    const grouped = run(packed, { type: 'selectAll' }, { type: 'group' });
    expect(selectedRadix(grouped)).toEqual({ radix: 'hex', hasField: false });
    const list = run(grouped, { type: 'setRadix', radix: 'binary' });
    expect(selectedRadix(list)).toEqual({ radix: 'binary', hasField: false });
    expect(selectedRadix(click(list, 'a'))).toEqual({ radix: 'format', hasField: true });
    expect(selectedRadix(click(list, 1))).toEqual({ radix: 'binary', hasField: false });
  });

  it('get the color of a selected group, or of the data alone', () => {
    const colored = (list: RowList): string[] => {
      const found: string[] = [];
      forEachEntry(list.entries, (entry) => {
        if ('color' in entry && entry.color) {
          found.push(entry.kind === 'field' ? entry.field.name : entry.kind);
        }
      });
      return found;
    };
    const setColor: RowListAction = { type: 'setColor', color: 'cyan' };
    const grouped = run(packed, { type: 'selectAll' }, { type: 'group' }, setColor);
    expect(colored(grouped)).toEqual([
      ...['signal', 'signal', 'packet', 'a', 'b', 'low', 'high', 'signal'],
    ]);
    // A signal is no group: its fields keep their own.
    expect(colored(run(click(packed, 1), setColor))).toEqual(['signal']);
  });

  it('do not rename them', () => {
    expect(run(click(packed, 'a'), { type: 'startRename' }).renaming).toBeNull();
  });
});

describe('any edits of a format, on rows in any arrangement', () => {
  /** Numbers that look random but are the same in every run. */
  const randomFrom = (seed: number): ((below: number) => number) => {
    let state = seed;
    return (below) => {
      state = (state * 48271) % 2147483647;
      return state % below;
    };
  };
  const someFields = (random: (below: number) => number): ResolvedField[] => {
    const pick = (names: string[]): string[] =>
      names
        .filter(() => random(3) > 0)
        .map((name) => ({ name, at: random(100) }))
        .sort((x, y) => x.at - y.at)
        .map(({ name }) => name);
    return pick(['a', 'b', 'c', 'd', 'e']).map((name) =>
      field(name, 0, 4, {
        fields: name < 'd' ? pick(['x', 'y', 'z']).map((sub) => field(sub, 0, 1)) : undefined,
      })
    );
  };
  const pathsOf = (fields: readonly PacketField[]): [path: string, parent: string | null][] =>
    fields.flatMap(({ path, members }) => [
      [path, null],
      ...members.map((sub): [string, string] => [sub.path, path]),
    ]);

  /** The user arranges the rows: selects some, then groups, removes, divides or folds them. */
  function arrange(list: RowList, random: (below: number) => number): RowList {
    const inside = list.keys.filter((_, index) => list.rows[index].depth > 0);
    if (inside.length === 0) {
      return list;
    }
    const clicks = Array.from(
      { length: 1 + random(3) },
      (_, index): RowListAction => ({
        type: 'click',
        key: inside[random(inside.length)],
        modifiers: { shiftKey: false, ctrlKey: index > 0, metaKey: false },
      })
    );
    const actions = [
      'group',
      'group',
      'ungroup',
      'collapse',
      'collapse',
      'insertDivider',
      'remove',
    ];
    const type = actions[random(actions.length)] as 'group';
    return run(list, ...clicks, { type });
  }

  it.each(Array.from({ length: 200 }, (_, index) => index + 1))('sequence %i', (seed) => {
    const random = randomFrom(seed);
    let source = rowsOf('f', ...someFields(random));
    let list = run(three, setPackets(source));
    for (let edit = 0; edit < 6; edit++) {
      for (let i = random(5); i > 0; i--) {
        list = arrange(list, random);
      }
      const shownIn = ({ entries }: RowList): string[] => {
        const paths: string[] = [];
        forEachEntry(entries, (entry) => entry.kind === 'field' && paths.push(entry.field.path));
        return paths;
      };
      let hadRows = false;
      forEachEntry(list.entries, ({ kind }) => {
        hadRows ||= kind === 'field' || kind === 'packet';
      });
      const before = new Set(shownIn(list));
      const hadActive = list.selection.active !== null;
      const known = new Set(pathsOf(source.fields).map(([path]) => path));
      source = rowsOf('f', ...someFields(random));
      list = run(list, setPackets(source));

      const expected = pathsOf(source.fields).filter(
        ([path, parent]) =>
          before.has(path) ||
          // A new field needs the row of its parent, if it has one.
          (hadRows &&
            !known.has(path) &&
            (parent === null || !known.has(parent) || before.has(parent)))
      );
      expect(shownIn(list).sort()).toEqual(expected.map(([path]) => path).sort());

      const ids: number[] = [];
      const current = new Map<string, PacketField>();
      const collect = (fields: readonly PacketField[]): void =>
        fields.forEach((each) => {
          current.set(each.path, each);
          collect(each.members);
        });
      collect(source.fields);
      forEachEntry(list.entries, (entry) => {
        if (entry.kind !== 'signal') {
          ids.push(entry.id);
        }
        if (entry.kind === 'field') {
          expect(entry.field).toBe(current.get(entry.field.path));
        }
      });
      expect(new Set(ids).size).toBe(ids.length);
      if (hadActive) {
        expect(list.keys).toContain(list.selection.active);
      }
    }
  });
});

it('expands and collapses the data and the fields with all others', () => {
  const start = run(EMPTY_ROW_LIST, add(1, 2), setPackets(first));
  const expanded = run(start, collapseAll(false));
  expect(show(expanded)).toEqual([['1', 'packet', 'a', ['b', 'low', 'high']], 2]);
  const collapsed = run(expanded, collapseAll(true));
  expect(show(collapsed)).toEqual([['1-', 'packet', 'a', ['b-', 'low', 'high']], 2]);
  expect(collapsed.keys).toEqual([1, 2]);
});
