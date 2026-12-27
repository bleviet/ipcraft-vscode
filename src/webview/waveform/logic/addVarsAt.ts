/** Adds variables at a place that the user has chosen. */

import type { WaveVar } from '../../../shared/messages/waveform';
import { addVars } from './addVars';
import { samePlaces } from './dropPlace';
import type { AddRequest } from './groupPlan';
import { moveEntries, type Place } from './moveEntries';
import { NOT_IN_RUN } from './nextRun';
import { entryKey, forEachEntry, keysAround, type WaveEntry, type WaveGroup } from './rowEntries';

/** The scopes of variables and whether the run has them, by their index. */
export type VarScopes = readonly Pick<WaveVar, 'scope' | 'signalId'>[];

/**
 * The entries that stand for a request, in its order: the outermost groups that were made for a
 * module, an interface or a channel and have signals of its module, all of them requested. What
 * else is in such a group goes with it, and so do signals that the run does not have. A group of
 * the user does not go as a whole, nor one that the place is in: there it is the requested signals.
 */
function requestedEntries(
  entries: readonly WaveEntry[],
  { varIndices }: AddRequest,
  vars: VarScopes,
  { parent }: Place
): readonly WaveEntry[] {
  const order = new Map(varIndices.map((varIndex, index) => [varIndex, index]));
  const around = new Set(parent === null ? [] : keysAround(entries, parent));

  /**
   * The first place in the order of the signals of the module; Infinity when one is missing, or
   * without any, as for a group of the user.
   */
  const placeOf = ({ origin, members }: WaveGroup): number => {
    let first = Infinity;
    let isComplete = true;
    forEachEntry(members, (entry) => {
      if (entry.kind !== 'signal') {
        return;
      }
      const { scope, signalId } = vars[entry.varIndex];
      if (scope === origin?.scope && signalId !== NOT_IN_RUN) {
        const at = order.get(entry.varIndex);
        first = Math.min(first, at ?? Infinity);
        isComplete &&= at !== undefined;
      }
    });
    return isComplete ? first : Infinity;
  };

  const found: { entry: WaveEntry; at: number }[] = [];
  const collect = (entry: WaveEntry): void => {
    if (entry.kind === 'signal') {
      const at = order.get(entry.varIndex);
      if (at !== undefined) {
        found.push({ entry, at });
      }
    } else if (entry.kind === 'group') {
      const at = around.has(entryKey(entry)) ? Infinity : placeOf(entry);
      if (at !== Infinity) {
        found.push({ entry, at });
      } else {
        entry.members.forEach(collect);
      }
    }
  };
  entries.forEach(collect);
  return found.sort((a, b) => a.at - b.at).map(({ entry }) => entry);
}

/**
 * Adds the variables of a request as `addVars` does and moves all of them to the place as one
 * block, also those that had a row. Gives the same entries when nothing changes.
 */
export function addVarsAt(
  entries: readonly WaveEntry[],
  request: AddRequest,
  vars: VarScopes,
  place: Place
): { entries: readonly WaveEntry[]; block: readonly WaveEntry[] } {
  const added = addVars(entries, request).entries;
  const block = requestedEntries(added, request, vars, place);
  if (block.length === 0 || (added === entries && samePlaces(entries, block)(place))) {
    return { entries, block };
  }
  // From the entries before: what the new signals only pass through stays as it was.
  return { entries: moveEntries(entries, block, place), block };
}
