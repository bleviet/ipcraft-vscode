import { useReducer, useState, type Dispatch } from 'react';
import type { LoadedLayout } from '../logic/layoutEntries';
import type { PacketSources } from '../logic/packetRows';
import {
  canRedo,
  canUndo,
  EMPTY_ROW_HISTORY,
  historyWithLayout,
  reduceRowHistory,
  type RowHistory,
  type RowHistoryAction,
} from '../logic/rowHistory';

interface UndoableRowList extends Pick<RowHistory, 'list' | 'load'> {
  canUndo: boolean;
  canRedo: boolean;
  dispatch: Dispatch<RowHistoryAction>;
}

/**
 * The rows of the wave area. They always have those of the packet formats given now. Each layout
 * replaces them once; the first one is there from the start.
 */
export function useRowList(
  packets: PacketSources,
  layout: LoadedLayout | undefined
): UndoableRowList {
  const [current, dispatch] = useReducer(reduceRowHistory, layout, (first) =>
    first ? historyWithLayout(first) : EMPTY_ROW_HISTORY
  );
  const [shownLayout, setShownLayout] = useState(layout);
  let history = current;
  if (history.list.packets !== packets) {
    // During rendering, so that no row shows with another format than its own. React then renders
    // again at once and throws this result away.
    dispatch({ type: 'setPackets', packets });
    history = EMPTY_ROW_HISTORY;
  }
  if (layout !== shownLayout) {
    setShownLayout(layout);
    if (layout) {
      // Also at once: its signals can be new in the hierarchy that the page renders with.
      dispatch({ type: 'load', ...layout });
      history = EMPTY_ROW_HISTORY;
    }
  }
  const { list, load } = history;
  return { list, load, canUndo: canUndo(history), canRedo: canRedo(history), dispatch };
}
