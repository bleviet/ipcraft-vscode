import type { ResolvedField } from '../../../../shared/packetFormat/types';
import type { LayoutColor } from '../../../../shared/waveLayout';
import { packetFields } from '../../../../webview/waveform/logic/packetFields';
import {
  forEachEntry,
  signalsOf,
  type GroupOrigin,
  type StreamRows,
} from '../../../../webview/waveform/logic/rowEntries';
import {
  canRedo,
  canUndo,
  EMPTY_ROW_HISTORY,
  reduceRowHistory,
  type RowHistory,
  type RowHistoryAction,
} from '../../../../webview/waveform/logic/rowHistory';
import { field, format, section } from './packetData';
import { showEntries } from './showEntries';

const run = (history: RowHistory, ...actions: RowHistoryAction[]): RowHistory =>
  actions.reduce(reduceRowHistory, history);

const click = (key: number, more = {}): RowHistoryAction => ({
  type: 'click',
  key,
  modifiers: { shiftKey: false, ctrlKey: false, metaKey: false, ...more },
});
const ctrlClick = (key: number): RowHistoryAction => click(key, { ctrlKey: true });
const dut: GroupOrigin = {
  ...{ key: '0', name: 'u_dut', scope: 0, scopePath: 'tb.u_dut', rank: 0 },
  layout: { module: 'tb.u_dut' },
};
const add = (varIndices: number[], origin: GroupOrigin | null = null): RowHistoryAction => ({
  type: 'add',
  request: {
    varIndices,
    groups: [{ origin, count: varIndices.length, varIndices, inner: [] }],
  },
});
const rename = (name: string): RowHistoryAction => ({ type: 'rename', name });
const radixOf = ({ list }: RowHistory): string[] => {
  const radices: string[] = [];
  forEachEntry(list.entries, (entry) => 'radix' in entry && radices.push(entry.radix));
  return radices;
};
const undo: RowHistoryAction = { type: 'undo' };
const redo: RowHistoryAction = { type: 'redo' };
const remove: RowHistoryAction = { type: 'remove' };
const group: RowHistoryAction = { type: 'group' };
const insertDivider: RowHistoryAction = { type: 'insertDivider' };
const startRename: RowHistoryAction = { type: 'startRename' };
const cancelRename: RowHistoryAction = { type: 'cancelRename' };
const collapse = (key: number, isCollapsed = true): RowHistoryAction => ({
  type: 'collapse',
  key,
  isCollapsed,
});
const setHex: RowHistoryAction = { type: 'setRadix', radix: 'hex' };
const setBinary: RowHistoryAction = { type: 'setRadix', radix: 'binary' };

const setColor = (color?: LayoutColor): RowHistoryAction => ({ type: 'setColor', color });
const setClock = (clock?: string): RowHistoryAction => ({ type: 'setClock', clock });
const colorsOf = ({ list }: RowHistory) => {
  const colors: (LayoutColor | undefined)[] = [];
  forEachEntry(list.entries, (entry) => 'radix' in entry && colors.push(entry.color));
  return colors;
};
const clocksOf = ({ list }: RowHistory) => signalsOf(list.entries).map(({ clock }) => clock);

const show = ({ list }: RowHistory) => showEntries(list.entries);
const selected = ({ list }: RowHistory) => list.keys.filter((key) => list.selection.keys.has(key));
const state = (history: RowHistory) => [
  show(history),
  radixOf(history),
  colorsOf(history),
  clocksOf(history),
  selected(history),
  history.list.selection.active,
];

const five = run(EMPTY_ROW_HISTORY, add([4, 5, 6, 7, 8]));
/** 4, Bus (5, 7), 6, 8 */
const grouped = run(five, click(5), ctrlClick(7), group, rename('Bus'));

