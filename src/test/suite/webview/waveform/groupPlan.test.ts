import type { WaveHierarchy } from '../../../../shared/messages/waveform';
import { addVars } from '../../../../webview/waveform/logic/addVars';
import {
  dissolveGroups,
  groupEntries,
  insertDivider,
  replaceEntry,
} from '../../../../webview/waveform/logic/entryTree';
import {
  createGroupPlanner,
  findScopeInterfaces,
} from '../../../../webview/waveform/logic/groupPlan';
import {
  forEachEntry,
  type WaveEntry,
  type WaveGroup,
} from '../../../../webview/waveform/logic/rowEntries';
import { allVars, buildSignalTree } from '../../../../webview/waveform/logic/signalTree';
import { showEntries, type Shown } from './showEntries';

/** A file with one module for each list of names. */
function design(...modules: string[][]) {
  const hierarchy: WaveHierarchy = {
    scopes: modules.map((_, i) => ({ name: `u_${i}`, parent: -1 })),
    vars: modules.flatMap((names, scope) =>
      names.map((name) => ({ name, scope, signalId: 0, width: 1 }))
    ),
    enums: [],
  };
  const tree = buildSignalTree(hierarchy);
  const plan = createGroupPlanner(tree, findScopeInterfaces(tree));
  const add = (entries: readonly WaveEntry[], fits: (name: string) => boolean = () => true) =>
    addVars(entries, plan(allVars(tree).filter((index) => fits(hierarchy.vars[index].name))))
      .entries;
  /** The entries with the names of the variables. */
  const show = (entries: readonly WaveEntry[]): Shown[] => {
    const named = (shown: Shown): Shown => {
      if (Array.isArray(shown)) {
        return shown.map(named);
      }
      return typeof shown === 'number' ? hierarchy.vars[shown].name : shown;
    };
    return showEntries(entries).map(named);
  };
  return { add, show };
}

const groupNamed = (entries: readonly WaveEntry[], name: string): WaveGroup => {
  const found: WaveGroup[] = [];
  forEachEntry(entries, (entry) => {
    if (entry.kind === 'group' && entry.name === name) {
      found.push(entry);
    }
  });
  return found[0];
};

const AXI = [
  ...['aclk', 'a_awaddr', 'a_awvalid', 'a_awready', 'a_wdata', 'a_wvalid'],
  ...['a_araddr', 'a_arvalid', 'done'],
];
const STREAMS = ['s_tdata', 's_tvalid', 'clk', 'm_tdata', 'm_tvalid', 'm_tlast'];

describe('the groups of a module', () => {
  it('has the channels of the only interface directly in the module', () => {
    const { add, show } = design(AXI);
    expect(show(add([]))).toEqual([
      [
        'u_0',
        ...['aclk', 'done'],
        ['Write address', 'a_awaddr', 'a_awvalid', 'a_awready'],
        ['Write data', 'a_wdata', 'a_wvalid'],
        ['Read address', 'a_araddr', 'a_arvalid'],
      ],
    ]);
  });

  it('has a group for each of several interfaces', () => {
    const { add, show } = design([...STREAMS, ...AXI], ['x', 'y']);
    expect(show(add([]))).toEqual([
      [
        'u_0',
        ...['clk', 'aclk', 'done'],
        ['s', 's_tdata', 's_tvalid'],
        ['m', 'm_tdata', 'm_tvalid', 'm_tlast'],
        [
          'a',
          ['Write address', 'a_awaddr', 'a_awvalid', 'a_awready'],
          ['Write data', 'a_wdata', 'a_wvalid'],
          ['Read address', 'a_araddr', 'a_arvalid'],
        ],
      ],
      ['u_1', 'x', 'y'],
    ]);
  });

  it('puts single signals of a channel or an interface one level up', () => {
    const valid = (name: string) => name.endsWith('valid');
    const one = design(AXI, ['valid', 'x']);
    expect(one.show(one.add([], valid))).toEqual([
      ['u_0', 'a_awvalid', 'a_wvalid', 'a_arvalid'],
      'valid',
    ]);
    const several = design([...STREAMS, ...AXI]);
    // The interfaces depend on the file, so the one with two or more keeps its group.
    expect(several.show(several.add([], valid))).toEqual([
      ['u_0', 's_tvalid', 'm_tvalid', ['a', 'a_awvalid', 'a_wvalid', 'a_arvalid']],
    ]);
  });
});

