import type { WaveHierarchy } from '../../../../shared/messages/waveform';
import {
  allVars,
  buildSignalTree,
  flattenTree,
  nodeKey,
  rootScopes,
  scopePath,
  searchPaths,
  searchVars,
  varsOfSelection,
} from '../../../../webview/waveform/logic/signalTree';
import { treeKeyResult } from '../../../../webview/waveform/logic/treeKeys';

const variable = (name: string, scope: number) => ({ name, scope, signalId: 0, width: 1 });
const hierarchy: WaveHierarchy = {
  scopes: [
    { name: 'TB', parent: -1 },
    { name: 'u_dut', parent: 0 },
    { name: 'u_fifo', parent: 1 },
  ],
  vars: [
    variable('clk', 0),
    variable('clk', 1),
    variable('wr_data', 2),
    variable('rd_data', 2),
    variable('loose', -1),
  ],
  enums: [],
};
const tree = buildSignalTree(hierarchy);

describe('signal tree', () => {
  it('lists the rows of the expanded scopes, scopes first', () => {
    expect(rootScopes(tree)).toEqual([0]);
    expect(flattenTree(tree, new Set())).toEqual([
      { kind: 'scope', index: 0, depth: 0 },
      { kind: 'var', index: 4, depth: 0 },
    ]);
    expect(flattenTree(tree, new Set([0, 2]))).toEqual([
      { kind: 'scope', index: 0, depth: 0 },
      { kind: 'scope', index: 1, depth: 1 },
      { kind: 'var', index: 0, depth: 1 },
      { kind: 'var', index: 4, depth: 0 },
    ]);
  });

  it('leaves out scopes without a variable anywhere below them', () => {
    const packages = buildSignalTree({
      scopes: [
        { name: 'standard', parent: -1 },
        { name: 'tb', parent: -1 },
        { name: 'u_empty', parent: 1 },
        { name: 'u_wrapper', parent: 1 },
        { name: 'u_core', parent: 3 },
        { name: 'u_nothing', parent: 2 },
      ],
      vars: [variable('clk', 4)],
      enums: [],
    });
    expect(rootScopes(packages)).toEqual([1]);
    const rows = flattenTree(packages, new Set([0, 1, 2, 3, 4, 5]));
    expect(rows.map(({ kind, index }) => [kind, index])).toEqual([
      ['scope', 1],
      ['scope', 3],
      ['scope', 4],
      ['var', 0],
    ]);
  });

  it('adds the selection in tree order, a scope with its direct variables', () => {
    const scope = (index: number) => nodeKey({ kind: 'scope', index });
    expect(varsOfSelection(tree, new Set([3]))).toEqual([3]);
    expect(varsOfSelection(tree, new Set([scope(2)]))).toEqual([2, 3]);
    expect(varsOfSelection(tree, new Set([scope(0)]))).toEqual([0]);
    expect(varsOfSelection(tree, new Set([4, 0, 3, scope(1), scope(2)]))).toEqual([2, 3, 1, 0, 4]);
    expect(varsOfSelection(tree, new Set([0, 1]))).toEqual([1, 0]);
  });

  it('adds the selection with everything below it, or the whole file', () => {
    const scope = (index: number) => nodeKey({ kind: 'scope', index });
    expect(varsOfSelection(tree, new Set([scope(2)]), true)).toEqual([2, 3]);
    expect(varsOfSelection(tree, new Set([scope(1), 4]), true)).toEqual([2, 3, 1, 4]);
    expect(varsOfSelection(tree, new Set([scope(0), scope(2)]), true)).toEqual([2, 3, 1, 0]);
    expect(varsOfSelection(tree, new Set([0]), true)).toEqual([0]);
    expect(allVars(tree)).toEqual([2, 3, 1, 0, 4]);
  });

  it('goes from a scope without variables down to the first ones with some', () => {
    // tb has none, g(0) holds u_a with u_deep inside, g(1) holds g_inner with u_b inside.
    const generated = buildSignalTree({
      scopes: [
        { name: 'tb', parent: -1 },
        { name: 'g(0)', parent: 0 },
        { name: 'u_a', parent: 1 },
        { name: 'u_deep', parent: 2 },
        { name: 'g(1)', parent: 0 },
        { name: 'g_inner', parent: 4 },
        { name: 'u_b', parent: 5 },
      ],
      vars: [variable('a', 2), variable('deep', 3), variable('b', 6)],
      enums: [],
    });
    const added = (scopes: number[], withBelow?: boolean): number[] =>
      varsOfSelection(generated, new Set(scopes.map((index) => -1 - index)), withBelow);
    expect(added([1])).toEqual([0]);
    expect(added([4])).toEqual([2]);
    expect(added([1, 4])).toEqual([0, 2]);
    expect(added([0])).toEqual([0, 2]);
    expect(added([1, 3])).toEqual([1, 0]);
    expect(added([1], true)).toEqual([1, 0]);
  });

  it('visits a scope once, however many scopes around it are selected', () => {
    const depth = 1000;
    const nested = buildSignalTree({
      scopes: Array.from({ length: depth }, (_, i) => ({ name: `u_${i}`, parent: i - 1 })),
      vars: [variable('innermost', depth - 1)],
      enums: [],
    });
    let reads = 0;
    const counted = {
      ...nested,
      scopes: new Proxy(nested.scopes, {
        get: (scopes, key, receiver) => {
          reads++;
          return Reflect.get(scopes, key, receiver) as unknown;
        },
      }),
    };
    const everyScope = new Set(Array.from({ length: depth }, (_, i) => -1 - i));
    expect(varsOfSelection(counted, everyScope)).toEqual([0]);
    expect(varsOfSelection(counted, everyScope, true)).toEqual([0]);
    expect(reads).toBeLessThan(5 * depth);
  });

  it('builds paths', () => {
    expect(scopePath(hierarchy, 2)).toBe('TB.u_dut.u_fifo');
    expect(scopePath(hierarchy, -1)).toBe('');
    expect(searchPaths(hierarchy)).toEqual([
      'tb.clk',
      'tb.u_dut.clk',
      'tb.u_dut.u_fifo.wr_data',
      'tb.u_dut.u_fifo.rd_data',
      'loose',
    ]);
  });

  it.each([
    ['CLK', [0, 1]],
    ['dut data', [2, 3]],
    ['data dut', []],
    ['  fifo   wr ', [2]],
    ['u_dut.u_fifo', [2, 3]],
    ['data data', []],
  ])('finds the terms of "%s" in order', (query, found) => {
    expect(searchVars(searchPaths(hierarchy), query).map(({ index }) => index)).toEqual(found);
  });

  it('stays fast with 100 000 variables', () => {
    const scopes = Array.from({ length: 1000 }, (_, i) => ({
      name: `u_${i}`,
      parent: i === 0 ? -1 : 0,
    }));
    const vars = Array.from({ length: 100000 }, (_, i) => variable(`signal_${i}`, i % 1000));
    const large = buildSignalTree({ scopes, vars, enums: [] });
    expect(flattenTree(large, new Set(scopes.keys()))).toHaveLength(101000);
    expect(searchVars(searchPaths(large.hierarchy), 'u_42 signal_99042')).toHaveLength(1);
  });
});

