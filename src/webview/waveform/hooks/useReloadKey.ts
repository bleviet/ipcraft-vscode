import { useEffect } from 'react';
import { isReloadKey } from '../logic/waveKeys';

/** Reads the file again with Ctrl+Shift+R, wherever the focus is. */
export function useReloadKey(reload: () => void): void {
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent): void => {
      if (isReloadKey(event)) {
        // A browser would load the page again.
        event.preventDefault();
        if (!event.repeat) {
          reload();
        }
      }
    };
    // Before the menus, which keep their keys from other listeners.
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [reload]);
}
