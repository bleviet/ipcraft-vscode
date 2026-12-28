import { useEffect, useLayoutEffect, useRef } from 'react';
import type { RowHistoryAction } from '../logic/rowHistory';
import { historyKeyAction, isFindKey, isHelpKey, isSelectAll } from '../logic/waveKeys';

interface ViewerKeysOptions {
  /** The list of keys is open: nothing behind it changes. */
  isHelpOpen: boolean;
  focusSearch: () => void;
  toggleHelp: () => void;
  dispatch: (action: RowHistoryAction) => void;
}

/**
 * The keys that work wherever the focus is, as in the other viewers. Ctrl+A belongs to the lists
 * and the text inputs; elsewhere it must not select the text of the page. Undo is for the rows,
 * also with none to undo: the browser's own would change the search text. In a text input
 * `useTextUndo` keeps it from coming here.
 */
export function useViewerKeys(options: ViewerKeysOptions): void {
  const latest = useRef(options);
  useLayoutEffect(() => {
    latest.current = options;
  });

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent): void => {
      const { isHelpOpen, focusSearch, toggleHelp, dispatch } = latest.current;
      const isTyping = event.target instanceof HTMLInputElement;
      const historyAction = historyKeyAction(event);
      if (isFindKey(event)) {
        event.preventDefault();
        if (!isHelpOpen) {
          focusSearch();
        }
      } else if (historyAction) {
        event.preventDefault();
        if (!isHelpOpen) {
          dispatch(historyAction);
        }
      } else if (isSelectAll(event) && !isTyping) {
        event.preventDefault();
      } else if (isHelpKey(event) && (isHelpOpen || !isTyping) && !event.defaultPrevented) {
        // No entry has the character, so it also closes the list while its search box has the focus.
        // The labels of the rows have prevented the default of a key that they take.
        event.preventDefault();
        if (!event.repeat) {
          toggleHelp();
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);
}
