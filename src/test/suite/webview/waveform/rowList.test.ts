import type { LayoutColor } from '../../../../shared/waveLayout';
import { hasCollapsed } from '../../../../webview/waveform/logic/collapseRows';
import type { PlannedGroup } from '../../../../webview/waveform/logic/groupPlan';
import { selectedColor } from '../../../../webview/waveform/logic/rowColors';
import { signalsOf, type GroupOrigin } from '../../../../webview/waveform/logic/rowEntries';
import {
  activeRow,
  EMPTY_ROW_LIST,
  hasSelectedGroup,
  reduceRowList,
  type RowList,
  type RowListAction,
} from '../../../../webview/waveform/logic/rowList';
import { selectedRadix } from '../../../../webview/waveform/logic/rowRadix';
import { showEntries } from './showEntries';

const plain = { shiftKey: false, ctrlKey: false, metaKey: false };
const click = (key: number): RowListAction => ({ type: 'click', key, modifiers: plain });
const ctrlClick = (key: number): RowListAction => ({
  type: 'click',
  key,
  modifiers: { ...plain, ctrlKey: true },
});
const shiftClick = (key: number): RowListAction => ({
  type: 'click',
  key,
  modifiers: { ...plain, shiftKey: true },
});
const run = (list: RowList, ...actions: RowListAction[]): RowList =>
  actions.reduce(reduceRowList, list);

/** One origin for each scope. */
const origins = new Map<number, GroupOrigin>();
const originOf = (index: number): GroupOrigin => {
  const origin = origins.get(index) ?? {
    key: `${index}`,
    name: `u_${index}`,
    scope: index,
    scopePath: `tb.u_${index}`,
    rank: index,
    layout: { module: `tb.u_${index}` },
  };
  origins.set(index, origin);
  return origin;
};
/** Signals outside any scope, or of one scope. */
const planned = (varIndices: number[], index?: number): PlannedGroup => ({
  origin: index === undefined ? null : originOf(index),
  count: varIndices.length,
  varIndices,
  inner: [],
});
const varsOf = ({ varIndices, inner }: PlannedGroup): number[] =>
  varIndices.concat(inner.flatMap(varsOf));
const addGroups = (...groups: PlannedGroup[]): RowListAction => ({
  type: 'add',
  request: { varIndices: groups.flatMap(varsOf), groups },
});
const add = (varIndices: number[], index?: number): RowListAction =>
  addGroups(planned(varIndices, index));

const show = ({ entries }: RowList) => showEntries(entries);
const selected = ({ keys, selection }: RowList) => keys.filter((key) => selection.keys.has(key));

const five = run(EMPTY_ROW_LIST, add([4, 5, 6, 7, 8]));
/** 4, Group 1 (5, 7), 6, 8 */
const grouped = run(
  five,
  click(5),
  ctrlClick(7),
  { type: 'group' },
  { type: 'rename', name: 'Group 1' }
);

describe('adding rows', () => {
  it('adds each variable once at the end and selects the first new one', () => {
    expect(show(five)).toEqual([4, 5, 6, 7, 8]);
    expect(selected(five)).toEqual([4]);
    const more = run(grouped, add([5, 9, 8, 3]));
    expect(show(more)).toEqual([4, ['Group 1', 5, 7], 6, 8, 9, 3]);
    expect(selected(more)).toEqual([9]);
    expect(more.selection.active).toBe(9);
    expect(run(more, addGroups())).toBe(more);
  });

  it('selects the first when all are shown, and opens a group that hides it', () => {
    const known: RowListAction = add([7, 4]);
    expect(selected(run(grouped, known))).toEqual([7]);
    const collapsed = run(grouped, click(-1), { type: 'collapse' });
    const opened = run(collapsed, known);
    expect(selected(opened)).toEqual([7]);
    expect(show(opened)).toEqual([4, ['Group 1', 5, 7], 6, 8]);
    expect(activeRow(opened)).toBe(3);
  });

  it('adds and groups 100 000 signals', () => {
    const varIndices = Array.from({ length: 100000 }, (_, i) => i);
    const many = run(EMPTY_ROW_LIST, add(varIndices), { type: 'selectAll' }, { type: 'group' });
    expect(many.rows).toHaveLength(100001);
    expect(run(many, { type: 'collapse' }).rows).toHaveLength(1);
  });
});