describe('steps', () => {
  it('has none at first', () => {
    expect(canUndo(EMPTY_ROW_HISTORY)).toBe(false);
    expect(canRedo(EMPTY_ROW_HISTORY)).toBe(false);
    expect(run(EMPTY_ROW_HISTORY, undo)).toBe(EMPTY_ROW_HISTORY);
    expect(run(five, redo)).toBe(five);
  });

  it.each<[string, RowHistory, RowHistoryAction[]]>([
    ['adding signals', five, [add([1, 2])]],
    ['adding signals with a group', five, [add([1, 2], dut)]],
    ['removing rows', run(grouped, click(-1)), [remove]],
    ['changing the radix', run(five, click(5), ctrlClick(7)), [setBinary]],
    ['a color', run(five, click(5), ctrlClick(7)), [setColor('cyan')]],
    ['a color through a group', run(grouped, click(-1)), [setColor('cyan')]],
    ['another color', run(five, click(5), setColor('cyan'), ctrlClick(7)), [setColor('orange')]],
    ['clearing a color', run(five, click(5), setColor('cyan')), [setColor()]],
    ['a clock', run(five, click(5), ctrlClick(7)), [setClock('tb.clk')]],
    ['a clock through a group', run(grouped, click(-1)), [setClock('tb.clk')]],
    ['no clock again', run(five, click(5), setClock('tb.clk')), [setClock()]],
    ['grouping, with its name', run(five, click(5), ctrlClick(7)), [group, rename('Bus')]],
    ['inserting a divider, with its name', run(five, click(6)), [insertDivider, rename('Read')]],
    ['ungrouping', run(grouped, click(-1)), [{ type: 'ungroup' }]],
    ['renaming', run(grouped, click(-1)), [startRename, rename('Other')]],
  ])('%s is one', (_, before, actions) => {
    const after = run(before, ...actions);
    expect(state(after)).not.toEqual(state(before));
    const undone = run(after, undo);
    expect(state(undone)).toEqual(state(before));
    expect(canRedo(undone)).toBe(true);
    const redone = run(undone, redo);
    expect(state(redone)).toEqual(state(after));
    expect(canRedo(redone)).toBe(false);
    expect(redone.list.renaming).toBeNull();
  });

  it.each<[string, RowHistoryAction[]]>([
    [
      'selecting',
      [click(6), { type: 'move', direction: 1, isExtending: true }, { type: 'reveal' }],
    ],
    ['selecting all', [{ type: 'selectAll' }]],
    ['collapsing and expanding', [collapse(-1), collapse(-1, false), collapse(-1)]],
    ['formats of packets', [{ type: 'setPackets', packets: new Map() }]],
    ['the same radix', [click(4), setHex]],
    ['clearing no color', [click(-1), setColor()]],
    ['no clock for one without', [click(-1), setClock()]],
    ['selecting the rows of a clock', [{ type: 'selectRows', keys: [6, 8] }]],
    ['a radix that only fields have', [click(4), { type: 'setRadix', radix: 'format' }]],
    ['the same name', [click(-1), startRename, rename(' Bus ')]],
    ['an empty name', [click(-1), startRename, rename('')]],
    ['a name that is canceled', [click(-1), startRename, cancelRename]],
    ['grouping one whole group', [click(-1), group, rename('Bus')]],
    ['adding signals that are shown', [add([4, 5])]],
    ['adding a signal in a collapsed group', [collapse(-1), add([5])]],
    ['ungrouping no group', [click(4), { type: 'ungroup' }]],
    ['adding nothing', [add([])]],
  ])('%s is none, and leaves what can be redone', (_, actions) => {
    const undone = run(grouped, click(4), remove, undo);
    const after = run(undone, ...actions);
    expect(after.steps).toBe(undone.steps);
    expect(after.position).toBe(undone.position);
    expect(show(run(after, redo))).not.toContain(4);
  });

  it('drops what could be redone', () => {
    const undone = run(five, click(4), remove, click(5), remove, undo, undo);
    expect(canRedo(undone)).toBe(true);
    const next = run(undone, click(8), remove);
    expect(canRedo(next)).toBe(false);
    expect(show(run(next, undo))).toEqual([4, 5, 6, 7, 8]);
    expect(show(run(next, undo, undo))).toEqual([]);
  });

  it('keeps the last 100', () => {
    let history = five;
    for (let step = 0; step < 120; step++) {
      history = run(history, step % 2 === 0 ? setBinary : setHex);
    }
    let count = 0;
    while (canUndo(history)) {
      history = run(history, undo);
      count++;
    }
    expect(count).toBe(100);
    expect(show(history)).toEqual([4, 5, 6, 7, 8]);
    while (canRedo(history)) {
      history = run(history, redo);
      count--;
    }
    expect(count).toBe(0);
  });
});

