/** The changes to the tree of signals, dividers and groups. Unchanged entries stay the same objects. */

import {
  entryKey,
  forEachEntry,
  membersOf,
  signalsOf,
  type FieldRadix,
  type WaveDivider,
  type WaveEntry,
  type WaveField,
  type WaveGroup,
  type WaveSignal,
} from './rowEntries';

/**
 * Replaces entries at every level by what `change` gives for them, which is the entry itself to
 * keep it. Groups that lose their last row with a wave disappear.
 */
export function changeEntries(
  entries: readonly WaveEntry[],
  change: (entry: WaveEntry) => WaveEntry | readonly WaveEntry[]
): readonly WaveEntry[] {
  const next: WaveEntry[] = [];
  let isChanged = false;
  for (const entry of entries) {
    const result = change(entry);
    if (result !== entry) {
      isChanged = true;
      ([] as WaveEntry[]).concat(result).forEach((each) => next.push(each));
      continue;
    }
    const members = changeEntries(membersOf(entry), change);
    if (members === membersOf(entry)) {
      next.push(entry);
      continue;
    }
    isChanged = true;
    if (entry.kind !== 'group' || members.some(({ kind }) => kind !== 'divider')) {
      next.push({ ...entry, members } as WaveEntry);
    }
  }
  return isChanged ? next : entries;
}

/**
 * Changes entries at every level without moving any. `change` gets the entry before its members
 * change. It may only give it other members when it leaves the old ones as they are.
 */
export function mapEntries(
  entries: readonly WaveEntry[],
  change: (entry: WaveEntry) => WaveEntry
): readonly WaveEntry[] {
  let isChanged = false;
  const next = entries.map((entry) => {
    const old = membersOf(entry);
    const members = old.length === 0 ? old : mapEntries(old, change);
    const changed = change(entry);
    const result = members === old ? changed : ({ ...changed, members } as WaveEntry);
    isChanged ||= result !== entry;
    return result;
  });
  return isChanged ? next : entries;
}

export function removeEntries(
  entries: readonly WaveEntry[],
  removed: readonly WaveEntry[]
): readonly WaveEntry[] {
  const all = new Set(removed);
  return changeEntries(entries, (entry) => (all.has(entry) ? [] : entry));
}

/** An unused id; those above it are unused too. */
export function nextId(entries: readonly WaveEntry[]): number {
  let highest = 0;
  forEachEntry(entries, (entry) => {
    if (entry.kind !== 'signal') {
      highest = Math.max(highest, entry.id);
    }
  });
  return highest + 1;
}

/** "Group 1", "Group 2" and so on: the first one that no group has. */
function unusedName(entries: readonly WaveEntry[]): string {
  const names = new Set<string>();
  forEachEntry(entries, (entry) => {
    if (entry.kind === 'group') {
      names.add(entry.name);
    }
  });
  let number = 1;
  while (names.has(`Group ${number}`)) {
    number++;
  }
  return `Group ${number}`;
}

/**
 * What a new group gets for some entries, given in display order. The rows of a packet format stay
 * below the data of their stream, so together with others they stand for this data.
 */
export function groupableEntries(
  entries: readonly WaveEntry[],
  chosen: readonly WaveEntry[]
): readonly WaveEntry[] {
  const owners = new Map<WaveEntry, WaveEntry>();
  forEachEntry(entries, (entry) => {
    if (entry.kind === 'signal') {
      forEachEntry(membersOf(entry), (inside) => owners.set(inside, entry));
    }
  });
  const first = owners.get(chosen[0]);
  return chosen.every((entry) => owners.get(entry) === first)
    ? chosen
    : [...new Set(chosen.map((entry) => owners.get(entry) ?? entry))];
}

/** Moves entries, given in display order, into a new group where the first of them stood. */
export function groupEntries(
  entries: readonly WaveEntry[],
  members: readonly WaveEntry[]
): { entries: readonly WaveEntry[]; group: WaveGroup } {
  const group: WaveGroup = {
    kind: 'group',
    id: nextId(entries),
    name: '',
    origin: null,
    isCollapsed: false,
    members,
  };
  const moved = new Set(members);
  const next = changeEntries(entries, (entry) => {
    if (entry === members[0]) {
      return group;
    }
    return moved.has(entry) ? [] : entry;
  });
  // Groups that disappeared leave their names.
  group.name = unusedName(next);
  return { entries: next, group };
}

