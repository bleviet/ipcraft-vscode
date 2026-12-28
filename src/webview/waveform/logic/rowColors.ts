/** The colors that the user gives to waves. */

import type { LayoutColor } from '../../../shared/waveLayout';
import { entriesInSelection, mapEntries } from './entryTree';
import type { WaveEntry, WaveSource } from './rowEntries';

const hasWave = (entry: WaveEntry): entry is WaveSource =>
  entry.kind !== 'group' && entry.kind !== 'divider';

export interface SelectedColor {
  /** Whether anything that can have a color is selected. */
  hasWave: boolean;
  hasColor: boolean;
  /** The color that all have; undefined without one. */
  common: LayoutColor | undefined;
}

export function selectedColor(
  entries: readonly WaveEntry[],
  keys: ReadonlySet<number>
): SelectedColor {
  const selected = entriesInSelection(entries, keys, hasWave);
  const first = selected[0]?.color;
  return {
    hasWave: selected.length > 0,
    hasColor: selected.some(({ color }) => color !== undefined),
    common: selected.every(({ color }) => color === first) ? first : undefined,
  };
}

/** Gives the selected waves a color; without one they get back that of their kind. */
export function setSelectedColor(
  entries: readonly WaveEntry[],
  keys: ReadonlySet<number>,
  color: LayoutColor | undefined
): readonly WaveEntry[] {
  const changed = new Set<WaveEntry>(
    entriesInSelection(entries, keys, hasWave).filter((entry) => entry.color !== color)
  );
  return changed.size > 0
    ? mapEntries(entries, (entry) =>
        changed.has(entry) ? ({ ...entry, color } as WaveEntry) : entry
      )
    : entries;
}
