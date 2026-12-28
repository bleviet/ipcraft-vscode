import { useEffect } from 'react';
import { historyKeyAction } from '../logic/waveKeys';

/** Makes the keys for undo and redo act on the typing in the text input with the focus only. */
export function useTextUndo(): void {
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.target instanceof HTMLInputElement && historyKeyAction(event)) {
        // VS Code listens on the window, where it keeps the browser from undoing.
        event.stopPropagation();
      }
    };
    // The browser has one list of all typing in the page, and tells here whose is next.
    const onBeforeInput = (event: InputEvent): void => {
      const isHistory = event.inputType === 'historyUndo' || event.inputType === 'historyRedo';
      if (isHistory && event.target !== document.activeElement) {
        event.preventDefault();
      }
    };
    document.addEventListener('keydown', onKeyDown);
    document.addEventListener('beforeinput', onBeforeInput);
    return () => {
      document.removeEventListener('keydown', onKeyDown);
      document.removeEventListener('beforeinput', onBeforeInput);
    };
  }, []);
}
