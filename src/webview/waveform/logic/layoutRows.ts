/** Makes the rows of a layout file from the entries on show. */

import type { LayoutRow, LayoutSignal } from '../../../shared/waveLayout';
import { scopePrefixes } from './layoutSignals';
import type { RunHierarchy } from './nextRun';
import type { WaveEntry, WaveSignal } from './rowEntries';
import { rowsToSave } from './savedPacketRows';

/** What is as by default is left out. */
export function layoutRows(hierarchy: RunHierarchy, entries: readonly WaveEntry[]): LayoutRow[] {
  const prefixes = scopePrefixes(hierarchy);
  const signalRow = (entry: WaveSignal): LayoutSignal => {
    const { name, scope, range = '' } = hierarchy.vars[entry.varIndex];
    const saved = rowsToSave(entry);
    return {
      signal: prefixes[scope === -1 ? hierarchy.scopes.length : scope] + name + range,
      ...(entry.radix !== 'hex' && { radix: entry.radix }),
      ...(entry.color && { color: entry.color }),
      ...(entry.clock !== undefined && { clock: entry.clock }),
      ...(entry.isCollapsed && { collapsed: true }),
      ...(saved && { format: saved.format, rows: [...saved.rows] }),
    };
  };
  const rowsOf = (members: readonly WaveEntry[]): LayoutRow[] =>
    members.flatMap((entry): LayoutRow[] => {
      switch (entry.kind) {
        case 'signal':
          return [signalRow(entry)];
        case 'divider':
          return [{ divider: entry.name }];
        case 'group': {
          const { name, origin, isCollapsed } = entry;
          return [
            {
              group: name,
              ...(origin && { origin: origin.layout }),
              ...(isCollapsed && { collapsed: true }),
              rows: rowsOf(entry.members),
            },
          ];
        }
        default:
          // Only below a signal.
          return [];
      }
    });
  return rowsOf(entries);
}
