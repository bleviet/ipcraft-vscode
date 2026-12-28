/** The signals, dividers and groups of the wave area: a tree, shown as a list of rows. */

import type { LayoutColor, LayoutOrigin, LayoutRow } from '../../../shared/waveLayout';
import type { PacketField } from './packetFields';
import type { Radix } from './valueFormat';

/** What a stream with a packet format shows below the row of its data. */
export interface StreamRows {
  /** Index of the stream in the message to the host. */
  stream: number;
  /** Tells formats apart, but not the versions of one; null when there is only an error to show. */
  formatKey: string | null;
  /** The host has sent the same again, as when the user picks what the stream has already. */
  isRepeated?: boolean;
  fields: readonly PacketField[];
}

/** The packet rows of a layout file, for a format that the stream does not have yet. */
export interface SavedRows {
  /** Name of the format. */
  format: string;
  rows: readonly LayoutRow[];
}

export interface WaveSignal {
  kind: 'signal';
  /** Index into the variables of the hierarchy; a variable is shown at most once. */
  varIndex: number;
  radix: Radix;
  /** Absent: that of its kind. */
  color?: LayoutColor;
  /** Full path of the clock that the user has chosen. The run need not have it. */
  clock?: string;
  /** On the data of a stream with a packet format: what its members were made for. */
  source?: StreamRows;
  /** The packet row and the fields, with the dividers and groups that the user put between them. */
  members?: readonly WaveEntry[];
  isCollapsed?: boolean;
  /** What becomes the members when the stream gets the format. */
  saved?: SavedRows;
}

/** The beats of a stream, below the row of its data. */
export interface WavePacket {
  kind: 'packet';
  /** Positive, and unique among the entries that are no signals. */
  id: number;
  /** Index of the stream in the message to the host. */
  stream: number;
  color?: LayoutColor;
}

/** The radix of a field; `format` shows what its packet format says. */
export type FieldRadix = Radix | 'format';

/** A field of the packets of a stream, below the row of the data of the stream. */
export interface WaveField {
  kind: 'field';
  /** Positive, and unique among the entries that are no signals. */
  id: number;
  stream: number;
  field: PacketField;
  radix: FieldRadix;
  color?: LayoutColor;
  isCollapsed: boolean;
  /** The sub-fields, or the elements of an array. */
  members: readonly WaveEntry[];
}

/** A line between other rows. */
export interface WaveDivider {
  kind: 'divider';
  /** Positive, and unique among the entries that are no signals. */
  id: number;
  /** Can be empty. */
  name: string;
}

/** What a group is made for: a module, a bus interface or a channel. */
export interface GroupOrigin {
  /** Unique in the file, and the same in every run of it. */
  key: string;
  name: string;
  /** Index of the module, for an interface or a channel of the one that it is in. */
  scope: number;
  /** Dotted full path of the module; null for an interface or a channel. */
  scopePath: string | null;
  /** The first variable of the file in it, whose place gives the order beside others. */
  rank: number;
  /** The same for a layout file, which knows no indices. */
  layout: LayoutOrigin;
}

/** A group has at least one row with a wave at some level below. */
export interface WaveGroup {
  kind: 'group';
  /** Positive, and unique among the entries that are no signals. */
  id: number;
  name: string;
  /** Null for a group made by the user. */
  origin: GroupOrigin | null;
  isCollapsed: boolean;
  members: readonly WaveEntry[];
}

/** An entry with a wave. */
export type WaveSource = WaveSignal | WavePacket | WaveField;
export type WaveEntry = WaveSource | WaveDivider | WaveGroup;

export const hasWave = (entry: WaveEntry): entry is WaveSource =>
  entry.kind !== 'group' && entry.kind !== 'divider';

export const isSignal = (entry: WaveEntry): entry is WaveSignal => entry.kind === 'signal';

const NO_MEMBERS: readonly WaveEntry[] = [];

/** The entries directly below an entry. */
export function membersOf(entry: WaveEntry): readonly WaveEntry[] {
  return 'members' in entry && entry.members ? entry.members : NO_MEMBERS;
}

/** Whether the rows below an entry are hidden; undefined when it can have none now. */
export function collapsedState(entry: WaveEntry): boolean | undefined {
  return entry.kind === 'group' || membersOf(entry).length > 0
    ? 'isCollapsed' in entry && entry.isCollapsed === true
    : undefined;
}

