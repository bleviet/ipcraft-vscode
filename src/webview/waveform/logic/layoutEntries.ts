/** Makes the entries to show from the rows of a layout file, and shows them. */

import type {
  LayoutGroup,
  LayoutOrigin,
  LayoutRow,
  LayoutSignal,
} from '../../../shared/waveLayout';
import { mapEntries, nextId } from './entryTree';
import { groupOrigin, type ScopeInterfaces } from './groupPlan';
import { findSignals, type FoundSignals } from './layoutSignals';
import { withPacketRows } from './packetRows';
import { entryKey, signalsOf, type WaveEntry, type WaveGroup, type WaveSignal } from './rowEntries';
import { createRowList, rangeOfActive, type RowList } from './rowList';
import { EMPTY_SELECTION, selectOnly } from './selection';
import { buildSignalTree, type SignalTree } from './signalTree';
import type { WaveRun } from './waveRun';

/** The rows of a layout, still without packet rows. */
export interface LoadedLayout {
  /** The number that the host gave the load; 0 for the layout of the opening. */
  load: number;
  entries: readonly WaveEntry[];
}

/** The signals and the modules that rows name, in their order. */
function namesIn(rows: readonly LayoutRow[]): { signals: string[]; modules: string[] } {
  const signals: string[] = [];
  const modules: string[] = [];
  const collect = (inside: readonly LayoutRow[]): void =>
    inside.forEach((row) => {
      if ('signal' in row) {
        signals.push(row.signal);
      } else if ('group' in row) {
        if (row.origin) {
          modules.push(row.origin.module);
        }
        collect(row.rows);
      }
    });
  collect(rows);
  return { signals, modules };
}

/** The first variable of the file in what a group was made for, if the file has that. */
function firstVar(
  tree: SignalTree,
  interfaces: ScopeInterfaces,
  scope: number,
  { interface: busInterface, channel }: LayoutOrigin
): number | undefined {
  const vars = tree.vars[scope];
  if (busInterface === undefined) {
    return vars[0];
  }
  const channels = interfaces.get(scope)?.find(({ key }) => key === busInterface)?.channels;
  const found =
    channel === undefined ? channels?.[0] : channels?.find(({ name }) => name === channel);
  return found && vars[found.members[0]];
}

function readRows(
  { tree, interfaces }: Pick<WaveRun, 'tree' | 'interfaces'>,
  rows: readonly LayoutRow[],
  { vars, scopes }: FoundSignals
): readonly WaveEntry[] {
  let id = 0;
  let signals = 0;
  const taken = new Set<string>();

  /**
   * Finds the scope of an origin that has no group yet: of several modules with its path first that
   * of the group around. A second group for the same is one of the user, as signals added later
   * can join only one.
   */
  const scopeOf = (origin: LayoutOrigin, around: number): number | undefined => {
    const same = scopes.get(origin.module)!;
    return (same.includes(around) ? [around, ...same] : same).find((scope) => {
      const { key } = groupOrigin(scope, origin, '', 0);
      const isFree = !taken.has(key);
      taken.add(key);
      return isFree;
    });
  };

  const signalEntry = (row: LayoutSignal): WaveSignal[] => {
    const varIndex = vars[signals++];
    if (varIndex === undefined) {
      return [];
    }
    const { radix = 'hex', color, clock, collapsed, format, rows: saved } = row;
    return [
      {
        kind: 'signal',
        varIndex,
        radix,
        ...(color && { color }),
        ...(clock !== undefined && { clock }),
        ...(collapsed && { isCollapsed: true }),
        ...(format !== undefined && saved && { saved: { format, rows: saved } }),
      },
    ];
  };

  const groupEntry = (row: LayoutGroup, around: number): WaveGroup[] => {
    const { group: name, origin: layout, collapsed: isCollapsed = false } = row;
    const scope = layout && scopeOf(layout, around);
    const group = { kind: 'group' as const, id: ++id, name, isCollapsed };
    const members = read(row.rows, scope ?? around);
    if (!members.some(({ kind }) => kind !== 'divider')) {
      return [];
    }
    if (scope === undefined) {
      return [{ ...group, origin: null, members }];
    }
    const rank = firstVar(tree, interfaces, scope, layout!) ?? signalsOf(members)[0].varIndex;
    return [{ ...group, origin: groupOrigin(scope, layout!, name, rank), members }];
  };

  const read = (inside: readonly LayoutRow[], around: number): WaveEntry[] =>
    inside.flatMap((row): WaveEntry[] => {
      if ('signal' in row) {
        return signalEntry(row);
      }
      if ('group' in row) {
        return groupEntry(row, around);
      }
      // Packet rows belong below a signal.
      return 'divider' in row ? [{ kind: 'divider', id: ++id, name: row.divider }] : [];
    });
  return read(rows, -1);
}

/** The entries for some rows, and the run with the signals that it lacks. */
export function readLayout(
  run: WaveRun,
  rows: readonly LayoutRow[]
): { run: WaveRun; entries: readonly WaveEntry[] } {
  const { signals, modules } = namesIn(rows);
  const found = findSignals(run.tree.hierarchy, signals, modules);
  const isSame = found.hierarchy === run.tree.hierarchy;
  const next = isSame ? run : { ...run, tree: buildSignalTree(found.hierarchy) };
  return { run: next, entries: readRows(next, rows, found) };
}

/** Replaces all rows by those of a layout. */
export function withLayout(list: RowList, layout: readonly WaveEntry[]): RowList {
  // Undo tells the groups of its two sides apart by their ids.
  const usedIds = nextId(list.entries) - 1;
  const fresh =
    usedIds === 0
      ? layout
      : mapEntries(layout, (entry) =>
          entry.kind === 'signal' ? entry : { ...entry, id: entry.id + usedIds }
        );
  const entries = withPacketRows(fresh, list.packets, true);
  const [first] = entries;
  const next = createRowList(entries, first ? selectOnly(entryKey(first)) : EMPTY_SELECTION);
  return { ...list, ...next, reveal: rangeOfActive(next) };
}
