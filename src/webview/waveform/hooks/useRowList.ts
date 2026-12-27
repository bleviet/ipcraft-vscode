import { useReducer, type Dispatch } from 'react';
import type { PacketSources } from '../logic/packetRows';
import {
  canRedo,
  canUndo,
  EMPTY_ROW_HISTORY,
  reduceRowHistory,
  type RowHistoryAction,
} from '../logic/rowHistory';
import type { RowList } from '../logic/rowList';

interface UndoableRowList {
  list: RowList;
  canUndo: boolean;
  canRedo: boolean;
  dispatch: Dispatch<RowHistoryAction>;
}

/** The rows of the wave area. They always have those of the packet formats given now. */
export function useRowList(packets: PacketSources): UndoableRowList {
  const [current, dispatch] = useReducer(reduceRowHistory, EMPTY_ROW_HISTORY);
  let history = current;
  if (history.list.packets !== packets) {
    // During rendering, so that no row shows with another format than its own. React then renders
    // again at once and throws this result away.
    dispatch({ type: 'setPackets', packets });
    history = EMPTY_ROW_HISTORY;
  }
  return { list: history.list, canUndo: canUndo(history), canRedo: canRedo(history), dispatch };
}
