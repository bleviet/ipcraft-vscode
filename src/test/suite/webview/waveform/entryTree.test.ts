import {
  dissolveGroups,
  groupEntries,
  insertDivider,
  nextId,
  openGroupsOf,
  removeEntries,
  replaceEntry,
  setSelectedRadix,
  wholeGroup,
} from '../../../../webview/waveform/logic/entryTree';
import {
  signalsOf,
  type WaveDivider,
  type WaveEntry,
  type WaveGroup,
  type WaveSignal,
} from '../../../../webview/waveform/logic/rowEntries';
import { showEntries } from './showEntries';

const signal = (varIndex: number): WaveSignal => ({ kind: 'signal', varIndex, radix: 'hex' });
const group = (id: number, name: string, ...members: WaveEntry[]): WaveGroup => ({
  kind: 'group',
  id,
  name,
  origin: null,
  isCollapsed: false,
  members,
});

describe('the tree of entries', () => {
  const [s0, s1, s2, s3, s4] = [0, 1, 2, 3, 4].map(signal);
  const divider: WaveDivider = { kind: 'divider', id: 7, name: 'x' };
  const inner = group(3, 'inner', divider, s2);
  const other = group(4, 'other', s3);
  const outer = group(2, 'outer', s1, inner, other);
  const tree = [s0, outer, s4];

  it('removes groups that lose their last signal, at every level', () => {
    expect(showEntries(removeEntries(tree, [s2]))).toEqual([0, ['outer', 1, ['other', 3]], 4]);
    expect(showEntries(removeEntries(tree, [s1, s2, other]))).toEqual([0, 4]);
  });

  it('keeps the entries that do not change the same objects', () => {
    const next = removeEntries(tree, [s2]);
    expect(next[0]).toBe(s0);
    expect((next[1] as WaveGroup).members[1]).toBe(other);
    expect(removeEntries(tree, [])).toBe(tree);
  });

  it('puts a new group where the first entry stood, in the same parent', () => {
    const { entries, group: added } = groupEntries(tree, [s2, other, s4]);
    expect(showEntries(entries)).toEqual([
      0,
      ['outer', 1, ['inner', '|x', ['Group 1', 2, ['other', 3], 4]]],
    ]);
    expect(added.id).toBe(8);
    expect(added.members[1]).toBe(other);
  });

  it('finds the group that is selected as a whole', () => {
    expect(wholeGroup(tree, [inner])).toBe(inner);
    expect(wholeGroup(tree, [s2])).toBe(inner);
    expect(wholeGroup(tree, [s1, inner, other])).toBe(outer);
    expect(wholeGroup(tree, [s1, inner])).toBeNull();
    expect(wholeGroup(tree, [s2, s3])).toBeNull();
  });

  it('dissolves one level', () => {
    expect(showEntries(dissolveGroups(tree, [outer]))).toEqual([
      0,
      1,
      ['inner', '|x', 2],
      ['other', 3],
      4,
    ]);
  });

  it('inserts a divider beside any row, with a new id', () => {
    expect(nextId(tree)).toBe(8);
    expect(showEntries(insertDivider(tree, 2).entries)).toEqual([
      0,
      ['outer', 1, ['inner', '|x', '|', 2], ['other', 3]],
      4,
    ]);
    expect(showEntries(insertDivider(tree, -4).entries)).toEqual([
      0,
      ['outer', 1, ['inner', '|x', 2], '|', ['other', 3]],
      4,
    ]);
    expect(insertDivider(tree, null).entries).toHaveLength(4);
  });

  it('sets the radix below a selected header only', () => {
    const next = signalsOf(setSelectedRadix(tree, new Set([-3, 4]), 'binary'));
    expect(next.map(({ radix }) => radix)).toEqual(['hex', 'hex', 'binary', 'hex', 'binary']);
  });

  it('opens the groups around a signal, and no others', () => {
    const closed = [other, inner].reduce<readonly WaveEntry[]>(
      (entries, each) => replaceEntry(entries, each, { ...each, isCollapsed: true }),
      tree
    );
    expect(showEntries(openGroupsOf(closed, 2))).toEqual([
      0,
      ['outer', 1, ['inner', '|x', 2], ['other-', 3]],
      4,
    ]);
  });
});