/** One row on screen: a wave, a divider, or the header of a group. */
export interface ListRow {
  entry: WaveEntry;
  /** The number of entries around it. */
  depth: number;
  /** Full path of the module whose group it is in, at any level; null outside such a group. */
  modulePath: string | null;
}

/** Key of a row for the selection: the variable of a signal, else a negative number. */
export function entryKey(entry: WaveEntry): number {
  return entry.kind === 'signal' ? entry.varIndex : -entry.id;
}

/** The key of an entry and of all entries around it, the innermost first; empty without it. */
export function keysAround(entries: readonly WaveEntry[], key: number): number[] {
  for (const entry of entries) {
    if (entryKey(entry) === key) {
      return [key];
    }
    const inside = keysAround(membersOf(entry), key);
    if (inside.length > 0) {
      return [...inside, entryKey(entry)];
    }
  }
  return [];
}

/** The rows in display order, without those that collapsed groups hide. */
export function visibleEntryRows(entries: readonly WaveEntry[]): ListRow[] {
  const rows: ListRow[] = [];
  const addRows = (
    members: readonly WaveEntry[],
    depth: number,
    modulePath: string | null
  ): void => {
    for (const entry of members) {
      rows.push({ entry, depth, modulePath });
      if (collapsedState(entry) === false) {
        const ownPath = entry.kind === 'group' ? entry.origin?.scopePath : null;
        addRows(membersOf(entry), depth + 1, ownPath ?? modulePath);
      }
    }
  };
  addRows(entries, 0, null);
  return rows;
}

/** Visits every entry at every level, each before its members. */
export function forEachEntry(
  entries: readonly WaveEntry[],
  visit: (entry: WaveEntry) => void
): void {
  for (const entry of entries) {
    visit(entry);
    forEachEntry(membersOf(entry), visit);
  }
}

export function signalsOf(entries: readonly WaveEntry[]): WaveSignal[] {
  const signals: WaveSignal[] = [];
  forEachEntry(entries, (entry) => {
    if (entry.kind === 'signal') {
      signals.push(entry);
    }
  });
  return signals;
}

/** The outermost selected entries, in display order. Each stands for all of its members. */
export function selectedEntries(
  entries: readonly WaveEntry[],
  keys: ReadonlySet<number>
): WaveEntry[] {
  const selected: WaveEntry[] = [];
  const collect = (members: readonly WaveEntry[]): void => {
    for (const entry of members) {
      if (keys.has(entryKey(entry))) {
        selected.push(entry);
      } else {
        collect(membersOf(entry));
      }
    }
  };
  collect(entries);
  return selected;
}

/** The selected keys with those of all visible rows below the selected headers of groups. */
export function withCoveredRows(
  rows: readonly ListRow[],
  keys: ReadonlySet<number>
): ReadonlySet<number> {
  const covered = new Set(keys);
  /** The depth of the selected header above; the rows deeper than that are covered. */
  let above = Infinity;
  for (const { entry, depth } of rows) {
    if (depth > above) {
      covered.add(entryKey(entry));
    } else {
      above = entry.kind === 'group' && keys.has(entryKey(entry)) ? depth : Infinity;
    }
  }
  return covered;
}

/** The keys of the visible rows below an entry at every level. */
export function keysBelow(rows: readonly ListRow[], row: number): number[] {
  const below: number[] = [];
  for (let index = row + 1; index < rows.length && rows[index].depth > rows[row].depth; index++) {
    below.push(entryKey(rows[index].entry));
  }
  return below;
}

/** The keys of the headers of all groups that a row is in. */
export function headerKeys(rows: readonly ListRow[], row: number): number[] {
  const headers: number[] = [];
  for (let index = headerRow(rows, row); index !== -1; index = headerRow(rows, index)) {
    if (rows[index].entry.kind === 'group') {
      headers.push(entryKey(rows[index].entry));
    }
  }
  return headers;
}

/** Index of the row that a row is directly below, as a member; -1 at the outermost level. */
export function headerRow(rows: readonly ListRow[], row: number): number {
  let index = row - 1;
  while (index >= 0 && rows[index].depth >= rows[row].depth) {
    index--;
  }
  return index;
}
