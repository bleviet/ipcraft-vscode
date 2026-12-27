/** Adds the variables of a planned request to the tree. */

import { nextId } from './entryTree';
import type { AddRequest, PlannedGroup } from './groupPlan';
import { forEachEntry, type WaveEntry, type WaveGroup, type WaveSignal } from './rowEntries';

type Places = AddRequest['places'];

/** Where a variable stands in the file; at the end when it is not there any more. */
function placeOf(varIndex: number, places: Places): number {
  return places ? (places[varIndex] ?? Infinity) : varIndex;
}

/** Adds signals below the other signals, and groups below them in the order of the file. */
function arrange(
  members: readonly WaveEntry[],
  added: readonly WaveEntry[],
  places: Places
): WaveEntry[] {
  /** The place of a group beside others that were made for something; undefined for others. */
  const rankOf = (entry: WaveEntry): number | undefined =>
    entry.kind === 'group' && entry.origin ? placeOf(entry.origin.rank, places) : undefined;
  const next = [...members];
  const signals = added
    .filter((entry): entry is WaveSignal => entry.kind === 'signal')
    .sort((a, b) => placeOf(a.varIndex, places) - placeOf(b.varIndex, places));
  const groups = added
    .filter((entry) => entry.kind === 'group')
    .sort((a, b) => rankOf(a)! - rankOf(b)!);

  const firstGroup = next.findIndex((entry) => rankOf(entry) !== undefined);
  let end = firstGroup === -1 ? next.length : firstGroup;
  // A divider above the groups stays there.
  while (firstGroup !== -1 && end > 0 && next[end - 1].kind !== 'signal') {
    end--;
  }
  const arranged = [...next.slice(0, end), ...signals, ...next.slice(end)];

  for (const group of groups) {
    let at = -1;
    arranged.forEach((entry, index) => {
      if ((rankOf(entry) ?? Infinity) < rankOf(group)!) {
        at = index + 1;
      }
    });
    if (at === -1) {
      const following = arranged.findIndex((entry) => rankOf(entry) !== undefined);
      at = following === -1 ? arranged.length : following;
    }
    arranged.splice(at, 0, group);
  }
  return arranged;
}

/** Adds entries to the groups by their origins, and opens these and the groups around them. */
function addToGroups(
  entries: readonly WaveEntry[],
  /** By the key of the origin. */
  added: ReadonlyMap<string, readonly WaveEntry[]>,
  places: Places
): readonly WaveEntry[] {
  let isChanged = false;
  const next = entries.map((entry) => {
    if (entry.kind !== 'group') {
      return entry;
    }
    const members = addToGroups(entry.members, added, places);
    const own = entry.origin && added.get(entry.origin.key);
    if (members === entry.members && !own) {
      return entry;
    }
    isChanged = true;
    return { ...entry, isCollapsed: false, members: own ? arrange(members, own, places) : members };
  });
  return isChanged ? next : entries;
}

/**
 * Adds the variables without a row. They go into the innermost group made for them that exists.
 * Below that, or at the end, new groups are made for modules, interfaces and channels of which
 * the request names two or more variables. `shown` are the variables that had a row before.
 */
export function addVars(
  entries: readonly WaveEntry[],
  request: AddRequest
): { entries: readonly WaveEntry[]; shown: ReadonlySet<number> } {
  const shown = new Set<number>();
  const existing = new Set<string>();
  forEachEntry(entries, (entry) => {
    if (entry.kind === 'signal') {
      shown.add(entry.varIndex);
    } else if (entry.kind === 'group' && entry.origin) {
      existing.add(entry.origin.key);
    }
  });
  const toExisting = new Map<string, readonly WaveEntry[]>();
  let id = nextId(entries);

  /** What the group around a planned one gets: the new group, or what has no group in here. */
  const build = ({ origin, count, varIndices, inner }: PlannedGroup): WaveEntry[] => {
    const added = inner.flatMap(build);
    for (const varIndex of varIndices) {
      if (!shown.has(varIndex)) {
        added.push({ kind: 'signal', varIndex, radix: 'hex' });
      }
    }
    if (added.length === 0 || !origin) {
      return added;
    }
    if (existing.has(origin.key)) {
      toExisting.set(origin.key, added);
      return [];
    }
    if (count < 2) {
      return added;
    }
    const group: WaveGroup = {
      kind: 'group',
      id: id++,
      name: origin.name,
      origin,
      isCollapsed: false,
      members: inner.length > 0 ? arrange([], added, request.places) : added,
    };
    return [group];
  };

  const atEnd = request.groups.flatMap(build);
  const next = toExisting.size > 0 ? addToGroups(entries, toExisting, request.places) : entries;
  return { entries: atEnd.length > 0 ? next.concat(atEnd) : next, shown };
}
