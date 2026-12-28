/** The packet rows of a layout file, and what the user has made of the rows of a format. */

import type { LayoutField, LayoutRow } from '../../../shared/waveLayout';
import type { PacketField } from './packetFields';
import type { SavedRows, StreamRows, WaveEntry, WaveField, WaveSignal } from './rowEntries';

/** Name of the packet format of some rows; undefined when there is only an error to show. */
export function formatName({ formatKey }: StreamRows): string | undefined {
  return formatKey?.slice(formatKey.indexOf('\n') + 1);
}

/** Whether rows are those that a format gives for some fields. */
function areAsGiven(entries: readonly WaveEntry[], fields: readonly PacketField[]): boolean {
  return (
    entries.length === fields.length &&
    entries.every(
      (entry, at) =>
        entry.kind === 'field' &&
        entry.field.path === fields[at].path &&
        entry.radix === 'format' &&
        entry.color === undefined &&
        entry.isCollapsed &&
        areAsGiven(entry.members, entry.field.members)
    )
  );
}

function fieldRow(
  { field, radix, color, isCollapsed, members }: WaveField,
  format: string
): LayoutField {
  return {
    field: field.path,
    ...(radix !== 'format' && { radix }),
    ...(color && { color }),
    ...(!isCollapsed && { expanded: true }),
    ...(!areAsGiven(members, field.members) && { rows: packetLayout(members, format) }),
  };
}

function packetLayout(entries: readonly WaveEntry[], format: string): LayoutRow[] {
  return entries.flatMap((entry): LayoutRow[] => {
    switch (entry.kind) {
      case 'packet':
        return [{ packet: format, ...(entry.color && { color: entry.color }) }];
      case 'field':
        return [fieldRow(entry, format)];
      case 'divider':
        return [{ divider: entry.name }];
      case 'group': {
        const { name, isCollapsed, members } = entry;
        const collapsed = isCollapsed && { collapsed: true };
        return [{ group: name, ...collapsed, rows: packetLayout(members, format) }];
      }
      case 'signal':
        return [];
    }
  });
}

/**
 * The packet rows of a signal for a layout: as the user has arranged them, else those that wait
 * for their format. Undefined when they are as the format gives them.
 */
export function rowsToSave({ source, members = [], saved }: WaveSignal): SavedRows | undefined {
  const format = source && formatName(source);
  if (format === undefined) {
    return saved;
  }
  const [first, ...others] = members;
  const isGiven =
    first?.kind === 'packet' && first.color === undefined && areAsGiven(others, source!.fields);
  return isGiven ? saved : { format, rows: packetLayout(members, format) };
}

/**
 * The entries for saved rows, each field once and without those that the format does not have.
 * Undefined when it has none of the fields.
 */
export function savedEntries(
  { rows }: SavedRows,
  { stream, fields }: StreamRows,
  takeId: () => number
): readonly WaveEntry[] | undefined {
  const byPath = new Map<string, PacketField>();
  const index = (field: PacketField): void => {
    byPath.set(field.path, field);
    field.members.forEach(index);
  };
  fields.forEach(index);

  let hasPacket = false;
  let named = 0;
  let found = 0;
  const read = (inside: readonly LayoutRow[]): WaveEntry[] =>
    inside.flatMap((row): WaveEntry[] => {
      if ('packet' in row) {
        const isFirst = !hasPacket;
        hasPacket = true;
        const { color } = row;
        return isFirst ? [{ kind: 'packet', id: takeId(), stream, ...(color && { color }) }] : [];
      }
      if ('divider' in row) {
        return [{ kind: 'divider', id: takeId(), name: row.divider }];
      }
      if ('group' in row) {
        const id = takeId();
        const members = read(row.rows);
        const { group: name, collapsed: isCollapsed = false } = row;
        return members.some(({ kind }) => kind !== 'divider')
          ? [{ kind: 'group', id, name, origin: null, isCollapsed, members }]
          : [];
      }
      if (!('field' in row)) {
        return [];
      }
      named++;
      const field = byPath.get(row.field);
      if (!field) {
        return [];
      }
      found++;
      byPath.delete(row.field);
      const { radix = 'format', color, expanded = false } = row;
      const id = takeId();
      const members = read(row.rows ?? field.members.map(({ path }) => ({ field: path })));
      const isCollapsed = !expanded;
      return [
        { kind: 'field', id, stream, field, radix, ...(color && { color }), isCollapsed, members },
      ];
    });
  const entries = read(rows);
  return named > 0 && found === 0 ? undefined : entries;
}
