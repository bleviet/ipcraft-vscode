/** The signal tree: its rows, and the search over the full paths of its variables. */

import type { WaveHierarchy } from '../../../shared/messages/waveform';
import { scopesInFile, varsInFile, type RunHierarchy } from './nextRun';

export interface SignalTree {
  hierarchy: RunHierarchy;
  /**
   * Child scopes and variables of each scope that the file has, in its order; the last entry holds
   * those outside any scope.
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

export function buildSignalTree(hierarchy: RunHierarchy): SignalTree {
  const root = hierarchy.scopes.length;
  const scopes: number[][] = Array.from({ length: root + 1 }, () => []);
  const vars: number[][] = Array.from({ length: root + 1 }, () => []);
  varsInFile(hierarchy).forEach((index) => {
    const { scope } = hierarchy.vars[index];
    vars[scope === -1 ? root : scope].push(index);
  });
  const hasVars = vars.map((direct) => direct.length > 0);
  // A parent precedes its children, so going backward finishes a scope before its parent.
  for (let index = root - 1; index >= 0; index--) {
    const { parent } = hierarchy.scopes[index];
    if (hasVars[index] && parent !== -1) {
      hasVars[parent] = true;
    }
  }
  scopesInFile(hierarchy).forEach((index) => {
    const { parent } = hierarchy.scopes[index];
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

/** The name of a node, a variable with its range. */
export function nodeName({ scopes, vars }: WaveHierarchy, { kind, index }: TreeNode): string {
  if (kind === 'scope') {
    return scopes[index].name;
  }
  const { name, range = '' } = vars[index];
  return name + range;
}

export function isScopeKey(key: number): boolean {
  return key < 0;
}

/** Every variable of the file, in the order of the expanded tree. */
export function allVars(tree: SignalTree): number[] {
  const all: number[] = [];
  const collect = (scope: number): void => {
    tree.scopes[scope].forEach(collect);
    tree.vars[scope].forEach((index) => all.push(index));
  };
  collect(tree.hierarchy.scopes.length);
  return all;
}

/**
 * The variables that adding a selection adds, in tree order. A scope adds its direct ones; without
 * any, such as a generate block, it passes the request on to the scopes inside it. With
 * `withBelow` every scope passes it on.
 */
export function varsOfSelection(
  tree: SignalTree,
  keys: ReadonlySet<number>,
  withBelow = false
): number[] {
  const added: number[] = [];
  // One pass over the file, so that nested selected scopes cost no more than one.
  const collect = (scope: number, isAdded: boolean): void => {
    const vars = tree.vars[scope];
    const passesOn = isAdded && (withBelow || vars.length === 0);
    for (const child of tree.scopes[scope]) {
      collect(child, passesOn || keys.has(nodeKey({ kind: 'scope', index: child })));
    }
    for (const index of vars) {
      if (isAdded || keys.has(index)) {
        added.push(index);
      }
    }
  };
  collect(tree.hierarchy.scopes.length, false);
  return added;
}
