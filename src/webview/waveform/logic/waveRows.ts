import type { LayoutColor } from '../../../shared/waveLayout';
import type { RowClocks } from './clockDomains';
import { hasWave, type ListRow, type WaveEntry, type WaveSource } from './rowEntries';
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
  /** Tooltip of the name of a wave. */
  titleAt: (index: number) => string;
  /** What the user has chosen for a wave, else that of its clock while clocks have colors. */
  colorAt: (index: number) => LayoutColor | undefined;
  isSelected: (index: number) => boolean;
}

/** @param clocks absent while clocks have no colors. */
export function createWaveRows(
  list: RowList,
  viewOf: (source: WaveSource) => RowView,
  clocks?: RowClocks
): WaveRows {
  /** They are read in each frame of a moving cursor. */
  const titles = new Map<number, string>();
  const makeTitle = (entry: WaveEntry): string => {
    if (!hasWave(entry)) {
      return '';
    }
    const { title } = viewOf(entry);
    const clock = clocks?.textOf(entry);
    return clock === undefined ? title : `${title}\n${clock}`;
  };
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
    titleAt: (index) => {
      const title = titles.get(index) ?? makeTitle(list.rows[index].entry);
      titles.set(index, title);
      return title;
    },
    colorAt: (index) => {
      const { entry } = list.rows[index];
      return hasWave(entry) ? (entry.color ?? clocks?.colorOf(entry)) : undefined;
    },
    isSelected: (index) => list.selection.keys.has(list.keys[index]),
  };
}
