/** The clocks that the user chooses for signals. */

import type { RunClock } from './clockNames';
import { entriesInSelection, withValues } from './entryTree';
import type { RunHierarchy } from './nextRun';
import { isSignal, type ListRow, type WaveEntry } from './rowEntries';

/**
 * The clock chosen for all selected signals; null when none has one of the run, undefined when
 * they differ.
 */
export function selectedClock(
  entries: readonly WaveEntry[],
  keys: ReadonlySet<number>,
  clocks: readonly RunClock[]
): RunClock | null | undefined {
  const byPath = new Map(clocks.map((clock) => [clock.path, clock]));
  const chosen = entriesInSelection(entries, keys, isSignal).map(({ clock }) =>
    clock === undefined ? null : (byPath.get(clock) ?? null)
  );
  return chosen.every((clock) => clock === chosen[0]) ? chosen[0] : undefined;
}

/** Gives the selected signals the clock with a path; without one their changes decide again. */
export function setSelectedClock(
  entries: readonly WaveEntry[],
  keys: ReadonlySet<number>,
  clock: string | undefined
): readonly WaveEntry[] {
  const changed = entriesInSelection(entries, keys, isSignal).filter(
    (entry) => entry.clock !== clock
  );
  return withValues(entries, changed, { clock });
}

/**
 * The clocks to choose from: those of the rows on show, then those in or around a module with
 * such a row, then all others.
 */
export function clocksNearFirst(
  clocks: readonly RunClock[],
  shown: readonly RunClock[],
  rows: readonly ListRow[],
  { vars, scopes }: RunHierarchy
): RunClock[] {
  const around = new Set([-1]);
  for (const { entry } of rows) {
    let scope = entry.kind === 'signal' ? vars[entry.varIndex].scope : -1;
    for (; !around.has(scope); scope = scopes[scope].parent) {
      around.add(scope);
    }
  }
  const isNear = ({ varIndex }: RunClock): boolean => around.has(vars[varIndex].scope);
  return [...new Set([...shown, ...clocks.filter(isNear), ...clocks])];
}
