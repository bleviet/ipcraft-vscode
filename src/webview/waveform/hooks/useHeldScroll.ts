import { useLayoutEffect, useRef, type RefObject } from 'react';
import { pinnedHeight, type PinnedGroups } from '../logic/pinnedGroups';
import { HEADER_HEIGHT, heldScrollTop } from '../logic/rowGeometry';
import type { RowList } from '../logic/rowList';

/**
 * Keeps the rows in view in their place when a message adds or removes rows. `groups` has the
 * headers to keep in view, which hide the rows behind them.
 */
export function useHeldScroll(
  scrollerRef: RefObject<HTMLElement | null>,
  { keys, changedRows }: Pick<RowList, 'keys' | 'changedRows'>,
  groups: PinnedGroups
): void {
  const handled = useRef(changedRows);
  const shownGroups = useRef(groups);
  // Read before the new rows are in the page: fewer rows can move the scroll position themselves.
  const scroller = handled.current === changedRows ? null : scrollerRef.current;
  const scrollTop = scroller?.scrollTop ?? 0;
  const viewHeight = (scroller?.clientHeight ?? 0) - HEADER_HEIGHT;

  useLayoutEffect(() => {
    if (handled.current !== changedRows) {
      handled.current = changedRows;
      if (scrollerRef.current && changedRows) {
        const cover = pinnedHeight(shownGroups.current.at(scrollTop, viewHeight));
        const { before } = changedRows;
        scrollerRef.current.scrollTop = heldScrollTop(scrollTop, before, keys, cover);
      }
    }
  }, [changedRows]);

  // After the effect above, which needs those of the rows before the change.
  useLayoutEffect(() => {
    shownGroups.current = groups;
  }, [groups]);
}
