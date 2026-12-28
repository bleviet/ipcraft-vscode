import { entryKey, headerRow, membersOf } from './rowEntries';
import { activeRow, type RowList } from './rowList';
import type { WaveRows } from './waveRows';

/** Says where moved rows are now, by the active one or the outermost selected group around it. */
export function movedText(list: RowList, nameOf: WaveRows['nameOf']): string {
  const { entries, rows, keys, selection } = list;
  let row = activeRow(list);
  if (row === -1) {
    return '';
  }
  let header = headerRow(rows, row);
  while (header !== -1 && selection.keys.has(keys[header])) {
    row = header;
    header = headerRow(rows, row);
  }
  const siblings = header === -1 ? entries : membersOf(rows[header].entry);
  const position = siblings.findIndex((entry) => entryKey(entry) === keys[row]) + 1;
  const place = header === -1 ? '' : ` in ${nameOf(rows[header].entry)}`;
  return `Moved to position ${position} of ${siblings.length}${place}`;
}
