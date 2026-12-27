/** The rows that the fields of a packet format get. */

import type { ResolvedField, ResolvedFormat } from '../../../shared/packetFormat/types';

export interface PacketField {
  /** The name, or the index of an element such as `[2]`. */
  name: string;
  /** The names from the outermost field on; unique in the format. */
  path: string;
  /** Index into the sections of the format. */
  section: number;
  /** As written in the format; the ports of the bus compare with `isSameSignal`. */
  signal: string;
  /** The bits in the word of the signal; those of all elements for an array. */
  lsb: number;
  width: number;
  /** What to decode these bits with: placed at bit 0, without its sub-fields. */
  definition: ResolvedField;
  /** The sub-fields, or the elements of an array. */
  members: readonly PacketField[];
}

const RESERVED = 'reserved';

/** Where a field is; `shift` moves it to its element of the array around it. */
interface Place {
  section: number;
  signal: string;
  shift: number;
  isInElement: boolean;
  /** Path of the field or element around it. */
  parent: string | null;
}

function packetField(field: ResolvedField, place: Place): PacketField {
  const { name, array, fields = [], ...rest } = field;
  const path = place.parent === null ? name : `${place.parent}.${name}`;
  const lsb = field.lsb + place.shift;
  const definition: ResolvedField = { ...rest, name, lsb: 0 };
  const common = { section: place.section, signal: place.signal };
  const inside = (parent: string, extra: Partial<Place>): PacketField[] =>
    rowsOf(fields, { ...place, ...extra, parent });
  // The decoder takes an array inside an element for its first element.
  if (!array || place.isInElement) {
    return {
      ...common,
      name,
      path,
      lsb,
      width: field.width,
      definition,
      members: inside(path, {}),
    };
  }
  const elements = Array.from({ length: array.count }, (_, index): PacketField => {
    const elementPath = `${path}[${index}]`;
    const offset = index * array.stride;
    return {
      ...common,
      name: `[${index}]`,
      path: elementPath,
      lsb: lsb + offset,
      width: field.width,
      definition,
      members: inside(elementPath, { shift: place.shift + offset, isInElement: true }),
    };
  });
  return {
    ...common,
    name,
    path,
    lsb,
    width: field.width + (array.count - 1) * array.stride,
    definition: { ...definition, array },
    members: elements,
  };
}

function rowsOf(fields: readonly ResolvedField[], place: Place): PacketField[] {
  return fields.filter(({ type }) => type !== RESERVED).map((field) => packetField(field, place));
}

/** The fields of a format in its order, without the reserved ones. */
export function packetFields(format: ResolvedFormat): PacketField[] {
  return format.beats.flatMap(({ signals }, section) =>
    Object.entries(signals).flatMap(([signal, fields]) =>
      rowsOf(fields, { section, signal, shift: 0, isInElement: false, parent: null })
    )
  );
}
