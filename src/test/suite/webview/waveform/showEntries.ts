import {
  collapsedState,
  membersOf,
  type WaveEntry,
} from '../../../../webview/waveform/logic/rowEntries';

export type Shown = number | string | Shown[];

/**
 * Entries for comparing: a signal as its variable, a divider as "|name", a packet row as "packet",
 * and a list for a group: its name, with a "-" when it is collapsed, and its members. A signal or
 * a field with rows below it is such a list too.
 */
export function showEntries(entries: readonly WaveEntry[]): Shown[] {
  return entries.map((entry) => {
    const members = membersOf(entry);
    const mark = collapsedState(entry) ? '-' : '';
    switch (entry.kind) {
      case 'signal':
        return members.length > 0
          ? [`${entry.varIndex}${mark}`, ...showEntries(members)]
          : entry.varIndex;
      case 'packet':
        return 'packet';
      case 'field':
        return members.length > 0
          ? [entry.field.name + mark, ...showEntries(members)]
          : entry.field.name;
      case 'divider':
        return `|${entry.name}`;
      case 'group':
        return [entry.name + mark, ...showEntries(members)];
    }
  });
}
