import { useCallback, useState, type RefObject } from 'react';
import type { PinnedGroup, PinnedGroups } from '../logic/pinnedGroups';
import { HEADER_HEIGHT } from '../logic/rowGeometry';
import { useScrollMeasure } from './useScrollMeasure';

const isSame = (a: readonly PinnedGroup[], b: readonly PinnedGroup[]): boolean =>
  a.length === b.length &&
  a.every(({ index, top }, at) => index === b[at].index && top === b[at].top);

const pinnedNow = (scroller: HTMLElement | null, groups: PinnedGroups): readonly PinnedGroup[] =>
  scroller ? groups.at(scroller.scrollTop, scroller.clientHeight - HEADER_HEIGHT) : [];

/** The headers that are pinned now; follows scrolling and resizing. */
export function usePinnedGroups(
  scrollerRef: RefObject<HTMLElement | null>,
  groups: PinnedGroups
): readonly PinnedGroup[] {
  const [measured, setMeasured] = useState(() => ({
    groups,
    pinned: pinnedNow(scrollerRef.current, groups),
  }));

  const measure = useCallback(() => {
    const pinned = pinnedNow(scrollerRef.current, groups);
    setMeasured((previous) =>
      previous.groups === groups && isSame(previous.pinned, pinned) ? previous : { groups, pinned }
    );
  }, [scrollerRef, groups]);

  useScrollMeasure(scrollerRef, measure);
  // The indices of other rows mean nothing here. Without headers in between, a press on one of
  // them that also ends the editing of a name still becomes a click.
  return measured.groups === groups ? measured.pinned : pinnedNow(scrollerRef.current, groups);
}
