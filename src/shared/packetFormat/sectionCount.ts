import { UNTIL_LAST, type ResolvedCount, type ResolvedField, type ResolvedFormat } from './types';

/** Where the bits of a field are: in the first beat of a section, absolute in the word of a signal. */
export interface FieldBits {
  /** Index into `ResolvedFormat.beats`. */
  section: number;
  signal: string;
  lsb: number;
  width: number;
}

const DATA_NAMES = ['data', 'tdata'];

/** Whether two names mean the same signal: case does not matter, and `TDATA` is `data`. */
export function isSameSignal(a: string, b: string): boolean {
  const [x, y] = [a.toLowerCase(), b.toLowerCase()];
  return x === y || (DATA_NAMES.includes(x) && DATA_NAMES.includes(y));
}

/** The bits that the count field at `path` is read from; undefined when it cannot be read. */
export function countFieldBits(format: ResolvedFormat, path: string): FieldBits | undefined {
  const [head, ...rest] = path.split('.');
  for (const [section, { signals }] of format.beats.entries()) {
    for (const [signal, fields] of Object.entries(signals)) {
      let field: ResolvedField | undefined = fields.find(({ name }) => name === head);
      if (!field) {
        continue;
      }
      for (const part of rest) {
        // Without an index, a field inside an array names no single value.
        field = field?.array ? undefined : field?.fields?.find(({ name }) => name === part);
      }
      if (!field) {
        return undefined;
      }
      const { lsb, width, array } = field;
      return {
        section,
        signal,
        lsb,
        width: array ? width + (array.count - 1) * array.stride : width,
      };
    }
  }
  return undefined;
}

/**
 * The number of beats a section takes. `fieldValue` is the raw value of the count field, undefined
 * when it cannot be read; `remaining` is the number of beats up to the end of the frame.
 */
export function sectionBeats(
  count: ResolvedCount,
  fieldValue: number | undefined,
  remaining: number
): number {
  if (count === UNTIL_LAST) {
    return remaining;
  }
  if (typeof count === 'number') {
    return count;
  }
  return fieldValue === undefined
    ? 0
    : Math.max(0, Math.ceil((fieldValue + count.add) / count.perBeat));
}