describe('the name of a new group or divider', () => {
  const selection = run(five, click(5), ctrlClick(7));

  it('is part of its step, also when it is canceled or stays the same', () => {
    for (const end of [cancelRename, rename('Group 1'), rename('')]) {
      const history = run(selection, group, end);
      expect(show(history)).toEqual([4, ['Group 1', 5, 7], 6, 8]);
      expect(state(run(history, undo))).toEqual(state(selection));
    }
    const divided = run(selection, insertDivider, cancelRename);
    expect(state(run(divided, undo))).toEqual(state(selection));
  });

  it('is a step of its own when it is changed later', () => {
    for (const end of [cancelRename, rename('Bus')]) {
      const named = run(selection, group, end);
      const renamed = run(named, startRename, rename('Late'));
      expect(show(run(renamed, undo))).toEqual(show(named));
      expect(show(run(renamed, undo, redo))).toEqual(show(renamed));
      expect(show(run(renamed, undo, undo))).toEqual(show(selection));
    }
    // "Group" on a group that is one already edits its name again.
    const again = run(selection, group, rename('Bus'), group, rename('Late'));
    expect(show(run(again, undo))).toEqual([4, ['Bus', 5, 7], 6, 8]);
  });

  it('still belongs to it after other rows were selected or formats came', () => {
    const packets = new Map();
    const history = run(selection, group, click(6), { type: 'setPackets', packets }, rename('Bus'));
    expect(show(history)).toEqual([4, ['Bus', 5, 7], 6, 8]);
    expect(show(run(history, undo))).toEqual(show(selection));
    expect(show(run(history, undo, redo))).toEqual(show(history));
  });

  it('is gone with the group when a step is undone without it', () => {
    const undone = run(selection, group, undo);
    expect(undone.list.renaming).toBeNull();
    expect(run(undone, rename('late'))).toBe(undone);
  });
});

describe('the view', () => {
  it('goes to the active row, and the formats do not count as changed', () => {
    const changed = { before: [] };
    const start = { ...grouped, list: { ...grouped.list, changedRows: changed } };
    const undone = run(start, click(8), remove, click(4), undo);
    expect(undone.list.reveal).toEqual({ first: 5, last: 5 });
    expect(undone.list.changedRows).toBe(changed);
    expect(run(undone, redo).list.changedRows).toBe(changed);
    const empty = run(five, undo).list;
    expect(empty.rows).toEqual([]);
    expect(empty.reveal).toEqual({ first: -1, last: -1 });
  });
});

describe('groups that the user collapsed or expanded since', () => {
  /** Outer (Inner (4, 5), 6), 7, 8 */
  const nested = run(
    five,
    click(4),
    ctrlClick(5),
    group,
    rename('Inner'),
    ctrlClick(6),
    group,
    rename('Outer')
  );

  it('stay so, in undo and redo', () => {
    const removed = run(nested, click(8), remove);
    const undone = run(removed, collapse(-1), undo);
    expect(show(undone)).toEqual([['Outer', ['Inner-', 4, 5], 6], 7, 8]);
    expect(show(run(undone, collapse(-2), redo))).toEqual([['Outer-', ['Inner-', 4, 5], 6], 7]);
    // Also over several steps.
    const more = run(removed, collapse(-1), click(7), remove, undo, undo);
    expect(show(more)).toEqual([['Outer', ['Inner-', 4, 5], 6], 7, 8]);
    const expanded = run(nested, collapse(-1), click(8), remove, collapse(-1, false), undo);
    expect(show(expanded)).toEqual([['Outer', ['Inner', 4, 5], 6], 7, 8]);
  });

  it('stay so when all were collapsed, which is no step', () => {
    const removed = run(nested, click(8), remove);
    const all = run(removed, { type: 'collapseAll', isCollapsed: true });
    expect(all.steps).toBe(removed.steps);
    expect(show(run(all, undo))).toEqual([['Outer-', ['Inner-', 4, 5], 6], 7, 8]);
  });

  it('open around a row that comes back selected', () => {
    const undone = run(nested, click(5), remove, click(7), collapse(-1), collapse(-2), undo);
    expect(show(undone)).toEqual([['Outer', ['Inner', 4, 5], 6], 7, 8]);
    expect(selected(undone)).toEqual([5]);
    // Only those around it.
    const other = run(nested, click(6), remove, click(7), collapse(-1), collapse(-2), undo);
    expect(show(other)).toEqual([['Outer', ['Inner-', 4, 5], 6], 7, 8]);
  });

  it('stay collapsed below their selected header', () => {
    const renamed = run(nested, click(-1), startRename, rename('Other'));
    expect(selected(renamed)).toEqual([-1, 4, 5]);
    const undone = run(renamed, collapse(-1), undo);
    expect(show(undone)).toEqual([['Outer', ['Inner-', 4, 5], 6], 7, 8]);
    expect(selected(undone)).toEqual([-1]);
    // A row below the header can be the active one; the header takes over from it.
    const inside = run(nested, click(-1), { type: 'activate', key: 5 }, setBinary);
    const back = run(inside, collapse(-1), undo);
    expect(show(back)).toEqual([['Outer', ['Inner-', 4, 5], 6], 7, 8]);
    expect(back.list.selection.active).toBe(-1);
  });

  it('collapses a group again that the step had opened', () => {
    const start = run(EMPTY_ROW_HISTORY, add([1, 2], dut), add([9]), collapse(-1), click(9));
    const added = run(start, add([3], dut));
    expect(show(added)).toEqual([['u_dut', 1, 2, 3], 9]);
    expect(state(run(added, undo))).toEqual(state(start));
    expect(show(run(added, undo, redo))).toEqual([['u_dut', 1, 2, 3], 9]);
  });
});

