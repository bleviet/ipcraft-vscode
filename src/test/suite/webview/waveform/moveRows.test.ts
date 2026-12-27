import type { GroupOrigin } from '../../../../webview/waveform/logic/rowEntries';
import {
  canUndo,
  EMPTY_ROW_HISTORY,
  reduceRowHistory,
  type RowHistory,
  type RowHistoryAction,
} from '../../../../webview/waveform/logic/rowHistory';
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
  request: { varIndices, groups: [{ origin, count: varIndices.length, varIndices, inner: [] }] },
});
const drop = (keys: number[], parent: number | null, before: number | null): RowHistoryAction => ({
  type: 'drop',
  keys: new Set(keys),
  place: { parent, before },
});
const up: RowHistoryAction = { type: 'moveRows', direction: -1, isRepeat: false };
const down: RowHistoryAction = { type: 'moveRows', direction: 1, isRepeat: false };
const heldUp: RowHistoryAction = { ...up, isRepeat: true };
const heldDown: RowHistoryAction = { ...down, isRepeat: true };
const undo: RowHistoryAction = { type: 'undo' };
const redo: RowHistoryAction = { type: 'redo' };
const collapse = (key: number, isCollapsed = true): RowHistoryAction => ({
  type: 'collapse',
  key,
  isCollapsed,
});

const show = ({ list }: RowHistory) => showEntries(list.entries);
const selected = ({ list }: RowHistory) => list.keys.filter((key) => list.selection.keys.has(key));
const state = (history: RowHistory) => [
  show(history),
  selected(history),
  history.list.selection.active,
];

const five = run(EMPTY_ROW_HISTORY, add([4, 5, 6, 7, 8]));
/** 4, A (5, 6), 7, 8 */
const grouped = run(
  five,
  ...[click(5), ctrlClick(6)],
  ...([{ type: 'group' }, { type: 'rename', name: 'A' }] as const)
);

