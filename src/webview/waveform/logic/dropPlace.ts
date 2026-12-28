/** Where moved rows can go: under the pointer, or one place up or down. */

import type { PacketField } from './packetFields';
import { movableEntries, type Place } from './moveEntries';
import {
  collapsedState,
  entryKey,
  forEachEntry,
  membersOf,
  selectedEntries,
  type ListRow,
  type WaveEntry,
  type WaveField,
  type WavePacket,
} from './rowEntries';
import { nameIndent, ROW_HEIGHT } from './rowGeometry';
import type { Selection } from './selection';

/** A place with how it looks between the rows. */
export interface DropPlace extends Place {
  /** Index of the row that it is above; one past the last row at the end. */
  line: number;
  /** The number of entries around it. */
  depth: number;
  /** Index of the row that it is in as a member; -1 outside of all. */
  header: number;
}

interface ShownRows {
  entries: readonly WaveEntry[];
  rows: readonly ListRow[];
  keys: readonly number[];
}

/** The places for some signals, in a list that does not change. */
export interface DropPlaces {
  /**
   * The place under the pointer; null where they cannot go.
   * @param x from the left end of the rows.
   * @param y from the top of the first row.
   */
  placeAt: (x: number, y: number) => DropPlace | null;
  canGo: (place: Place) => boolean;
}

/** Some rows and the places for them, which are none where they are already. */
export interface RowMoves extends DropPlaces {
  /** The outermost of them, in display order; empty when no row has one of the keys. */
  moved: readonly WaveEntry[];
  /** Whether a row is one of them or below one. */
  isMoved: (row: number) => boolean;
  /** The next place above (-1) or below (1) that they can go to. */
  placeBeside: (direction: 1 | -1) => DropPlace | null;
}

/** Whether a selected row is only selected because it is in a group, and that is the selection. */
export function isInOnlyGroup(
  { entries, selection }: { entries: readonly WaveEntry[]; selection: Selection },
  key: number
): boolean {
  const selected = selectedEntries(entries, selection.keys);
  return selected.length === 1 && selected[0].kind === 'group' && entryKey(selected[0]) !== key;
}

/** The entries whose members an entry is next to: the siblings, and what they are in. */
function findSiblings(
  members: readonly WaveEntry[],
  entry: WaveEntry,
  parent: number | null = null
): { parent: number | null; siblings: readonly WaveEntry[] } | null {
  if (members.includes(entry)) {
    return { parent, siblings: members };
  }
  for (const each of members) {
    const found = findSiblings(membersOf(each), entry, entryKey(each));
    if (found) {
      return found;
    }
  }
  return null;
}

/** Tells the places apart that change nothing: those at the rows, when these are one block. */
export function samePlaces(
  entries: readonly WaveEntry[],
  moved: readonly WaveEntry[]
): (place: Place) => boolean {
  const { parent, siblings } = findSiblings(entries, moved[0])!;
  const first = siblings.indexOf(moved[0]);
  if (moved.some((entry, index) => siblings[first + index] !== entry)) {
    return () => false;
  }
  const next = siblings[first + moved.length] as WaveEntry | undefined;
  const befores = new Set<number | null>(moved.map(entryKey)).add(next ? entryKey(next) : null);
  return (place) => place.parent === parent && befores.has(place.before);
}

/** The paths of all fields that a format has inside a field. */
function pathsInside({ members }: PacketField, paths = new Set<string>()): ReadonlySet<string> {
  for (const member of members) {
    paths.add(member.path);
    pathsInside(member, paths);
  }
  return paths;
}

/**
 * Whether rows can be below some others, which are given with the innermost first. Packet rows stay
 * below the data of their stream, among each other and dividers only, and in a field only when they
 * are there already, as in a group made there, or the format has them in it.
 */
function createContainerCheck(
  moved: readonly WaveEntry[]
): (around: readonly WaveEntry[]) => boolean {
  let hasSignal = false;
  const packetRows: (WavePacket | WaveField)[] = [];
  const collect = (entry: WaveEntry): void => {
    if (entry.kind === 'group') {
      entry.members.forEach(collect);
    } else if (entry.kind === 'signal') {
      hasSignal = true;
    } else if (entry.kind !== 'divider') {
      packetRows.push(entry);
    }
  };
  moved.forEach(collect);

  return (around) => {
    const data = around.find(({ kind }) => kind === 'signal');
    if (data?.kind !== 'signal') {
      return packetRows.length === 0;
    }
    if (hasSignal || packetRows.some(({ stream }) => stream !== data.source?.stream)) {
      return false;
    }
    const inner = around.find(({ kind }) => kind === 'field');
    if (inner?.kind !== 'field') {
      return true;
    }
    const paths = pathsInside(inner.field);
    const present = new Set<WaveEntry>();
    forEachEntry(inner.members, (entry) => present.add(entry));
    return packetRows.every(
      (row) => present.has(row) || (row.kind === 'field' && paths.has(row.field.path))
    );
  };
}