describe('grouping', () => {
  it('puts signals that are not adjacent where the first of them stood', () => {
    expect(show(grouped)).toEqual([4, ['Group 1', 5, 7], 6, 8]);
    expect(grouped.rows.map(({ depth }) => depth)).toEqual([0, 0, 1, 1, 0, 0]);
    expect(selected(grouped)).toEqual([-1, 5, 7]);
    // The order of the clicks does not matter.
    const list = run(five, click(8), ctrlClick(4), { type: 'group' });
    expect(show(list)).toEqual([['Group 1', 4, 8], 5, 6, 7]);
  });

  it('edits the name of a new group', () => {
    const list = run(five, { type: 'group' });
    expect(list.renaming).toBe(-1);
    expect(show(run(list, { type: 'rename', name: ' Bus ' }))[0]).toEqual(['Bus', 4]);
    expect(show(run(list, { type: 'rename', name: '  ' }))[0]).toEqual(['Group 1', 4]);
    const cancelled = run(list, { type: 'cancelRename' }, { type: 'rename', name: 'late' });
    expect(cancelled.renaming).toBeNull();
    expect(show(cancelled)[0]).toEqual(['Group 1', 4]);
    expect(run(grouped, { type: 'startRename' }).renaming).toBe(-1);
    expect(run(grouped, click(6), { type: 'startRename' }).renaming).toBeNull();
  });

  it('edits the name when the selection is one whole group already', () => {
    const named = run(five, click(5), ctrlClick(7), { type: 'group' });
    const again = run(named, { type: 'rename', name: 'Mine' }, { type: 'group' });
    expect(show(again)).toEqual([4, ['Mine', 5, 7], 6, 8]);
    expect(again.renaming).toBe(-1);
    const part = run(again, { type: 'cancelRename' }, click(5), { type: 'group' });
    expect(show(part)).toEqual([4, ['Mine', ['Group 1', 5], 7], 6, 8]);
  });

  it('moves signals to the place of the first, in the same parent', () => {
    const list = run(grouped, click(5), ctrlClick(8), { type: 'group' });
    expect(show(list)).toEqual([4, ['Group 1', ['Group 2', 5, 8], 7], 6]);
  });

  it('lets an emptied group disappear', () => {
    const list = run(grouped, click(4), ctrlClick(5), ctrlClick(7), { type: 'group' });
    expect(show(list)).toEqual([['Group 1', 4, 5, 7], 6, 8]);
    expect(list.keys).toEqual([-2, 4, 5, 7, 6, 8]);
    expect(show(run(grouped, click(5), { type: 'remove' }, { type: 'remove' }))).toEqual([4, 6, 8]);
  });

  it('moves a group with a selected header as a whole', () => {
    const list = run(grouped, ctrlClick(4), { type: 'group' });
    expect(show(list)).toEqual([['Group 2', 4, ['Group 1', 5, 7]], 6, 8]);
  });

  it('names a group with the first unused number', () => {
    const three = run(five, { type: 'group' }, click(5), { type: 'group' }, click(6), {
      type: 'group',
    });
    expect(show(three)).toEqual([['Group 1', 4], ['Group 2', 5], ['Group 3', 6], 7, 8]);
    const renamed = run(three, click(-2), { type: 'startRename' }, { type: 'rename', name: 'x' });
    expect(show(run(renamed, click(8), { type: 'group' }))).toEqual([
      ['Group 1', 4],
      ['x', 5],
      ['Group 3', 6],
      7,
      ['Group 2', 8],
    ]);
  });

  it('dissolves the selected groups and keeps their signals in place', () => {
    const list = run(grouped, ctrlClick(8), { type: 'ungroup' });
    expect(show(list)).toEqual([4, 5, 7, 6, 8]);
    expect(selected(list)).toEqual([5, 7, 8]);
    expect(list.selection.active).toBe(8);
    const collapsed = run(grouped, { type: 'collapse' }, { type: 'ungroup' });
    expect(show(collapsed)).toEqual([4, 5, 7, 6, 8]);
    expect(collapsed.selection.active).toBe(5);
    const signal = run(grouped, click(5));
    expect(run(signal, { type: 'ungroup' })).toBe(signal);
  });
});

