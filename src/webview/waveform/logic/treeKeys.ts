import type { TreeNode } from './signalTree';

export type TreeKeyResult =
  | { type: 'activate'; index: number }
  | { type: 'move'; direction: 1 | -1 }
  | { type: 'toggle'; scope: number }
  | { type: 'add' };

/** Index of the scope row that holds row `active`, or null at the top level. */
function parentRow(nodes: TreeNode[], active: number): number | null {
  for (let index = active - 1; index >= 0; index--) {
    if (nodes[index].depth < nodes[active].depth) {
      return index;
    }
  }
  return null;
}

/** Keys that do the same as others: those of Vim for the arrows, and Space for Enter. */
const SAME_KEYS: Record<string, string> = {
  h: 'ArrowLeft',
  j: 'ArrowDown',
  k: 'ArrowUp',
  l: 'ArrowRight',
  ' ': 'Enter',
};

/** What a key does in the signal tree; `active` is the index of the active row, or -1. */
export function treeKeyResult(
  pressed: string,
  nodes: TreeNode[],
  active: number,
  expanded: ReadonlySet<number>
): TreeKeyResult | null {
  if (nodes.length === 0) {
    return null;
  }
  const key = SAME_KEYS[pressed.toLowerCase()] ?? pressed;
  if (key === 'ArrowDown') {
    return { type: 'move', direction: 1 };
  }
  if (key === 'ArrowUp') {
    return { type: 'move', direction: -1 };
  }
  if (active === -1) {
    return null;
  }
  const node = nodes[active];
  const isExpanded = node.kind === 'scope' && expanded.has(node.index);
  switch (key) {
    case 'Enter':
      return { type: 'add' };
    case 'ArrowRight':
      if (node.kind !== 'scope') {
        return null;
      }
      return isExpanded ? { type: 'move', direction: 1 } : { type: 'toggle', scope: node.index };
    case 'ArrowLeft': {
      if (isExpanded) {
        return { type: 'toggle', scope: node.index };
      }
      const parent = parentRow(nodes, active);
      return parent === null ? null : { type: 'activate', index: parent };
    }
    default:
      return null;
  }
}
