import { useLayoutEffect, useRef, type RefObject } from 'react';
import { heldScrollTop } from '../logic/rowGeometry';
import type { RowList } from '../logic/rowList';

/** Keeps the rows in view in their place when a message adds or removes rows. */
export function useHeldScroll(
  scrollerRef: RefObject<HTMLElement | null>,
  { keys, changedRows }: Pick<RowList, 'keys' | 'changedRows'>
): void {
  const handled = useRef(changedRows);
  // Read before the new rows are in the page: fewer rows can move the scroll position themselves.
  const scrollTop = handled.current === changedRows ? 0 : (scrollerRef.current?.scrollTop ?? 0);

  useLayoutEffect(() => {
    if (handled.current !== changedRows) {
      handled.current = changedRows;
      if (scrollerRef.current && changedRows) {
        scrollerRef.current.scrollTop = heldScrollTop(scrollTop, changedRows.before, keys);
      }
    }
  }, [changedRows]);
}