describe('rows of packet formats', () => {
  const rowsOf = (formatKey: string | null, ...fields: ResolvedField[]): StreamRows => ({
    stream: 0,
    formatKey,
    fields: packetFields(format(section('all', { data: fields }))),
  });
  /** Variable 1 is the data of the stream. */
  const setPackets = (rows?: StreamRows): RowHistoryAction => ({
    type: 'setPackets',
    packets: new Map(rows ? [[1, rows]] : []),
  });
  const a = field('a', 0, 4);
  const b = field('b', 4, 4, { fields: [field('low', 4, 2), field('high', 6, 2)] });
  const c = field('c', 8, 4);
  const first = rowsOf('f', a, b);
  const three = run(EMPTY_ROW_HISTORY, add([0, 1, 2]));
  const packed = run(three, setPackets(first));
  const keyOf = ({ list }: RowHistory, name: string): number => {
    const at = list.rows.findIndex(
      ({ entry }) => entry.kind === name || (entry.kind === 'field' && entry.field.name === name)
    );
    expect(at).not.toBe(-1);
    return list.keys[at];
  };
  const clickOn = (history: RowHistory, name: string, more = {}): RowHistory =>
    run(history, click(keyOf(history, name), more));
  const allRows = clickOn(clickOn(clickOn(packed, 'packet'), 'a', { ctrlKey: true }), 'b', {
    ctrlKey: true,
  });
  const packedRows = ['1', 'packet', 'a', ['b-', 'low', 'high']];

  it('come back with the format of now', () => {
    const removed = run(packed, click(1), remove);
    expect(show(run(removed, undo))).toEqual([0, packedRows, 2]);
    expect(show(run(removed, setPackets(rowsOf('g', c)), undo))).toEqual([
      0,
      ['1', 'packet', 'c'],
      2,
    ]);
    expect(show(run(removed, setPackets(), undo))).toEqual([0, 1, 2]);
    expect(show(run(removed, setPackets(rowsOf('f', a, c)), undo))).toEqual([
      0,
      ['1', 'packet', 'a', 'c'],
      2,
    ]);
    // A format that is chosen after the step.
    const early = run(three, click(1), remove, setPackets(first), undo);
    expect(show(early)).toEqual([0, packedRows, 2]);
    expect(show(run(early, redo))).toEqual([0, 2]);
  });

  it('give a selection that is gone to the row above', () => {
    const removed = run(clickOn(packed, 'a'), remove);
    const undone = run(removed, setPackets(rowsOf('f', c)), undo);
    expect(show(undone)).toEqual([0, ['1', 'packet', 'c'], 2]);
    expect(selected(undone)).toEqual([1]);
    expect(undone.list.selection.active).toBe(1);
    // An undo of a change to rows of a format that is gone shows nothing.
    const gone = run(removed, setPackets(), undo);
    expect(show(gone)).toEqual([0, 1, 2]);
    expect(selected(gone)).toEqual([1]);
  });

  it('keep their collapsed state, also with new ids', () => {
    const removed = run(three, click(2), remove, setPackets(first));
    const opened = run(removed, collapse(keyOf(removed, 'b'), false));
    expect(show(run(opened, undo))).toEqual([0, ['1', 'packet', 'a', ['b', 'low', 'high']], 2]);
    const closed = run(opened, collapse(1));
    expect(show(run(closed, undo))).toEqual([0, ['1-', 'packet', 'a', ['b', 'low', 'high']], 2]);
  });

  it('do not mix up the ids of a removed group and of new fields', () => {
    // The new fields take the id of the removed group, and b is collapsed.
    for (const ids of [1, 2, 3, 4]) {
      let start = run(EMPTY_ROW_HISTORY, add([1]));
      for (let id = 0; id < ids; id++) {
        start = run(start, add([10 + id]), group, rename(`G${id}`));
      }
      const before = run(start, click(-ids));
      const after = run(before, remove, setPackets(first), undo);
      expect(show(after).slice(1)).toEqual(show(before).slice(1));
      const seen: number[] = [];
      forEachEntry(after.list.entries, (entry) => entry.kind !== 'signal' && seen.push(entry.id));
      expect(new Set(seen).size).toBe(seen.length);
    }
  });

  it('stay when the user removed all and picked the same format again', () => {
    const none = run(allRows, remove);
    expect(show(none)).toEqual([0, 1, 2]);
    expect(show(run(none, undo))).toEqual([0, packedRows, 2]);
    const picked = run(none, setPackets({ ...first, isRepeated: true }));
    expect(show(picked)).toEqual([0, packedRows, 2]);
    // The step comes back and goes again, but the pick after it is none.
    const undone = run(picked, undo);
    expect(show(undone)).toEqual([0, packedRows, 2]);
    expect(show(run(undone, redo))).toEqual([0, packedRows, 2]);
    // Removing them after the pick is a step like any other.
    const again = run(clickOn(picked, 'a'), remove);
    expect(show(again)).toEqual([0, ['1', 'packet', ['b-', 'low', 'high']], 2]);
    expect(show(run(again, undo))).toEqual([0, packedRows, 2]);
    expect(show(run(again, undo, redo))).toEqual(show(again));
  });

  describe('that a step leaves alone', () => {
    const four = run(packed, add([3]));
    const removeOther = [click(3), remove];
    const withAll = (rows: unknown) => [0, rows, 2, 3];

    it('stay when they came back by a pick, also after an edit of the format', () => {
      const none = run(
        clickOn(clickOn(clickOn(four, 'packet'), 'a', { ctrlKey: true }), 'b', { ctrlKey: true }),
        remove
      );
      const picked = run(none, ...removeOther, setPackets({ ...first, isRepeated: true }));
      expect(show(run(picked, undo))).toEqual(withAll(packedRows));
      const edited = run(picked, setPackets(rowsOf('f', a, b, c)));
      const rows = [...packedRows, 'c'];
      const undone = run(edited, undo);
      expect(show(undone)).toEqual(withAll(rows));
      expect(show(run(undone, redo))).toEqual([0, rows, 2]);
      // The step that removed them does change them.
      const back = run(undone, undo);
      expect(show(back)).toEqual(withAll(rows));
      expect(show(run(back, redo))).toEqual([0, 1, 2, 3]);
    });

    it('stay when the format went away and came again', () => {
      const removed = run(clickOn(four, 'a'), remove, ...removeOther);
      const again = run(removed, setPackets(), setPackets(rowsOf('f', a, b)));
      expect(show(run(again, undo))).toEqual(withAll(packedRows));
      expect(show(run(again, undo, redo))).toEqual([0, packedRows, 2]);
    });

    it('stay with the groups and dividers between them', () => {
      const arranged = run(
        clickOn(run(clickOn(four, 'a'), insertDivider, rename('line')), 'b'),
        group,
        rename('Mine')
      );
      const edited = run(arranged, ...removeOther, setPackets(rowsOf('f', a, b, c)));
      const rows = ['1', 'packet', '|line', 'a', ['Mine', ['b-', 'low', 'high'], 'c']];
      expect(show(edited)).toEqual([0, rows, 2]);
      expect(show(run(edited, undo))).toEqual(withAll(rows));
      // The group is still the same one for the steps before.
      const collapsed = run(edited, collapse(keyOf(edited, 'group')), undo);
      expect(show(collapsed)[1]).toContainEqual(['Mine-', ['b-', 'low', 'high'], 'c']);
      expect(show(run(collapsed, undo))).toEqual(
        withAll(['1', 'packet', '|line', 'a', ['b-', 'low', 'high'], 'c'])
      );
    });

    it('have no id of what the step made', () => {
      const idsOf = ({ list }: RowHistory): number[] => {
        const ids: number[] = [];
        forEachEntry(list.entries, (entry) => entry.kind !== 'signal' && ids.push(entry.id));
        return ids;
      };
      // The dividers get the ids that the packet rows and their group had.
      let history = run(clickOn(four, 'a'), group, rename('Mine'), setPackets(), click(3));
      for (let count = 0; count < 8; count++) {
        history = run(history, insertDivider, cancelRename);
      }
      history = run(history, setPackets(first));
      while (history.position > 2) {
        history = run(history, undo);
      }
      while (canRedo(history)) {
        history = run(history, redo);
        expect(new Set(idsOf(history)).size).toBe(idsOf(history).length);
        expect(show(history)).toContainEqual(['1', 'packet', ['Mine', 'a'], ['b-', 'low', 'high']]);
      }
      expect(show(history).filter((row) => row === '|')).toHaveLength(8);
    });

    it('stay expanded, also when another format had collapsed them', () => {
      const removed = run(four, collapse(keyOf(four, 'b'), false), ...removeOther);
      const other = run(removed, setPackets(rowsOf('g', b, c)));
      const opened = run(other, collapse(keyOf(other, 'b'), false));
      expect(show(run(opened, undo))).toEqual(withAll(['1', 'packet', ['b', 'low', 'high'], 'c']));
    });

    it('come back selected, although they have other ids', () => {
      const selection = clickOn(clickOn(four, 'b'), 'a', { ctrlKey: true });
      const other = run(selection, add([9]), setPackets(), setPackets(rowsOf('f', c, a, b)));
      const undone = run(other, undo);
      expect(show(undone)).toEqual(withAll(['1', 'packet', 'c', 'a', ['b-', 'low', 'high']]));
      expect(selected(undone)).toEqual([keyOf(undone, 'a'), keyOf(undone, 'b')]);
      expect(undone.list.selection.active).toBe(keyOf(undone, 'a'));
    });
  });

  it('stay expanded when the step changed others of the stream', () => {
    const start = run(packed, collapse(keyOf(packed, 'b'), false));
    const removed = run(clickOn(start, 'a'), remove, setPackets(rowsOf('g', a, b)));
    const opened = run(removed, collapse(keyOf(removed, 'b'), false));
    expect(show(run(opened, undo))).toEqual([0, ['1', 'packet', 'a', ['b', 'low', 'high']], 2]);
  });

  it('do not open their data for a field that is gone', () => {
    const removed = run(clickOn(packed, 'a'), remove, setPackets(rowsOf('f', b)));
    const undone = run(removed, collapse(1), undo);
    expect(show(undone)).toEqual([0, ['1-', 'packet', ['b-', 'low', 'high']], 2]);
    expect(selected(undone)).toEqual([1]);
  });

  it('do not drop what can be redone', () => {
    const undone = run(packed, click(2), remove, undo, setPackets(rowsOf('g', c)));
    expect(canRedo(undone)).toBe(true);
    expect(show(run(undone, redo))).toEqual([0, ['1', 'packet', 'c']]);
  });
});

