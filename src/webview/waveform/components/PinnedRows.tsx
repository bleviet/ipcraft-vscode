import React, { memo } from 'react';
import { usePinnedGroups } from '../hooks/usePinnedGroups';
import type { PinnedGroups } from '../logic/pinnedGroups';
import { entryKey } from '../logic/rowEntries';
import { HEADER_HEIGHT, ROW_HEIGHT } from '../logic/rowGeometry';
import type { RowListAction } from '../logic/rowList';
import type { WaveRows } from '../logic/waveRows';
import { GroupRow } from './TableRows';

interface PinnedRowsProps {
  scrollerRef: React.RefObject<HTMLDivElement>;
  groups: PinnedGroups;
  rows: WaveRows;
  nameWidth: number;
  dispatch: (action: RowListAction) => void;
  /** Opens the context menu at a client position. */
  onMenu: (x: number, y: number) => void;
}

const doNothing = (): void => undefined;

/**
 * Copies of the headers of groups that are scrolled out, below the header of the table. The rows
 * themselves stay in their place, also for assistive technology and for editing a name.
 */
export const PinnedRows = memo(function PinnedRows({
  scrollerRef,
  groups,
  rows,
  nameWidth,
  dispatch,
  onMenu,
}: PinnedRowsProps) {
  const pinned = usePinnedGroups(scrollerRef, groups);

  const renderRow = (index: number, top: number) => {
    const { entry, depth } = rows.rowAt(index);
    if (entry.kind !== 'group') {
      return null;
    }
    const key = entryKey(entry);
    return (
      <div
        key={key}
        className="wave-pinned-row"
        style={{ top, height: ROW_HEIGHT }}
        // Not when the button goes down: the click scrolls to the row, which takes the copy away.
        // Before the arrow gets the click, as the row is selected first there too.
        onClickCapture={({ shiftKey, ctrlKey, metaKey }) =>
          dispatch({ type: 'click', key, modifiers: { shiftKey, ctrlKey, metaKey } })
        }
      >
        <GroupRow
          index={index}
          rowKey={key}
          isPinned={true}
          isSelected={rows.isSelected(index)}
          isActive={index === rows.active}
          isDragged={false}
          depth={depth}
          nameWidth={nameWidth}
          dispatch={dispatch}
          onPress={doNothing}
          onMenu={onMenu}
          group={entry}
          isRenaming={false}
          onRenameEnd={doNothing}
        />
      </div>
    );
  };

  return (
    <div aria-hidden="true" className="wave-pinned-rows" style={{ top: HEADER_HEIGHT }}>
      {/* The outermost last, so that the others slide behind it. */}
      {pinned.map(({ index, top }) => renderRow(index, top)).reverse()}
    </div>
  );
});