describe('selecting the header of a group', () => {
  /** 0, Group 1 (1 to 5), 6 */
  const list = run(
    EMPTY_ROW_LIST,
    add([0, 1, 2, 3, 4, 5, 6]),
    click(1),
    shiftClick(5),
    { type: 'group' },
    { type: 'cancelRename' }
  );

  it('selects all rows that Delete removes', () => {
    const range = run(list, click(0), shiftClick(2));
    expect(selected(range)).toEqual([0, -1, 1, 2, 3, 4, 5]);
    expect(show(run(range, { type: 'remove' }))).toEqual([6]);
    expect(selected(run(range, shiftClick(0)))).toEqual([0]);
    expect(
      selected(run(list, click(6), { type: 'move', direction: -1, isExtending: true }))
    ).toEqual([5, 6]);
  });

  it('selects the signals of a group that opens', () => {
    const collapsed = run(list, click(-1), { type: 'collapse' });
    expect(selected(collapsed)).toEqual([-1]);
    expect(selected(run(collapsed, { type: 'collapse' }))).toEqual([-1, 1, 2, 3, 4, 5]);
  });

  it('keeps the other signals when one is deselected', () => {
    const range = run(list, click(0), shiftClick(2));
    const fewer = run(range, ctrlClick(3));
    expect(selected(fewer)).toEqual([0, 1, 2, 4, 5]);
    expect(fewer.selection.active).toBe(2);
    expect(show(run(fewer, { type: 'remove' }))).toEqual([['Group 1', 3], 6]);
    // The active row is always a selected one.
    expect(run(list, click(-1), ctrlClick(1)).selection.active).toBe(2);
  });

  it('deselects a header with its signals', () => {
    expect(selected(run(list, click(0), shiftClick(2), ctrlClick(-1)))).toEqual([0]);
  });

  it('keeps the selection when one of its signals becomes active', () => {
    const active = run(list, click(-1), { type: 'activate', key: 4 });
    expect(selected(active)).toEqual([-1, 1, 2, 3, 4, 5]);
    expect(active.selection.active).toBe(4);
  });
});

describe('scrolling to the active row', () => {
  it('is asked for by selecting, renaming and the reveal action only', () => {
    const reveals = (action: RowListAction) => run(grouped, action).reveal !== grouped.reveal;
    expect(reveals(click(4))).toBe(true);
    expect(reveals(add([4]))).toBe(true);
    expect(reveals({ type: 'startRename' })).toBe(true);
    expect(reveals({ type: 'reveal' })).toBe(true);
    expect(reveals({ type: 'select', key: 4 })).toBe(false);
    expect(reveals({ type: 'selectAll' })).toBe(false);
    expect(reveals({ type: 'setRadix', radix: 'binary' })).toBe(false);
  });

  it('is not asked for when a click deselects a row and another one is active', () => {
    const range = run(five, click(4), shiftClick(8));
    expect(run(range, ctrlClick(6)).reveal).toBe(range.reveal);
    const pair = run(five, click(4), ctrlClick(8));
    const single = run(pair, ctrlClick(8));
    expect(single.selection.active).toBe(4);
    expect(single.reveal).toBe(pair.reveal);
  });
});

describe('adding signals of a scope', () => {
  const two = run(EMPTY_ROW_LIST, add([1, 2], 7));

  it('makes a group of two or more, and a plain row of one', () => {
    const list = run(
      EMPTY_ROW_LIST,
      addGroups(planned([1, 2], 7), planned([3], 8), planned([4, 5], 9), planned([6, 0]))
    );
    expect(show(list)).toEqual([['u_7', 1, 2], 3, ['u_9', 4, 5], 6, 0]);
    expect(list.renaming).toBeNull();
    expect(selected(list)).toEqual([1]);
    expect(new Set(list.keys).size).toBe(list.keys.length);
  });

  it('counts a variable that is shown already but leaves it in place', () => {
    expect(show(run(EMPTY_ROW_LIST, add([1], 7), add([1, 2], 7)))).toEqual([1, ['u_7', 2]]);
  });

  it('goes on with the group of the scope, also renamed, and opens it', () => {
    const list = run(
      two,
      add([8, 9]),
      click(-1),
      { type: 'startRename' },
      { type: 'rename', name: 'Mine' },
      { type: 'collapse' },
      addGroups(planned([4, 5], 9), planned([2, 3], 7)),
      add([6], 7)
    );
    expect(show(list)).toEqual([['Mine', 1, 2, 3, 6], 8, 9, ['u_9', 4, 5]]);
    expect(selected(list)).toEqual([6]);
  });

  it('makes a new group when the old one is dissolved or made by hand', () => {
    const dissolved = run(two, click(-1), { type: 'ungroup' }, add([3, 4], 7));
    expect(show(dissolved)).toEqual([1, 2, ['u_7', 3, 4]]);
    const byHand = run(
      EMPTY_ROW_LIST,
      add([1], 7),
      { type: 'group' },
      { type: 'cancelRename' },
      add([2], 7),
      add([3, 4], 7)
    );
    expect(show(byHand)).toEqual([['Group 1', 1], 2, ['u_7', 3, 4]]);
  });

  it('scrolls to the header and the new rows after it', () => {
    expect(two.reveal).toEqual({ first: 0, last: 2 });
    const more = run(two, addGroups(planned([3], 8), planned([4, 5, 6], 9)));
    expect(more.reveal).toEqual({ first: 3, last: 7 });
    expect(run(more, add([9], 7)).reveal).toEqual({ first: 0, last: 3 });
    // Nothing new: only the active row.
    expect(run(more, add([4, 5], 9)).reveal).toEqual({ first: 5, last: 5 });
  });

  it('groups signals by hand inside the group of the scope', () => {
    const list = run(EMPTY_ROW_LIST, add([1, 2, 3], 7), click(2), { type: 'group' });
    expect(show(list)).toEqual([['u_7', 1, ['Group 1', 2], 3]]);
    expect(list.rows.map(({ modulePath }) => modulePath)).toEqual([
      null,
      ...Array(4).fill('tb.u_7'),
    ]);
  });
});