describe('dropping rows', () => {
  it('moves them as one block in display order and selects them', () => {
    const several = run(grouped, click(8), ctrlClick(6), ctrlClick(4));
    const next = run(several, drop([8, 6, 4], null, 7));
    expect(state(next)).toEqual([[['A', 5], 4, 6, 8, 7], [4, 6, 8], 4]);
  });

  it('does not scroll', () => {
    const before = run(grouped, click(8));
    expect(run(before, drop([8], null, 4)).list.reveal).toBe(before.list.reveal);
  });

  it('keeps a group whose signals all move within it', () => {
    const all = run(grouped, click(5), ctrlClick(6), click(5), ctrlClick(7), ctrlClick(6));
    expect(show(run(all, drop([5, 6, 7], -1, null)))).toEqual([4, ['A', 5, 6, 7], 8]);
    expect(show(run(all, drop([5, 6, 7], -1, 5)))).toEqual([4, ['A', 5, 6, 7], 8]);
    expect(run(grouped, click(5), drop([5, 6], -1, null)).list.entries).toBe(grouped.list.entries);
  });

  it('lets a group without a signal disappear with its dividers', () => {
    const divided = run(grouped, click(5), { type: 'insertDivider' }, { type: 'cancelRename' });
    expect(show(divided)).toEqual([4, ['A', '|', 5, 6], 7, 8]);
    const next = run(divided, click(5), ctrlClick(6), drop([5, 6], null, null));
    expect(state(next)).toEqual([[4, 7, 8, 5, 6], [5, 6], 6]);
  });

  it('gives the selection to the header of a collapsed group', () => {
    const next = run(grouped, collapse(-1), click(8), ctrlClick(7), drop([7, 8], -1, null));
    expect(state(next)).toEqual([[4, ['A-', 5, 6, 7, 8]], [-1], -1]);
    expect(state(run(next, collapse(-1, false)))).toEqual([
      [4, ['A', 5, 6, 7, 8]],
      [-1, 5, 6, 7, 8],
      -1,
    ]);
  });

  it('keeps the rows of a moved group selected, and the active row', () => {
    const next = run(grouped, click(-1), drop([-1], null, null));
    expect(state(next)).toEqual([[4, 7, 8, ['A', 5, 6]], [-1, 5, 6], -1]);
    const inside = run(grouped, click(-1), { type: 'activate', key: 6 }, drop([-1], null, 4));
    expect(inside.list.selection.active).toBe(6);
  });

  it('moves only what is left of the dragged rows', () => {
    // As when a message has taken the active one, whose header has got the selection.
    const next = run(grouped, click(-1), drop([99, 8], null, 4));
    expect(state(next)).toEqual([[8, 4, ['A', 5, 6], 7], [8], 8]);
  });

  it('leaves a group what it was made for', () => {
    const module = run(EMPTY_ROW_HISTORY, add([9]), add([1, 2], dut), add([10]));
    const own = run(module, click(9), { type: 'group' }, { type: 'rename', name: 'Own' });
    const moved = run(own, click(-1), drop([-1], -2, null));
    expect(show(moved)).toEqual([['Own', 9, ['u_dut', 1, 2]], 10]);
    expect(show(run(moved, add([3], dut)))).toEqual([['Own', 9, ['u_dut', 1, 2, 3]], 10]);
  });

  it('is one step, which brings back the selection', () => {
    const before = run(grouped, click(8), ctrlClick(5));
    const after = run(before, drop([5, 8], null, 4));
    expect(state(after)).toEqual([[5, 8, 4, ['A', 6], 7], [5, 8], 5]);
    const undone = run(after, click(7), undo);
    expect(state(undone)).toEqual(state(before));
    expect(state(run(undone, redo))).toEqual(state(after));
  });

  it('is no step when nothing changes', () => {
    const before = run(EMPTY_ROW_HISTORY, add([4, 5]), undo, redo, click(4));
    expect(run(before, drop([4], null, 5))).toBe(before);
    expect(run(before, drop([4, 5], null, null))).toBe(before);
    expect(run(before, up)).toBe(before);
  });
});

