import type { ListRow, WaveEntry, WaveSource } from './rowEntries';
import { activeRow, type RowList } from './rowList';
import type { RowView } from './rowView';

/** The rows for the table and the canvas, which only look at those in view. */
export interface WaveRows {
  count: number;
  /** Index of the active row; -1 without one. */
  active: number;
  rowAt: (index: number) => ListRow;
  viewOf: (source: WaveSource) => RowView;
  /** The name of a row; that of a divider can be empty. */
  nameOf: (entry: WaveEntry) => string;
  /** What to show of the wave in a row; null for a header or divider. */
  viewAt: (index: number) => RowView | null;
  isSelected: (index: number) => boolean;
}

export function createWaveRows(list: RowList, viewOf: (source: WaveSource) => RowView): WaveRows {
  return {
    count: list.rows.length,
    active: activeRow(list),
    rowAt: (index) => list.rows[index],
    viewOf,
    nameOf: (entry) =>
      entry.kind === 'group' || entry.kind === 'divider' ? entry.name : viewOf(entry).name,
    viewAt: (index) => {
      const { entry } = list.rows[index];
      return entry.kind === 'group' || entry.kind === 'divider' ? null : viewOf(entry);
    },
    isSelected: (index) => list.selection.keys.has(list.keys[index]),
  };
}