/** Index of the header that each row is directly below; -1 at the outermost level. */
function headersOf(rows: readonly ListRow[]): Int32Array {
  const headers = new Int32Array(rows.length);
  const above: number[] = [];
  rows.forEach(({ depth }, row) => {
    headers[row] = depth === 0 ? -1 : above[depth - 1];
    above[depth] = row;
  });
  return headers;
}

/** The rows with some keys, and where they can go. */
export function createRowMoves(list: ShownRows, wanted: ReadonlySet<number>): RowMoves {
  const moved = movableEntries(list.entries, wanted);
  if (moved.length === 0) {
    const none = (): null => null;
    return { moved, isMoved: () => false, placeAt: none, placeBeside: none, canGo: () => false };
  }
  return createMoves(list, moved, createContainerCheck(moved), samePlaces(list.entries, moved));
}

/** Where signals from elsewhere can go. */
export function createSignalPlaces(list: ShownRows): DropPlaces {
  const isOutsideStreams = (around: readonly WaveEntry[]): boolean =>
    around.every(({ kind }) => kind === 'group');
  return createMoves(list, [], isOutsideStreams, () => false);
}

function createMoves(
  { rows, keys }: ShownRows,
  moved: readonly WaveEntry[],
  canContain: (around: readonly WaveEntry[]) => boolean,
  isSame: (place: Place) => boolean
): RowMoves {
  const movedKeys = new Set(moved.map(entryKey));
  const headers = headersOf(rows);

  const isMoved = (row: number): boolean => {
    let each = row;
    while (each !== -1 && !movedKeys.has(keys[each])) {
      each = headers[each];
    }
    return each !== -1;
  };

  /** Whether the rows can be members of a row; -1 for the outermost level. */
  const canBeIn = (header: number): boolean => {
    const around: WaveEntry[] = [];
    for (let row = header; row !== -1; row = headers[row]) {
      around.push(rows[row].entry);
    }
    return !isMoved(header) && canContain(around);
  };

  const depthAt = (line: number): number => (line < rows.length ? rows[line].depth : 0);
  /** The innermost level above a line. Only there is a row that the first member would follow. */
  const deepestAt = (line: number): number =>
    line === 0
      ? 0
      : rows[line - 1].depth + (collapsedState(rows[line - 1].entry) === false ? 1 : 0);

  /** The place above a line at one of its levels. */
  const placeIn = (line: number, depth: number): DropPlace => {
    let header = line - 1;
    while (header !== -1 && rows[header].depth >= depth) {
      header = headers[header];
    }
    const before = depthAt(line) === depth && line < rows.length ? keys[line] : null;
    return { parent: header === -1 ? null : keys[header], before, line, depth, header };
  };

  return {
    moved,
    isMoved,

    placeAt: (x, y) => {
      const row = Math.max(0, Math.floor(y / ROW_HEIGHT));
      let place: DropPlace | null = null;
      if (row >= rows.length) {
        place = canBeIn(-1) ? placeIn(rows.length, 0) : null;
      } else {
        const { entry, depth } = rows[row];
        const part = y / ROW_HEIGHT - row;
        if (entry.kind === 'group' && entry.isCollapsed && part >= 0.25 && part < 0.75) {
          const inside = { parent: keys[row], before: null, header: row };
          place = canBeIn(row) ? { ...inside, line: row + 1, depth: depth + 1 } : null;
        } else {
          const line = part < 0.5 ? row : row + 1;
          const distance = (level: number): number => Math.abs(nameIndent(level) - x);
          for (let level = depthAt(line); level <= deepestAt(line); level++) {
            const each = placeIn(line, level);
            if (canBeIn(each.header) && (!place || distance(level) <= distance(place.depth))) {
              place = each;
            }
          }
        }
      }
      return place && !isSame(place) ? place : null;
    },

    placeBeside: (direction) => {
      const edge = keys.indexOf(entryKey(moved[direction === 1 ? moved.length - 1 : 0]));
      if (edge === -1) {
        return null;
      }
      const { depth: start } = rows[edge];
      let line = edge;
      let depth = start;
      if (direction === 1) {
        do {
          line++;
        } while (line < rows.length && rows[line].depth > start);
      }
      for (;;) {
        // The levels above a line follow each other, the innermost first.
        const last = direction === 1 ? depthAt(line) : deepestAt(line);
        if (depth !== last) {
          depth -= direction;
        } else {
          line += direction;
          if (line < 0 || line > rows.length) {
            return null;
          }
          depth = direction === 1 ? deepestAt(line) : depthAt(line);
        }
        const place = placeIn(line, depth);
        if (canBeIn(place.header) && !isSame(place)) {
          return place;
        }
      }
    },

    canGo: (place) => {
      const header = place.parent === null ? -1 : keys.indexOf(place.parent);
      const before = place.before === null ? -1 : keys.indexOf(place.before);
      return (
        (place.parent === null || header !== -1) &&
        (place.before === null || (before !== -1 && headers[before] === header)) &&
        canBeIn(header) &&
        !isSame(place)
      );
    },
  };
}
