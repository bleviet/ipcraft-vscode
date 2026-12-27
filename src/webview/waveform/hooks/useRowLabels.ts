import { useEffect, useLayoutEffect, useRef, useState, type RefObject } from 'react';
import { labelTexts, matchingLabels, type RowLabel } from '../logic/rowLabels';

/** They come before a letter or change its case, so they alone type nothing. */
const MODIFIER_KEYS: ReadonlySet<string> = new Set([
  'Shift',
  'CapsLock',
  'Control',
  'Alt',
  'AltGraph',
  'Meta',
]);

export interface ShownLabels {
  /** The letter typed so far, if any. */
  typed: string;
  /** Those that still match. */
  labels: readonly RowLabel[];
}

interface RowLabelsOptions {
  /** Has the focus while labels show. */
  gridRef: RefObject<HTMLElement | null>;
  scrollerRef: RefObject<HTMLElement | null>;
  /** Changes when a message has moved the rows, which ends the labels. */
  changedRows: unknown;
  /** The label of a row was typed. */
  onPick: (rowKey: number) => void;
}

interface RowLabels {
  /** Null while no labels show. */
  shown: ShownLabels | null;
  show: (rows: Omit<RowLabel, 'text'>[]) => void;
  /** Handles a key while labels show. Returns whether the key is used up. */
  takeKey: (event: React.KeyboardEvent) => boolean;
}

/** Labels on the rows in view, until one is typed or the user does something else. */
export function useRowLabels({
  gridRef,
  scrollerRef,
  changedRows,
  onPick,
}: RowLabelsOptions): RowLabels {
  const [shown, setShown] = useState<ShownLabels | null>(null);
  /** The key that ended the labels may still be down; its repeats must do nothing either. */
  const isEndingKeyDown = useRef(false);
  const isShown = shown !== null;

  useEffect(() => {
    const grid = gridRef.current;
    const scroller = scrollerRef.current;
    if (!isShown || !grid || !scroller) {
      return;
    }
    const { scrollTop } = scroller;
    const end = (): void => setShown(null);
    const onScroll = (): void => {
      // The event of a scroll from before the labels can still arrive.
      if (scroller.scrollTop !== scrollTop) {
        end();
      }
    };
    grid.addEventListener('blur', end);
    scroller.addEventListener('scroll', onScroll);
    // Assistive technology can click without a pointer.
    window.addEventListener('pointerdown', end, true);
    window.addEventListener('click', end, true);
    return () => {
      grid.removeEventListener('blur', end);
      scroller.removeEventListener('scroll', onScroll);
      window.removeEventListener('pointerdown', end, true);
      window.removeEventListener('click', end, true);
    };
  }, [isShown, gridRef, scrollerRef]);

  useLayoutEffect(() => setShown(null), [changedRows]);

  const show = (rows: Omit<RowLabel, 'text'>[]): void => {
    const texts = labelTexts(rows.length);
    const labels = texts.map((text, at) => ({ ...rows[at], text }));
    setShown(labels.length > 0 ? { typed: '', labels } : null);
  };

  const takeKey = (event: React.KeyboardEvent): boolean => {
    if (event.repeat) {
      return isShown || isEndingKeyDown.current;
    }
    isEndingKeyDown.current = false;
    if (!shown) {
      return false;
    }
    if (MODIFIER_KEYS.has(event.key)) {
      return true;
    }
    const isChord = event.ctrlKey || event.metaKey || event.altKey;
    const labels = isChord ? [] : matchingLabels(shown.labels, shown.typed, event.key);
    const typed = shown.typed + event.key.toLowerCase();
    if (labels.length > 0 && labels[0].text !== typed) {
      setShown({ typed, labels });
      return true;
    }
    isEndingKeyDown.current = true;
    setShown(null);
    if (labels.length > 0) {
      onPick(labels[0].key);
    }
    return true;
  };

  return { shown, show, takeKey };
}