describe('treeKeyResult', () => {
  const expanded = new Set([0]);
  const nodes = flattenTree(tree, expanded);
  // 0 TB (expanded), 1 u_dut (collapsed), 2 clk, 3 loose

  it('moves inside the list', () => {
    expect(treeKeyResult('ArrowDown', nodes, -1, expanded)).toEqual({ type: 'move', direction: 1 });
    expect(treeKeyResult('ArrowUp', nodes, 0, expanded)).toEqual({ type: 'move', direction: -1 });
    expect(treeKeyResult('ArrowDown', [], -1, expanded)).toBeNull();
    expect(treeKeyResult('j', nodes, -1, expanded)).toEqual({ type: 'move', direction: 1 });
    expect(treeKeyResult('K', nodes, 0, expanded)).toEqual({ type: 'move', direction: -1 });
    expect(treeKeyResult('l', nodes, 1, expanded)).toEqual({ type: 'toggle', scope: 1 });
  });

  it('expands, enters, leaves and collapses scopes', () => {
    expect(treeKeyResult('ArrowRight', nodes, 1, expanded)).toEqual({ type: 'toggle', scope: 1 });
    expect(treeKeyResult('ArrowRight', nodes, 0, expanded)).toEqual({ type: 'move', direction: 1 });
    expect(treeKeyResult('ArrowRight', nodes, 2, expanded)).toBeNull();
    expect(treeKeyResult('ArrowLeft', nodes, 2, expanded)).toEqual({ type: 'activate', index: 0 });
    expect(treeKeyResult('ArrowLeft', nodes, 0, expanded)).toEqual({ type: 'toggle', scope: 0 });
    expect(treeKeyResult('ArrowLeft', nodes, 3, expanded)).toBeNull();
  });

  it('adds the active node with Enter or Space', () => {
    expect(treeKeyResult(' ', nodes, 2, expanded)).toEqual({ type: 'add' });
    expect(treeKeyResult('Enter', nodes, 2, expanded)).toEqual({ type: 'add' });
    expect(treeKeyResult('Enter', nodes, -1, expanded)).toBeNull();
  });
});