/** The group that these entries are, or that has nothing else but dividers. */
export function wholeGroup(
  entries: readonly WaveEntry[],
  members: readonly WaveEntry[]
): WaveGroup | null {
  const [first] = members;
  if (members.length === 1 && first.kind === 'group') {
    return first;
  }
  const wanted = new Set(members);
  const whole: WaveGroup[] = [];
  forEachEntry(entries, (entry) => {
    if (
      entry.kind === 'group' &&
      entry.members.every((member) => member.kind === 'divider' || wanted.has(member)) &&
      entry.members.filter((member) => wanted.has(member)).length === wanted.size
    ) {
      whole.push(entry);
    }
  });
  return whole[0] ?? null;
}

/** Puts the members of some groups in the place of these groups. */
export function dissolveGroups(
  entries: readonly WaveEntry[],
  groups: readonly WaveGroup[]
): readonly WaveEntry[] {
  const dissolved = new Set<WaveEntry>(groups);
  return changeEntries(entries, (entry) =>
    entry.kind === 'group' && dissolved.has(entry) ? entry.members : entry
  );
}

/** Puts a divider above the row with the key, in the same group; at the end without a key. */
export function insertDivider(
  entries: readonly WaveEntry[],
  above: number | null
): { entries: readonly WaveEntry[]; divider: WaveDivider } {
  const divider: WaveDivider = { kind: 'divider', id: nextId(entries), name: '' };
  const next =
    above === null
      ? [...entries, divider]
      : changeEntries(entries, (entry) => (entryKey(entry) === above ? [divider, entry] : entry));
  return { entries: next, divider };
}

export function replaceEntry(
  entries: readonly WaveEntry[],
  replaced: WaveEntry,
  replacement: WaveEntry
): readonly WaveEntry[] {
  return changeEntries(entries, (entry) => (entry === replaced ? replacement : entry));
}

/** The selected entries and all in selected groups, at every level, that are wanted. */
export function entriesInSelection<T extends WaveEntry>(
  entries: readonly WaveEntry[],
  keys: ReadonlySet<number>,
  isWanted: (entry: WaveEntry, isInGroup: boolean) => entry is T
): T[] {
  const found: T[] = [];
  const collect = (members: readonly WaveEntry[], isInGroup: boolean): void => {
    for (const entry of members) {
      const isChosen = isInGroup || keys.has(entryKey(entry));
      if (isChosen && isWanted(entry, isInGroup)) {
        found.push(entry);
      }
      collect(membersOf(entry), isInGroup || (isChosen && entry.kind === 'group'));
    }
  };
  collect(entries, false);
  return found;
}

/**
 * The selected signals and fields, and all signals in the selected groups. The fields there stay
 * as their format says until they are selected without the group.
 */
export const radixEntries = (
  entries: readonly WaveEntry[],
  keys: ReadonlySet<number>
): (WaveSignal | WaveField)[] =>
  entriesInSelection(
    entries,
    keys,
    (entry, isInGroup): entry is WaveSignal | WaveField =>
      entry.kind === 'signal' || (entry.kind === 'field' && !isInGroup)
  );

/** Gives some entries other values, such as a color. */
export function withValues(
  entries: readonly WaveEntry[],
  changed: readonly WaveEntry[],
  values: Partial<WaveSignal | WaveField>
): readonly WaveEntry[] {
  const all = new Set(changed);
  return all.size > 0
    ? mapEntries(entries, (entry) =>
        all.has(entry) ? ({ ...entry, ...values } as WaveEntry) : entry
      )
    : entries;
}

/** Sets the radix of the selected signals and fields. Only fields have the one of a format. */
export function setSelectedRadix(
  entries: readonly WaveEntry[],
  keys: ReadonlySet<number>,
  radix: FieldRadix
): readonly WaveEntry[] {
  const changed = radixEntries(entries, keys).filter(
    (entry) => entry.radix !== radix && (entry.kind === 'field' || radix !== 'format')
  );
  return withValues(entries, changed, { radix });
}

/** Opens the groups around a signal, at every level. */
export function openGroupsOf(
  entries: readonly WaveEntry[],
  varIndex: number
): readonly WaveEntry[] {
  return entries.map((entry) =>
    entry.kind === 'group' && signalsOf(entry.members).some((each) => each.varIndex === varIndex)
      ? { ...entry, isCollapsed: false, members: openGroupsOf(entry.members, varIndex) }
      : entry
  );
}