describe('any changes', () => {
  /** The same numbers in every run. */
  function randomly(seed: number): (below: number) => number {
    let value = seed;
    return (below) => {
      value = (value * 48271) % 2147483647;
      return value % below;
    };
  }

  it('undo to the start and redo to the end, through the same rows', () => {
    for (let seed = 1; seed <= 60; seed++) {
      const random = randomly(seed);
      const anyKey = ({ list }: RowHistory): number => list.keys[random(list.keys.length)];
      let history = run(EMPTY_ROW_HISTORY, add([0, 1, 2, 3], dut), add([4, 5, 6, 7, 8]));
      const states: { before: unknown; after: unknown }[] = [];
      while (states.length < 25) {
        if (history.list.keys.length === 0) {
          history = run(history, undo);
          states.pop();
        }
        const before = run(history, click(anyKey(history)), ctrlClick(anyKey(history)));
        const name = rename(`name ${random(4)}`);
        const actions: RowHistoryAction[][] = [
          [remove],
          [add([random(20), random(20)].sort((x, y) => x - y))],
          [group, name],
          [group, cancelRename],
          [insertDivider, name],
          [{ type: 'ungroup' }],
          [startRename, name],
          [setBinary],
          [setHex],
        ];
        history = before;
        for (const action of actions[random(actions.length)]) {
          const previous = history;
          history = run(previous, action);
          if (history.position > previous.position) {
            states.push({ before: state(previous), after: state(history) });
          } else if (history.steps !== previous.steps) {
            // The name of what the last step made.
            states[states.length - 1].after = state(history);
          }
        }
      }
      for (const { before } of [...states].reverse()) {
        history = run(history, undo);
        expect(state(history)).toEqual(before);
      }
      for (const { after } of states) {
        history = run(history, redo);
        expect(state(history)).toEqual(after);
      }
    }
  });
});
