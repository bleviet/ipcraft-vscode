/** Puts the rows of a packet format below the data of its stream and keeps them up to date. */

import { nextId } from './entryTree';
import type { PacketField } from './packetFields';
import {
  forEachEntry,
  membersOf,
  type StreamRows,
  type WaveEntry,
  type WaveField,
  type WaveSignal,
} from './rowEntries';
import { formatName, rowsToSave, savedEntries } from './savedPacketRows';

/** What the streams with a format show, by the variable of their data. */
export type PacketSources = ReadonlyMap<number, StreamRows>;

type TakeId = () => number;

function fieldEntry(field: PacketField, stream: number, takeId: TakeId): WaveField {
  return {
    kind: 'field',
    id: takeId(),
    stream,
    field,
    radix: 'format',
    isCollapsed: true,
    members: field.members.map((member) => fieldEntry(member, stream, takeId)),
  };
}

/** A packet row and all fields. */
function newRows({ stream, fields }: StreamRows, takeId: TakeId): readonly WaveEntry[] {
  return [
    { kind: 'packet', id: takeId(), stream },
    ...fields.map((field) => fieldEntry(field, stream, takeId)),
  ];
}

/** Calls `visit` for every field at every level, each before its members. */
function forEachField(
  fields: readonly PacketField[],
  visit: (field: PacketField, before: PacketField | undefined, parent: PacketField | null) => void,
  parent: PacketField | null = null
): void {
  fields.forEach((field, index) => {
    visit(field, fields[index - 1], parent);
    forEachField(field.members, visit, field);
  });
}

function addTo(places: Map<string | null, WaveField[]>, path: string | null, entry: WaveField) {
  const place = places.get(path);
  if (place) {
    place.push(entry);
  } else {
    places.set(path, [entry]);
  }
}

/**
 * The rows after an edit of the format: fields that are gone lose their row, new ones get one, and
 * the rest stays as the user has arranged it, also below a field that is gone. A field without a
 * row before stays without.
 */
function updatedRows(
  members: readonly WaveEntry[],
  old: StreamRows,
  next: StreamRows,
  takeId: TakeId
): readonly WaveEntry[] {
  const shown = new Set<string>();
  let hasPacketRow = false;
  forEachEntry(members, (entry) => {
    hasPacketRow ||= entry.kind === 'packet';
    if (entry.kind === 'field') {
      shown.add(entry.field.path);
    }
  });
  const known = new Set<string>();
  forEachField(old.fields, ({ path }) => known.add(path));

  const fields = new Map<string, PacketField>();
  /** New fields by the path of the row that they follow. */
  const after = new Map<string | null, WaveField[]>();
  /** New fields without such a row, by the path of the field around them. */
  const atStart = new Map<string | null, WaveField[]>();
  /** The row after which the next sibling of a field goes; none at the start. */
  const anchors = new Map<string, string | undefined>();
  forEachField(next.fields, (field, before, parent) => {
    const { path } = field;
    fields.set(path, field);
    const anchor = before && anchors.get(before.path);
    anchors.set(path, shown.has(path) ? path : anchor);
    // The entry of a new field brings its members along.
    if (known.has(path) || (parent && !known.has(parent.path))) {
      return;
    }
    const entry = fieldEntry(field, next.stream, takeId);
    if (anchor === undefined) {
      addTo(atStart, parent?.path ?? null, entry);
    } else {
      addTo(after, anchor, entry);
    }
  });

  const update = (entries: readonly WaveEntry[]): WaveEntry[] =>
    entries.flatMap((entry): WaveEntry[] => {
      if (entry.kind === 'group') {
        const inside = update(entry.members);
        return inside.some(({ kind }) => kind !== 'divider') ? [{ ...entry, members: inside }] : [];
      }
      if (entry.kind === 'packet') {
        return [entry, ...(atStart.get(null) ?? [])];
      }
      if (entry.kind !== 'field') {
        return [entry];
      }
      const { path } = entry.field;
      const field = fields.get(path);
      const kept = update(entry.members);
      if (!field) {
        return kept.filter(({ kind }) => kind !== 'divider');
      }
      const inside = [...(atStart.get(path) ?? []), ...kept];
      return [{ ...entry, field, members: inside }, ...(after.get(path) ?? [])];
    });
  const rows = update(members);
  return hasPacketRow ? rows : [...(atStart.get(null) ?? []), ...rows];
}

/** Whether an entry other than what the user added is left, at any level. */
function hasFormatRow(members: readonly WaveEntry[]): boolean {
  return members.some(
    (entry) => entry.kind === 'packet' || entry.kind === 'field' || hasFormatRow(membersOf(entry))
  );
}

function withSource(
  signal: WaveSignal,
  source: StreamRows | undefined,
  isExpecting: boolean,
  takeId: TakeId
): WaveSignal {
  if (signal.source === source) {
    return signal;
  }
  const { source: old, members, isCollapsed, saved: waiting, ...rest } = signal;
  const isOtherFormat = old?.formatKey !== source?.formatKey;
  const saved = isExpecting && isOtherFormat ? rowsToSave(signal) : waiting;
  if (!source) {
    return saved || isExpecting ? { ...rest, saved, isCollapsed } : rest;
  }
  const name = formatName(source);
  let rows = members;
  if (saved && name === saved.format) {
    rows = savedEntries(saved, source, takeId) ?? newRows(source, takeId);
  } else if (!members || !old || isOtherFormat) {
    rows = newRows(source, takeId);
  } else if (hasFormatRow(members)) {
    rows = updatedRows(members, old, source, takeId);
  } else if (source.isRepeated && !isExpecting) {
    // The user removed all rows and then picked their format again.
    rows = [...newRows(source, takeId), ...members];
  }
  // Saved rows go on waiting for their format until the stream gets another one.
  const isWaiting =
    saved && name !== saved.format && (name === undefined || isExpecting || !isOtherFormat);
  return { ...rest, source, isCollapsed, ...(isWaiting && { saved }), members: rows };
}

/**
 * Gives the data of each stream the rows of its format as it is now, and takes others away.
 * @param isExpecting the entries are those of a layout whose formats can still come. Rows for
 * another format than that of now wait for their own.
 */
export function withPacketRows(
  entries: readonly WaveEntry[],
  sources: PacketSources,
  isExpecting = false
): readonly WaveEntry[] {
  let id = 0;
  const takeId = (): number => {
    id = id === 0 ? nextId(entries) : id + 1;
    return id;
  };
  const update = (members: readonly WaveEntry[]): readonly WaveEntry[] => {
    let isChanged = false;
    const next = members.map((entry) => {
      let updated = entry;
      if (entry.kind === 'signal') {
        updated = withSource(entry, sources.get(entry.varIndex), isExpecting, takeId);
      } else if (entry.kind === 'group') {
        const inside = update(membersOf(entry));
        updated = inside === entry.members ? entry : { ...entry, members: inside };
      }
      isChanged ||= updated !== entry;
      return updated;
    });
    return isChanged ? next : members;
  };
  return update(entries);
}
