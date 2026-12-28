import { useEffect, useLayoutEffect, useState, type RefObject } from 'react';
import { flushSync } from 'react-dom';
import { edgeSignal, jumpTimes, type RowView } from '../logic/rowView';
import type { RowHistoryAction } from '../logic/rowHistory';
import { hintFor } from '../logic/waveHints';
import type { WaveAction } from '../logic/waveKeys';
import type { WaveView } from '../WaveView';
import type { StreamChoices } from './usePacketStreams';

const ZOOM_STEP = 2;
const PAN_STEP = 0.1;

interface WaveActionsOptions {
  view: WaveView;
  toolbarRef: RefObject<HTMLElement | null>;
  /** Key of the active row; null without one. */
  activeKey: number | null;
  /** What the active row shows; null for one without a wave. */
  activeView: RowView | null;
  /** For the stream of the active row; null without one. */
  choices: StreamChoices | null;
  /** Whether something in the selection can be collapsed or expanded. */
  canCollapse: () => boolean;
  dispatch: (action: RowHistoryAction) => void;
  /** Accepts a name that is being edited. */
  acceptName: () => void;
  focusSearch: () => void;
  togglePanel: () => void;
  toggleClocks: () => void;
  showKeys: () => void;
}

interface WaveActions {
  runAction: (action: WaveAction) => void;
  /** Why the last action did nothing; empty without a reason to tell. */
  hint: string;
}

/** Does what a key, a button or a menu of the waves asks for, and says when it has no effect. */
export function useWaveActions({
  view,
  toolbarRef,
  activeKey,
  activeView,
  choices,
  canCollapse,
  dispatch,
  acceptName,
  focusSearch,
  togglePanel,
  toggleClocks,
  showKeys,
}: WaveActionsOptions): WaveActions {
  const [hint, setHint] = useState('');

  // A message can change it too.
  useLayoutEffect(() => setHint(''), [activeKey]);
  useEffect(() => {
    if (hint === '') {
      return;
    }
    // Before the next action, wherever it is, so that the same hint again is a new one.
    const clear = (event: Event): void => {
      if (!(event instanceof KeyboardEvent && event.repeat)) {
        setHint('');
      }
    };
    window.addEventListener('keydown', clear, true);
    window.addEventListener('pointerdown', clear, true);
    return () => {
      window.removeEventListener('keydown', clear, true);
      window.removeEventListener('pointerdown', clear, true);
    };
  }, [hint]);

  /** Returns false when there was nothing to do. */
  const perform = (action: WaveAction): boolean => {
    switch (action.type) {
      case 'zoomIn':
        view.zoom(ZOOM_STEP, action.x);
        break;
      case 'zoomOut':
        view.zoom(1 / ZOOM_STEP, action.x);
        break;
      case 'zoomInAtCursor':
        view.zoomAtCursor(ZOOM_STEP);
        break;
      case 'fit':
        view.fit();
        break;
      case 'pan':
        view.panByFraction(action.direction * PAN_STEP);
        break;
      case 'panToEnd':
        view.panToEnd(action.direction);
        break;
      case 'jump': {
        const times = activeView && jumpTimes(activeView);
        return times ? view.jump(times, action.direction) : false;
      }
      case 'jumpToEdge': {
        const data = activeView && edgeSignal(activeView);
        return data ? view.jumpToEdge(data, action.edge, action.direction) : false;
      }
      case 'activateCursor':
        view.activateCursor(action.cursor);
        break;
      case 'placeCursor':
        view.placeCursor(action.cursor, action.time);
        view.activateCursor(action.cursor);
        break;
      case 'showCursor':
        view.showCursor(action.cursor);
        break;
      case 'showCursors':
        view.showCursors();
        break;
      case 'search':
        focusSearch();
        break;
      case 'togglePanel':
        togglePanel();
        break;
      case 'toggleClockDomains':
        toggleClocks();
        break;
      case 'pickPacketFormat':
        if (!choices) {
          return false;
        }
        if (choices.needsClock && choices.pickClock) {
          choices.pickClock();
        } else {
          choices.pickFormat();
        }
        break;
      case 'showKeys':
        showKeys();
        break;
      case 'leave':
        toolbarRef.current?.querySelector('button')?.focus();
        break;
      case 'collapse':
        if (!canCollapse()) {
          return false;
        }
        dispatch(action);
        break;
      default:
        dispatch(action);
    }
    return true;
  };

  const runAction = (action: WaveAction): void => {
    acceptName();
    if (hint !== '') {
      // Assistive technology reads the same hint again only after another text.
      flushSync(() => setHint(''));
    }
    setHint(perform(action) ? '' : hintFor(action, activeKey !== null, activeView));
  };

  return { runAction, hint };
}
