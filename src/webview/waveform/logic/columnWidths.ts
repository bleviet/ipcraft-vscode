export interface ColumnWidths {
  tree: number;
  name: number;
  value: number;
}

const DEFAULT_WIDTHS: ColumnWidths = { tree: 260, name: 220, value: 120 };

export const MIN_TREE_WIDTH = 140;
export const MIN_COLUMN_WIDTH = 60;

/** Room for the eight digits of a 32-bit value. */
const COMPACT_VALUE_WIDTH = 80;

/** The widths a page starts with: the usual ones, or less so that the waves get half of it. */
export function initialColumnWidths(pageWidth: number): ColumnWidths {
  const { tree, name, value } = DEFAULT_WIDTHS;
  const share = Math.min(1, pageWidth / 2 / (tree + name + value));
  const compactValue = Math.max(COMPACT_VALUE_WIDTH, Math.round(value * share));
  const rest = Math.min(tree + name, pageWidth / 2 - compactValue);
  return {
    tree: Math.max(MIN_TREE_WIDTH, Math.round((rest * tree) / (tree + name))),
    name: Math.max(MIN_COLUMN_WIDTH, Math.round((rest * name) / (tree + name))),
    value: compactValue,
  };
}
