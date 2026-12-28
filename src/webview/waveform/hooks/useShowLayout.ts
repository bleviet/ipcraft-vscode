import { useLayoutEffect, useRef } from 'react';
import type { LoadedLayout } from '../logic/layoutEntries';
import type { LayoutRequest } from './useWaveformHost';

/**
 * Tells the host which layout is on show whenever that changes, so that it goes to the file, formats
 * and clocks of these rows. Also after a load, which the host knows of: it can have got an undo
 * that was made before the load arrived here.
 * @param load the number of the load that the rows on show come from.
 * @param layout the last one from the host.
 */
export function useShowLayout(
  load: number,
  layout: LoadedLayout | undefined,
  send: (request: LayoutRequest) => void
): void {
  const told = useRef({ load, layout });
  // Before anything that the user does next, as that can be saving these rows.
  useLayoutEffect(() => {
    if (load !== told.current.load || layout !== told.current.layout) {
      told.current = { load, layout };
      send({ type: 'showLayout', load });
    }
  }, [load, layout, send]);
}