describe('moving rows by one place', () => {
  const steps = (history: RowHistory, action: RowHistoryAction, count: number) => {
    const shown = [];
    let current = history;
    for (let step = 0; step < count; step++) {
      current = run(current, action);
      shown.push(show(current));
    }
    return shown;
  };

  it('goes through open groups to the end, and back the same way', () => {
    const start = run(grouped, click(4));
    const way = [
      [4, ['A', 5, 6], 7, 8],
      [['A', 4, 5, 6], 7, 8],
      [['A', 5, 4, 6], 7, 8],
      [['A', 5, 6, 4], 7, 8],
      [['A', 5, 6], 4, 7, 8],
      [['A', 5, 6], 7, 4, 8],
      [['A', 5, 6], 7, 8, 4],
    ];
    expect(steps(start, down, 7)).toEqual([...way.slice(1), way[6]]);
    const end = run(start, down, down, down, down, down, down);
    expect(steps(end, up, 7)).toEqual([...way.slice(0, 6).reverse(), way[0]]);
  });

  it('goes past collapsed groups', () => {
    const start = run(grouped, collapse(-1), click(4), down);
    expect(show(start)).toEqual([['A-', 5, 6], 4, 7, 8]);
    expect(show(run(start, up))).toEqual([4, ['A-', 5, 6], 7, 8]);
  });

  it('takes the ends of nested groups one after the other', () => {
    const nested = run(grouped, click(-1), { type: 'group' }, { type: 'rename', name: 'B' });
    const start = run(nested, click(-1), ctrlClick(4), { type: 'group' });
    expect(show(start)).toEqual([['Group 1', 4, ['B', 5, 6]], 7, 8]);
    expect(steps(run(start, { type: 'cancelRename' }, click(7)), up, 4)).toEqual([
      [['Group 1', 4, ['B', 5, 6], 7], 8],
      [['Group 1', 4, ['B', 5, 6, 7]], 8],
      [['Group 1', 4, ['B', 5, 7, 6]], 8],
      [['Group 1', 4, ['B', 7, 5, 6]], 8],
    ]);
  });

  it('moves several rows as one block, from the first or the last of them', () => {
    const start = run(grouped, click(8), ctrlClick(5));
    expect(show(run(start, up))).toEqual([4, 5, 8, ['A', 6], 7]);
    expect(run(start, down)).toBe(start);
    const other = run(grouped, click(4), ctrlClick(7));
    expect(show(run(other, down))).toEqual([['A', 5, 6], 8, 4, 7]);
    expect(run(other, up)).toBe(other);
  });

  it('moves a group with its rows, not into itself', () => {
    expect(steps(run(grouped, click(-1)), down, 2)).toEqual([
      [4, 7, ['A', 5, 6], 8],
      [4, 7, 8, ['A', 5, 6]],
    ]);
  });

  it('dissolves a group that its last signal leaves', () => {
    const single = run(five, click(5), { type: 'group' }, { type: 'cancelRename' }, click(5));
    expect(show(single)).toEqual([4, ['Group 1', 5], 6, 7, 8]);
    expect(show(run(single, up))).toEqual([4, 5, 6, 7, 8]);
    expect(show(run(single, down))).toEqual([4, 5, 6, 7, 8]);
  });

  it('scrolls to the active row', () => {
    const { list } = run(grouped, click(4), down);
    expect(list.reveal).toEqual({ first: 1, last: 1 });
  });

  it('does nothing without a selection', () => {
    expect(run(EMPTY_ROW_HISTORY, down)).toBe(EMPTY_ROW_HISTORY);
  });
});

describe('a held key', () => {
  const start = run(grouped, click(4));

  it('is one step with its first press', () => {
    const held = run(start, down, heldDown, heldDown);
    expect(show(held)).toEqual([['A', 5, 6, 4], 7, 8]);
    expect(held.steps).toHaveLength(start.steps.length + 1);
    const undone = run(held, undo);
    expect(state(undone)).toEqual(state(start));
    expect(state(run(undone, redo))).toEqual(state(held));
    expect(show(run(held, undo, undo))).toEqual([4, 5, 6, 7, 8]);
  });

  it('ends with the next press, also in the same direction', () => {
    const twice = run(start, down, heldDown, down, heldDown);
    expect(show(run(twice, undo))).toEqual([['A', 5, 4, 6], 7, 8]);
    expect(state(run(twice, undo, undo))).toEqual(state(start));
    const back = run(start, down, heldDown, up, heldUp);
    expect(show(back)).toEqual(show(start));
    expect(show(run(back, undo))).toEqual([['A', 5, 4, 6], 7, 8]);
  });

  it.each<[string, RowHistoryAction[], unknown[]]>([
    ['another selection', [click(8)], [['A', 4, 5, 6], 7, 8]],
    ['a drop', [drop([4], null, 8)], [['A', 5, 6], 7, 4, 8]],
    ['a collapsed group', [collapse(-1), click(7)], [['A-', 4, 5, 6], 7, 8]],
    ['other formats', [{ type: 'setPackets', packets: new Map() }], [['A', 4, 5, 6], 7, 8]],
    ['undo and redo', [undo, redo], [['A', 4, 5, 6], 7, 8]],
  ])('is another step after %s', (_, between, expected) => {
    const before = run(start, down, ...between);
    const after = run(before, heldUp);
    expect(after.steps).toHaveLength(before.steps.length + 1);
    expect(show(run(after, undo))).toEqual(expected);
  });

  it('is no step after undo of all', () => {
    const none = run(five, undo);
    expect(run(none, heldDown)).toBe(none);
    expect(canUndo(none)).toBe(false);
  });
});