const divide: RowListAction[] = [{ type: 'insertDivider' }, { type: 'cancelRename' }];

describe('dividers', () => {
  const named = (name: string): RowListAction[] => [
    { type: 'insertDivider' },
    { type: 'rename', name },
  ];
  /** 4, Group 1 (5, |a, 7), |b, 6, 8 */
  const divided = run(grouped, click(7), ...named('a'), click(6), ...named('b'));

  it('goes above the active row, inside a group only above one of its members', () => {
    expect(show(divided)).toEqual([4, ['Group 1', 5, '|a', 7], '|b', 6, 8]);
    expect(show(run(divided, click(-1), ...divide))[1]).toBe('|');
    expect(show(run(divided, click(-2), ...named('c')))[1]).toEqual(['Group 1', 5, '|c', '|a', 7]);
    expect(show(run(EMPTY_ROW_LIST, ...divide))).toEqual(['|']);
    const none = { ...grouped, selection: EMPTY_ROW_LIST.selection };
    expect(show(run(none, ...divide))).toEqual([4, ['Group 1', 5, 7], 6, 8, '|']);
  });

  it('is active with its name in editing, and can lose its name', () => {
    const fresh = run(grouped, click(7), { type: 'insertDivider' });
    expect(selected(fresh)).toEqual([-2]);
    expect(fresh.renaming).toBe(-2);
    expect(fresh.reveal).toEqual({ first: 3, last: 3 });
    const unnamed = run(divided, click(-2), { type: 'startRename' }, { type: 'rename', name: ' ' });
    expect(show(unnamed)).toEqual([4, ['Group 1', 5, '|', 7], '|b', 6, 8]);
    expect(unnamed.renaming).toBeNull();
    const cancelled = run(divided, click(-3), { type: 'startRename' }, { type: 'cancelRename' });
    expect(show(cancelled)).toEqual(show(divided));
  });

  it('keeps the other rows the same objects when one is renamed', () => {
    const renamed = run(divided, click(-3), { type: 'startRename' }, { type: 'rename', name: 'x' });
    expect(renamed.entries[0]).toBe(divided.entries[0]);
    expect(renamed.rows[2].entry).toBe(divided.rows[2].entry);
  });

  it('is covered by the header of its group', () => {
    expect(selected(run(divided, click(-1)))).toEqual([-1, 5, -2, 7]);
    expect(selected(run(divided, click(-1), ctrlClick(-2)))).toEqual([5, 7]);
    expect(selected(run(divided, click(-1), { type: 'collapse' }))).toEqual([-1]);
    const collapsed = run(divided, click(-2), { type: 'collapse', key: -1 });
    expect(selected(collapsed)).toEqual([-1]);
    expect(selected(run(collapsed, { type: 'collapse' }))).toEqual([-1, 5, -2, 7]);
  });

  it('is no group', () => {
    const single = run(divided, click(-3));
    expect(run(single, { type: 'ungroup' })).toBe(single);
    expect(run(single, { type: 'group' })).toBe(single);
    expect(run(single, { type: 'collapse' })).toBe(single);
    expect(selectedRadix(single)).toBeUndefined();
    expect(hasSelectedGroup(single)).toBe(false);
  });

  it('moves with the signals it is grouped with', () => {
    const list = run(divided, click(-2), shiftClick(6), { type: 'group' });
    expect(show(list)).toEqual([4, ['Group 1', 5, ['Group 2', '|a', 7, '|b', 6]], 8]);
    // Without its last signal, the first group goes and takes its divider along.
    const emptied = run(divided, click(4), ctrlClick(5), ctrlClick(7), { type: 'group' });
    expect(show(emptied)).toEqual([['Group 1', 4, 5, 7], '|b', 6, 8]);
  });

  it('does not keep a group from being whole', () => {
    const list = run(divided, click(5), ctrlClick(7), { type: 'group' });
    expect(show(list)).toEqual(show(divided));
    expect(list.renaming).toBe(-1);
    const more = run(divided, click(-1), ctrlClick(-3), { type: 'group' });
    expect(show(more)).toEqual([4, ['Group 2', ['Group 1', 5, '|a', 7], '|b'], 6, 8]);
  });

  it('stays in place when its group is dissolved', () => {
    const list = run(divided, click(-1), { type: 'ungroup' });
    expect(show(list)).toEqual([4, 5, '|a', 7, '|b', 6, 8]);
    expect(selected(list)).toEqual([5, -2, 7]);
  });

  it('is removed like any row, or with the last signal of its group', () => {
    const list = run(divided, click(-2), { type: 'remove' });
    expect(show(list)).toEqual([4, ['Group 1', 5, 7], '|b', 6, 8]);
    expect(selected(list)).toEqual([7]);
    const emptied = run(divided, click(5), ctrlClick(7), { type: 'remove' });
    expect(show(emptied)).toEqual([4, '|b', 6, 8]);
    expect(selected(emptied)).toEqual([6]);
  });

  it('keeps out of the radix', () => {
    const list = run(divided, { type: 'selectAll' }, { type: 'setRadix', radix: 'binary' });
    expect(selectedRadix(list)?.radix).toBe('binary');
    expect(show(list)).toEqual(show(divided));
  });
});

