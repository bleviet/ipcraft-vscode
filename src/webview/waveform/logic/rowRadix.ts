/** The radix of what is selected, for the list in the toolbar. */

import { radixEntries } from './entryTree';
import type { FieldRadix } from './rowEntries';
import type { RowList } from './rowList';

export interface SelectedRadix {
  radix: FieldRadix | 'mixed';
  /** A field is among them, so they can be shown as the packet format says. */
  hasField: boolean;
}

/** The radix of the selected signals and fields; undefined when none is selected. */
export function selectedRadix({ entries, selection }: RowList): SelectedRadix | undefined {
  const selected = radixEntries(entries, selection.keys);
  const [first] = selected;
  return (
    first && {
      radix: selected.every(({ radix }) => radix === first.radix) ? first.radix : 'mixed',
      hasField: selected.some(({ kind }) => kind === 'field'),
    }
  );
}
