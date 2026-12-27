import type { WaveHierarchy } from '../../../shared/messages/waveform';
import { createFuzzySearch } from './fuzzySearch';
import { searchPaths, searchVars, type TreeNode } from './signalTree';

const BIT_RANGE = /\[\d+(:\d+)?\]\s*$/;

export interface SearchResults {
  /** The variables as a flat list. */
  nodes: TreeNode[];
  /** No path has the terms of the query; these only have its letters, the best first. */
  isFuzzy: boolean;
}

/** Makes the search over the full paths of the variables, which it builds once. */
export function createSignalSearch(hierarchy: WaveHierarchy): (query: string) => SearchResults {
  const paths = searchPaths(hierarchy);
  const fuzzySearch = createFuzzySearch(hierarchy, paths);
  return (query) => {
    // The paths have no bit range, but a pasted name can have one.
    const withoutRange = query.replace(BIT_RANGE, '');
    for (const text of new Set([query, withoutRange])) {
      const exact = searchVars(paths, text);
      if (exact.length > 0) {
        return { nodes: exact, isFuzzy: false };
      }
    }
    const similar = fuzzySearch(withoutRange);
    return {
      nodes: similar.map((index) => ({ kind: 'var', index, depth: 0 })),
      isFuzzy: similar.length > 0,
    };
  };
}