describe('groups inside groups', () => {
  /** 0, u_1 (1, A (2, 3), B (4, 5)), 6 */
  const channel = (name: string, varIndices: number[]): PlannedGroup => ({
    origin: {
      ...{ key: name, name, scope: 0, scopePath: null, rank: varIndices[0] },
      layout: { module: 'tb', interface: 'axi', channel: name },
    },
    count: varIndices.length,
    varIndices,
    inner: [],
  });
  const nested = run(
    EMPTY_ROW_LIST,
    addGroups(
      planned([0]),
      { ...planned([1], 1), count: 5, inner: [channel('A', [2, 3]), channel('B', [4, 5])] },
      planned([6], 6)
    ),
    click(0)
  );
  const [MODULE, A, B] = ['u_1', 'A', 'B'].map(
    (name) =>
      nested.keys[nested.rows.findIndex(({ entry }) => 'name' in entry && entry.name === name)]
  );

  it('shows each level deeper', () => {
    expect(show(nested)).toEqual([0, ['u_1', 1, ['A', 2, 3], ['B', 4, 5]], 6]);
    expect(nested.rows.map(({ depth }) => depth)).toEqual([0, 0, 1, 1, 2, 2, 1, 2, 2, 0]);
  });

  it('covers all levels below a selected header', () => {
    const list = run(nested, click(MODULE));
    expect(selected(list)).toEqual([MODULE, 1, A, 2, 3, B, 4, 5]);
    expect(selected(run(nested, click(A)))).toEqual([A, 2, 3]);
    // Deselecting takes the headers at every level above along, and the rows below.
    expect(selected(run(list, ctrlClick(3)))).toEqual([1, 2, B, 4, 5]);
    expect(selected(run(list, ctrlClick(B)))).toEqual([1, A, 2, 3]);
    expect(show(run(list, { type: 'remove' }))).toEqual([0, 6]);
  });

  it('collapses everything below; the inner groups keep their state', () => {
    const list = run(nested, click(A), { type: 'collapse' }, click(4), {
      type: 'collapse',
      key: MODULE,
    });
    expect(list.keys).toEqual([0, MODULE, 6]);
    expect(selected(list)).toEqual([MODULE]);
    const open = run(list, { type: 'collapse' });
    expect(open.keys).toEqual([0, MODULE, 1, A, B, 4, 5, 6]);
    expect(selected(open)).toEqual([MODULE, 1, A, B, 4, 5]);
    expect(selected(run(open, { type: 'collapse', key: A }))).toEqual([
      MODULE,
      1,
      A,
      2,
      3,
      B,
      4,
      5,
    ]);
  });

  it('collapses all at every level, and expands them again', () => {
    const list = run(nested, { type: 'collapseAll', isCollapsed: true });
    expect(show(list)).toEqual([0, ['u_1-', 1, ['A-', 2, 3], ['B-', 4, 5]], 6]);
    expect(list.keys).toEqual([0, MODULE, 6]);
    // The inner groups show closed.
    const opened = run(list, { type: 'collapse', key: MODULE });
    expect(opened.keys).toEqual([0, MODULE, 1, A, B, 6]);
    const all = run(opened, { type: 'collapseAll', isCollapsed: false });
    expect(show(all)).toEqual(show(nested));
    expect(all.keys).toEqual(nested.keys);
  });

  it('changes nothing when all are so already', () => {
    expect(run(nested, { type: 'collapseAll', isCollapsed: false })).toBe(nested);
    const list = run(nested, { type: 'collapseAll', isCollapsed: true });
    expect(run(list, { type: 'collapseAll', isCollapsed: true })).toBe(list);
    expect(run(five, { type: 'collapseAll', isCollapsed: true })).toBe(five);
    // An inner group that does not show counts.
    const hidden = run(nested, { type: 'collapse', key: MODULE });
    expect(hasCollapsed(hidden.entries, false)).toBe(true);
    expect(show(run(hidden, { type: 'collapseAll', isCollapsed: true }))).toEqual(show(list));
    expect(hasCollapsed(list.entries, false)).toBe(false);
    expect(hasCollapsed(nested.entries, true)).toBe(false);
  });

  it('selects only the outermost header of the active row when all collapse', () => {
    const collapsed: RowListAction = { type: 'collapseAll', isCollapsed: true };
    const list = run(nested, click(6), ctrlClick(3), collapsed);
    expect(selected(list)).toEqual([MODULE, 6]);
    expect(list.selection).toMatchObject({ active: MODULE, anchor: MODULE });
    expect(list.reveal).toEqual({ first: 1, last: 1 });
    // No header is selected for other hidden rows, or `Delete` would remove its group.
    const other = run(nested, click(3), ctrlClick(6), collapsed);
    expect(selected(other)).toEqual([6]);
    expect(other.selection.active).toBe(6);
    expect(run(other, { type: 'remove' }).entries).toHaveLength(2);
    expect(selected(run(nested, click(0), collapsed))).toEqual([0]);
    // With its header, a group that opens has all rows selected.
    expect(selected(run(list, { type: 'collapseAll', isCollapsed: false }))).toEqual([
      ...[MODULE, 1, A, 2, 3, B, 4, 5, 6],
    ]);
  });

  const collapse: RowListAction = { type: 'collapse' };

  it('collapses the selected groups with one action, and expands them again', () => {
    // A range that ends on a signal; an inner group keeps its own state.
    const list = run(nested, { type: 'collapse', key: B }, click(MODULE), shiftClick(6), collapse);
    expect(show(list)).toEqual([0, ['u_1-', 1, ['A', 2, 3], ['B-', 4, 5]], 6]);
    expect(selected(list)).toEqual([MODULE, 6]);
    expect(list.selection.active).toBe(6);
    const again = run(list, collapse);
    expect(show(again)).toEqual([0, ['u_1', 1, ['A', 2, 3], ['B-', 4, 5]], 6]);
    expect(selected(again)).toEqual([MODULE, 1, A, 2, 3, B, 6]);
  });

  it('gives several selected groups the same state', () => {
    const mixed = run(nested, { type: 'collapse', key: B }, click(A), ctrlClick(B));
    const closed = run(mixed, collapse);
    expect(show(closed)).toEqual([0, ['u_1', 1, ['A-', 2, 3], ['B-', 4, 5]], 6]);
    expect(selected(closed)).toEqual([A, B]);
    expect(show(run(closed, collapse))).toEqual(show(nested));
    const isCollapsed = false;
    expect(show(run(mixed, { type: 'collapse', isCollapsed }))).toEqual(show(nested));
  });

  it('gives the active row to the header that hides it', () => {
    // Below the selected header, which came later.
    const list = run(nested, click(B), shiftClick(A), { type: 'activate', key: 3 }, collapse);
    expect(list.selection).toMatchObject({ active: A, anchor: B });
    expect(selected(list)).toEqual([A, B]);
  });

  it('collapses nothing without a group in the selection, and one row by its arrow', () => {
    expect(run(nested, click(1), shiftClick(1), collapse).entries).toBe(nested.entries);
    const list = run(nested, click(A), ctrlClick(B), { type: 'collapse', key: B });
    expect(show(list)).toEqual([0, ['u_1', 1, ['A', 2, 3], ['B-', 4, 5]], 6]);
    // The arrow of a row that is gone.
    expect(run(list, click(A), { type: 'collapse', key: -99 }).entries).toBe(list.entries);
  });

  it('selects some rows, the first of them active and in view', () => {
    const list = run(nested, click(0), { type: 'selectRows', keys: [3, 5, 6] });
    expect(selected(list)).toEqual([3, 5, 6]);
    expect(list.selection).toMatchObject({ active: 3, anchor: 3 });
    expect(list.reveal).toEqual({ first: activeRow(list), last: activeRow(list) });
  });

  it('colors the selected signals, and those in selected groups', () => {
    const colorOf = (list: RowList) =>
      signalsOf(list.entries).flatMap(({ varIndex, color }) => (color ? [[varIndex, color]] : []));
    const setColor = (color?: LayoutColor): RowListAction => ({ type: 'setColor', color });
    const info = ({ entries, selection }: RowList) => selectedColor(entries, selection.keys);
    const list = run(
      nested,
      { type: 'collapse', key: A },
      click(A),
      ctrlClick(6),
      setColor('cyan')
    );
    expect(colorOf(list)).toEqual([
      [2, 'cyan'],
      [3, 'cyan'],
      [6, 'cyan'],
    ]);
    expect(info(list)).toEqual({ hasWave: true, hasColor: true, common: 'cyan' });
    expect(run(list, setColor('cyan'))).toBe(list);
    const all = run(list, { type: 'selectAll' });
    expect(info(all)).toEqual({ hasWave: true, hasColor: true, common: undefined });
    expect(colorOf(run(all, setColor()))).toEqual([]);
    expect(colorOf(run(list, click(0), setColor('gray')))).toContainEqual([0, 'gray']);
    expect(info(run(nested, click(0)))).toEqual({
      ...{ hasWave: true, hasColor: false, common: undefined },
    });
    const divider = run(nested, { type: 'insertDivider' });
    expect(info(divider)).toEqual({ hasWave: false, hasColor: false, common: undefined });
  });

  it('puts two groups into a new one', () => {
    const list = run(nested, click(A), shiftClick(B), { type: 'group' });
    expect(show(list)).toEqual([0, ['u_1', 1, ['Group 1', ['A', 2, 3], ['B', 4, 5]]], 6]);
    const both = run(nested, click(0), ctrlClick(MODULE), { type: 'group' });
    expect(show(both)).toEqual([['Group 1', 0, ['u_1', 1, ['A', 2, 3], ['B', 4, 5]]], 6]);
  });

  it('only renames a group that is selected by its rows', () => {
    const byRows = run(nested, click(1), ctrlClick(A), ctrlClick(B), { type: 'group' });
    expect(byRows.renaming).toBe(MODULE);
    expect(show(byRows)).toEqual(show(nested));
  });

  it('dissolves one level at a time', () => {
    const once = run(nested, click(MODULE), { type: 'ungroup' });
    expect(show(once)).toEqual([0, 1, ['A', 2, 3], ['B', 4, 5], 6]);
    expect(selected(once)).toEqual([1, A, 2, 3, B, 4, 5]);
    expect(show(run(once, { type: 'ungroup' }))).toEqual([0, 1, 2, 3, 4, 5, 6]);
    expect(show(run(nested, click(A), { type: 'ungroup' }))).toEqual([
      0,
      ['u_1', 1, 2, 3, ['B', 4, 5]],
      6,
    ]);
  });

  it('removes groups without a signal at any level', () => {
    const list = run(
      nested,
      click(2),
      ...divide,
      click(1),
      shiftClick(3),
      ctrlClick(4),
      ctrlClick(5)
    );
    expect(show(run(list, { type: 'remove' }))).toEqual([0, 6]);
  });

  it('inserts dividers at the level of the active row', () => {
    const list = run(nested, click(5), ...divide, click(B), ...divide);
    expect(show(list)).toEqual([0, ['u_1', 1, ['A', 2, 3], '|', ['B', 4, '|', 5]], 6]);
  });

  it('sets the radix at every level', () => {
    const list = run(
      nested,
      click(MODULE),
      { type: 'collapse' },
      { type: 'setRadix', radix: 'binary' }
    );
    expect(selectedRadix(list)?.radix).toBe('binary');
    expect(selectedRadix(run(list, { type: 'selectAll' }))?.radix).toBe('mixed');
  });

  it('opens all groups around a signal that is added again', () => {
    const list = run(nested, click(B), { type: 'collapse' }, click(MODULE), { type: 'collapse' });
    const opened = run(list, add([5]));
    expect(selected(opened)).toEqual([5]);
    expect(opened.keys).toEqual(nested.keys);
  });

  it('shows the headers directly above the first new row', () => {
    const list = run(
      EMPTY_ROW_LIST,
      add([0]),
      addGroups({
        ...planned([], 1),
        count: 4,
        inner: [channel('A', [2, 3]), channel('B', [4, 5])],
      })
    );
    expect(list.selection.active).toBe(2);
    expect(list.reveal).toEqual({ first: 1, last: 7 });
  });
});

