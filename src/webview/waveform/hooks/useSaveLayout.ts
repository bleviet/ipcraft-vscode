import { useCallback, useEffect, useLayoutEffect, useRef } from 'react';
import { flushSync } from 'react-dom';
import { layoutRows } from '../logic/layoutRows';
import type { RunHierarchy } from '../logic/nextRun';
import type { WaveEntry } from '../logic/rowEntries';
import { isSaveKey } from '../logic/waveKeys';
import type { LayoutRequest } from './useWaveformHost';

interface SaveLayoutOptions {
  hierarchy: RunHierarchy;
  entries: readonly WaveEntry[];
  /** The number of the load that the entries come from. */
  load: number;
  /** Accepts a name that is being edited. */
  acceptName: () => void;
  send: (request: LayoutRequest) => void;
}

/**
 * Makes the function that saves the rows on show, and calls it for Ctrl+S and Ctrl+Shift+S
 * wherever the focus is.
 */
export function useSaveLayout(options: SaveLayoutOptions): (asNewFile: boolean) => void {
  const latest = useRef(options);
  useLayoutEffect(() => {
    latest.current = options;
  });

  const save = useCallback((asNewFile: boolean): void => {
    // The accepted name is one of the rows that are read next.
    flushSync(latest.current.acceptName);
    const { hierarchy, entries, load, send } = latest.current;
    send({ type: 'saveLayout', load, rows: layoutRows(hierarchy, entries), asNewFile });
  }, []);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent): void => {
      if (isSaveKey(event)) {
        // VS Code listens on the window too, and would save the waveform file.
        event.preventDefault();
        event.stopPropagation();
        if (!event.repeat) {
          save(event.shiftKey);
        }
      }
    };
    // Before the menus and the text inputs, which keep keys for themselves.
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [save]);

  return save;
}
