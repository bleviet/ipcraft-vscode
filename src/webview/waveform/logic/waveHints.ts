/** Says why an action of the user did nothing. */

import type { Edge } from './edges';
import { canHaveValues, edgeSignal, isLoaded, type RowView } from './rowView';
import type { WaveAction } from './waveKeys';

const SELECT_FIRST = 'Select a signal first';

const noFurther = (what: string, direction: 1 | -1): string =>
  `No ${direction === 1 ? 'later' : 'earlier'} ${what}`;

/** Silent while the values are being read; then the reason why there are none. */
function noDataHint(row: RowView): string {
  if (canHaveValues(row)) {
    return '';
  }
  return row.note === '' || row.note === undefined ? 'This row has no values' : row.note;
}

function edgeHint(row: RowView | null, edge: Edge, direction: 1 | -1): string {
  if (row && !isLoaded(row)) {
    return noDataHint(row);
  }
  return row && edgeSignal(row)
    ? noFurther(`${edge} edge`, direction)
    : 'Edges need a signal of one bit';
}

/**
 * The hint for an action without effect; empty for one that needs none, and while the signal is
 * still being read.
 * @param hasActive there is an active row.
 * @param row what it shows; null for a row without a wave.
 */
export function hintFor(action: WaveAction, hasActive: boolean, row: RowView | null): string {
  switch (action.type) {
    case 'jump':
      if (!row) {
        return SELECT_FIRST;
      }
      return isLoaded(row) ? noFurther('change', action.direction) : noDataHint(row);
    case 'jumpToEdge':
      return hasActive ? edgeHint(row, action.edge, action.direction) : SELECT_FIRST;
    case 'pickPacketFormat':
      return hasActive ? 'Select a signal of a stream first' : SELECT_FIRST;
    case 'collapse':
      return 'No group in the selection';
    default:
      return '';
  }
}