describe('collapsing', () => {
  it('hides the rows; the header takes over from a hidden active row', () => {
    const list = run(grouped, click(4), ctrlClick(7), {
      type: 'collapse',
      key: -1,
      isCollapsed: true,
    });
    expect(list.keys).toEqual([4, -1, 6, 8]);
    expect(selected(list)).toEqual([4, -1]);
    expect(list.selection.active).toBe(-1);
    const open = run(list, { type: 'collapse' });
    expect(open.keys).toEqual([4, -1, 5, 7, 6, 8]);
    expect(run(open, { type: 'collapse', isCollapsed: false })).toBe(open);
  });

  it('leaves another active row alone', () => {
    const list = run(grouped, click(6), { type: 'collapse', key: -1 });
    expect(selected(list)).toEqual([6]);
    expect(run(list, { type: 'collapse' })).toBe(list);
  });
});

describe('removing rows', () => {
  it('selects the row that takes the place of the active one', () => {
    const middle = run(five, click(5), { type: 'remove' });
    expect(show(middle)).toEqual([4, 6, 7, 8]);
    expect(selected(middle)).toEqual([6]);
    expect(selected(run(middle, click(8), { type: 'remove' }))).toEqual([7]);
    const none = run(five, { type: 'selectAll' }, { type: 'remove' });
    expect(none.entries).toEqual([]);
    expect(none.selection.active).toBeNull();
    expect(run(none, { type: 'remove' })).toBe(none);
  });

  it('selects a signal before the header of a group', () => {
    // 6, 7, Group 1 (collapsed), 13
    const list = run(
      EMPTY_ROW_LIST,
      add([6, 7, 8, 9, 13]),
      click(8),
      shiftClick(9),
      { type: 'group' },
      { type: 'collapse' }
    );
    const once = run(list, click(7), { type: 'remove' });
    expect(selected(once)).toEqual([13]);
    const twice = run(once, { type: 'remove' });
    expect(show(twice)).toEqual([6, ['Group 1-', 8, 9]]);
    expect(selected(twice)).toEqual([6]);
    expect(selected(run(twice, { type: 'remove' }))).toEqual([-1]);
  });

  it('selects the rows below the header that becomes active', () => {
    // 6, Group 2 (open) with only Group 1 (collapsed) in it
    const list = run(
      EMPTY_ROW_LIST,
      add([6, 7, 8, 9]),
      click(7),
      shiftClick(8),
      { type: 'group' },
      { type: 'collapse' },
      ctrlClick(9),
      { type: 'group' },
      click(9),
      { type: 'remove' },
      click(6),
      { type: 'remove' }
    );
    expect(show(list)).toEqual([['Group 2', ['Group 1-', 7, 8]]]);
    expect(list.selection.active).toBe(-2);
    expect(selected(list)).toEqual([-2, -1]);
  });

  it('removes all selected rows, a group with its signals', () => {
    const collapsed = run(grouped, { type: 'collapse' }, ctrlClick(8), { type: 'remove' });
    expect(show(collapsed)).toEqual([4, 6]);
    expect(selected(collapsed)).toEqual([6]);
  });
});

describe('radix', () => {
  it('applies to all selected signals, and says when they differ', () => {
    expect(selectedRadix(EMPTY_ROW_LIST)).toBeUndefined();
    const list = run(grouped, ctrlClick(6), { type: 'setRadix', radix: 'binary' });
    expect(selectedRadix(list)?.radix).toBe('binary');
    expect(selectedRadix(run(list, click(7)))?.radix).toBe('binary');
    expect(selectedRadix(run(list, click(8)))?.radix).toBe('hex');
    expect(selectedRadix(run(list, { type: 'selectAll' }))?.radix).toBe('mixed');
  });
});
