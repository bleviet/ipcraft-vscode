/** The signal tree: its rows, and the search over the full paths of its variables. */

import type { WaveHierarchy } from '../../../shared/messages/waveform';

export interface SignalTree {
  hierarchy: WaveHierarchy;
  /**
   * Child scopes and variables of each scope; the last entry holds those outside any scope.
   * Scopes without a variable anywhere below them are left out, such as the packages in GHDL files.
   */
  scopes: number[][];
  vars: number[][];
}

export interface TreeNode {
  kind: 'scope' | 'var';
  /** Index into the scopes or variables of the hierarchy. */
  index: number;
  depth: number;
}

export function buildSignalTree(hierarchy: WaveHierarchy): SignalTree {
  const root = hierarchy.scopes.length;
  const scopes: number[][] = Array.from({ length: root + 1 }, () => []);
  const vars: number[][] = Array.from({ length: root + 1 }, () => []);
  hierarchy.vars.forEach((variable, index) => {
    vars[variable.scope === -1 ? root : variable.scope].push(index);
  });
  const hasVars = vars.map((direct) => direct.length > 0);
  // A parent precedes its children, so going backward finishes a scope before its parent.
  for (let index = root - 1; index >= 0; index--) {
    const { parent } = hierarchy.scopes[index];
    if (hasVars[index] && parent !== -1) {
      hasVars[parent] = true;
    }
  }
  hierarchy.scopes.forEach(({ parent }, index) => {
    if (hasVars[index]) {
      scopes[parent === -1 ? root : parent].push(index);
    }
  });
  return { hierarchy, scopes, vars };
}

/** The scopes without a parent. */
export function rootScopes(tree: SignalTree): number[] {
  return tree.scopes[tree.hierarchy.scopes.length];
}

/** The rows of the tree with the given scopes expanded; scopes come before variables. */
export function flattenTree(tree: SignalTree, expanded: ReadonlySet<number>): TreeNode[] {
  const nodes: TreeNode[] = [];
  const addChildren = (scope: number, depth: number): void => {
    for (const index of tree.scopes[scope]) {
      nodes.push({ kind: 'scope', index, depth });
      if (expanded.has(index)) {
        addChildren(index, depth + 1);
      }
    }
    for (const index of tree.vars[scope]) {
      nodes.push({ kind: 'var', index, depth });
    }
  };
  addChildren(tree.hierarchy.scopes.length, 0);
  return nodes;
}

/** Dotted path of a scope; empty for -1. */
export function scopePath(hierarchy: WaveHierarchy, scope: number): string {
  const names: string[] = [];
  for (let index = scope; index !== -1; index = hierarchy.scopes[index].parent) {
    names.unshift(hierarchy.scopes[index].name);
  }
  return names.join('.');
}

/** The lowercase full path of every variable. */
export function searchPaths(hierarchy: WaveHierarchy): string[] {
  // A parent precedes its children, so one pass resolves every scope.
  const prefixes: string[] = [];
  for (const { name, parent } of hierarchy.scopes) {
    prefixes.push(`${parent === -1 ? '' : prefixes[parent]}${name.toLowerCase()}.`);
  }
  return hierarchy.vars.map(
    ({ name, scope }) => (scope === -1 ? '' : prefixes[scope]) + name.toLowerCase()
  );
}

function matchesInOrder(path: string, terms: string[]): boolean {
  let from = 0;
  for (const term of terms) {
    const at = path.indexOf(term, from);
    if (at === -1) {
      return false;
    }
    from = at + term.length;
  }
  return true;
}

/** The variables whose path has the space-separated terms of `query` in order, as a flat list. */
export function searchVars(paths: string[], query: string): TreeNode[] {
  const terms = query.toLowerCase().split(/\s+/).filter(Boolean);
  const nodes: TreeNode[] = [];
  paths.forEach((path, index) => {
    if (matchesInOrder(path, terms)) {
      nodes.push({ kind: 'var', index, depth: 0 });
    }
  });
  return nodes;
}

/** Key of a node for the selection: the variable, or a negative number for a scope. */
export function nodeKey({ kind, index }: Pick<TreeNode, 'kind' | 'index'>): number {
  return kind === 'var' ? index : -1 - index;
}

/** The variables of a scope and of all scopes below it, in the order of the expanded tree. */
export function varsBelow(tree: SignalTree, scope: number): number[] {
  const below: number[] = [];
  const collect = (from: number): void => {
    tree.scopes[from].forEach(collect);
    tree.vars[from].forEach((index) => below.push(index));
  };
  collect(scope);
  return below;
}

/** Every variable of the file, in the order of the expanded tree. */
export function allVars(tree: SignalTree): number[] {
  return varsBelow(tree, tree.hierarchy.scopes.length);
}

/** The variables that adding a selection adds, in tree order: a scope adds its direct ones. */
export function varsOfSelection(tree: SignalTree, keys: ReadonlySet<number>): number[] {
  const selected = new Set<number>();
  keys.forEach((key) => {
    if (key >= 0) {
      selected.add(key);
    } else {
      tree.vars[-1 - key].forEach((index) => selected.add(index));
    }
  });
  return inTreeOrder(tree, selected);
}

export function inTreeOrder(tree: SignalTree, vars: ReadonlySet<number>): number[] {
  return allVars(tree).filter((index) => vars.has(index));
}
