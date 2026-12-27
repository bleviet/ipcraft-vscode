import { useReducer, type Dispatch } from 'react';
import type { PacketSources } from '../logic/packetRows';
import { EMPTY_ROW_LIST, reduceRowList, type RowList, type RowListAction } from '../logic/rowList';

/** The rows of the wave area. They always have those of the packet formats given now. */
export function useRowList(packets: PacketSources): [RowList, Dispatch<RowListAction>] {
  const [list, dispatch] = useReducer(reduceRowList, EMPTY_ROW_LIST);
  if (list.packets === packets) {
    return [list, dispatch];
  }
  // During rendering, so that no row shows with another format than its own. React then renders
  // again at once and throws this result away.
  dispatch({ type: 'setPackets', packets });
  return [EMPTY_ROW_LIST, dispatch];
}
