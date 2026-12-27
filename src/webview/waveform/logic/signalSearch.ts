import { createFuzzySearch } from './fuzzySearch';
import { varsInFile, type RunHierarchy } from './nextRun';
import { searchPaths, searchVars, type TreeNode } from './signalTree';

const BIT_RANGE = /\[\d+(:\d+)?\]\s*$/;

export interface SearchResults {
  /** The variables as a flat list. */
  nodes: TreeNode[];
  /** No path has the terms of the query; these only have its letters, the best first. */
  isFuzzy: boolean;
}

/** Makes the search over the full paths of the variables, which it builds once. */
export function createSignalSearch(hierarchy: RunHierarchy): (query: string) => SearchResults {
  // Only those of the file, and in its order. A result names a place in it.
  const order = varsInFile(hierarchy);
  const file = { ...hierarchy, vars: order.map((index) => hierarchy.vars[index]) };
  const paths = searchPaths(file);
  const fuzzySearch = createFuzzySearch(file, paths);
  return (query) => {
    // The paths have no bit range, but a pasted name can have one.
    const withoutRange = query.replace(BIT_RANGE, '');
    for (const text of new Set([query, withoutRange])) {
      const exact = searchVars(paths, text);
      if (exact.length > 0) {
        return {
          nodes: exact.map((node) => ({ ...node, index: order[node.index] })),
          isFuzzy: false,
        };
      }
    }
    const similar = fuzzySearch(withoutRange);
    return {
      nodes: similar.map((at) => ({ kind: 'var', index: order[at], depth: 0 })),
      isFuzzy: similar.length > 0,
    };
  };
}