describe('signals that arrive later', () => {
  const { add, show } = design(AXI);
  const are =
    (...names: string[]) =>
    (name: string) =>
      names.includes(name);

  it('join their channel, one by one', () => {
    const first = add([], are('a_awaddr', 'a_awvalid', 'a_wdata', 'a_wvalid'));
    const more = add(add(first, are('a_awready')), are('done'));
    expect(show(more)).toEqual([
      [
        'u_0',
        'done',
        ['Write address', 'a_awaddr', 'a_awvalid', 'a_awready'],
        ['Write data', 'a_wdata', 'a_wvalid'],
      ],
    ]);
  });

  it('get a new channel at its place in the file', () => {
    const outer = add([], are('a_awaddr', 'a_awvalid', 'a_araddr', 'a_arvalid'));
    expect(show(add(outer, are('a_wdata', 'a_wvalid', 'aclk', 'done')))).toEqual([
      [
        'u_0',
        ...['aclk', 'done'],
        ['Write address', 'a_awaddr', 'a_awvalid'],
        ['Write data', 'a_wdata', 'a_wvalid'],
        ['Read address', 'a_araddr', 'a_arvalid'],
      ],
    ]);
    const read = add([], are('a_araddr', 'a_arvalid'));
    expect(show(add(read, are('a_wdata', 'a_wvalid')))).toEqual([
      ['u_0', ['Write data', 'a_wdata', 'a_wvalid'], ['Read address', 'a_araddr', 'a_arvalid']],
    ]);
  });

  it('leave the rows that are shown already in place', () => {
    const shown = add([], are('a_awvalid', 'a_wvalid', 'a_arvalid'));
    expect(show(add(shown, are('a_awaddr', 'a_awvalid', 'a_awready')))).toEqual([
      ['u_0', 'a_awvalid', 'a_wvalid', 'a_arvalid', ['Write address', 'a_awaddr', 'a_awready']],
    ]);
    expect(add(shown, are('a_awvalid', 'a_wvalid'))).toBe(shown);
  });

  it('find their channel wherever the user moved it, and open the groups around it', () => {
    const outer = add([], are('a_awaddr', 'a_awvalid', 'a_wdata', 'a_wvalid'));
    const loose = dissolveGroups(outer, [groupNamed(outer, 'u_0')]);
    expect(show(add(loose, are('a_awready')))).toEqual([
      ['Write address', 'a_awaddr', 'a_awvalid', 'a_awready'],
      ['Write data', 'a_wdata', 'a_wvalid'],
    ]);
    const channel = groupNamed(outer, 'Write address');
    const closed = replaceEntry(outer, channel, { ...channel, isCollapsed: true });
    const moved = groupEntries(closed, [groupNamed(closed, 'Write address')]);
    const hidden = replaceEntry(moved.entries, moved.group, { ...moved.group, isCollapsed: true });
    expect(show(add(hidden, are('a_awready')))).toEqual([
      [
        'u_0',
        ['Group 1', ['Write address', 'a_awaddr', 'a_awvalid', 'a_awready']],
        ['Write data', 'a_wdata', 'a_wvalid'],
      ],
    ]);
  });

  it('go above a divider that stands over the channels', () => {
    const outer = add([], are('aclk', 'a_awaddr', 'a_awvalid'));
    const { entries } = insertDivider(outer, -groupNamed(outer, 'Write address').id);
    expect(show(add(entries, are('done')))).toEqual([
      ['u_0', 'aclk', 'done', '|', ['Write address', 'a_awaddr', 'a_awvalid']],
    ]);
  });
});
