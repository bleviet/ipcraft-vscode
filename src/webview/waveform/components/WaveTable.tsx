import React, { useLayoutEffect, useSyncExternalStore } from 'react';
import type { ShownDrag } from '../hooks/useWaveDrag';
import { useVisibleRows } from '../hooks/useVisibleRows';
import type { PinnedGroups } from '../logic/pinnedGroups';
import { collapsedState, entryKey, type WaveEntry } from '../logic/rowEntries';
import {
  GUIDE_LEFT,
  LEVEL_WIDTH,
  HEADER_HEIGHT,
  ROW_HEIGHT,
  type RowRange,
} from '../logic/rowGeometry';
import type { RowListAction } from '../logic/rowList';
import { valueAt } from '../logic/rowView';
import { EMPTY, HIGH_Z, KNOWN, UNKNOWN, type ValueState } from '../logic/valueState';
import type { WaveAction } from '../logic/waveKeys';
import type { WaveRows } from '../logic/waveRows';
import { activeTime, type WaveView } from '../WaveView';
import { NameHeader } from './NameHeader';
import { PinnedRows } from './PinnedRows';
import { DividerRow, GroupRow, SourceRow, tableRowId } from './TableRows';

const STATE_NAMES: Record<ValueState, string> = {
  [KNOWN]: 'known',
  [HIGH_Z]: 'highZ',
  [UNKNOWN]: 'unknown',
  [EMPTY]: 'empty',
};

interface WaveTableProps {
  gridRef: React.Ref<HTMLDivElement>;
  scrollerRef: React.RefObject<HTMLDivElement>;
  view: WaveView;
  entries: readonly WaveEntry[];
  /** What to show of the rows of `entries`. */
  rows: WaveRows;
  /** The headers to keep in view. */
  pinnedGroups: PinnedGroups;
  /** Index of the group or divider whose name is being edited; -1 without one. */
  renaming: number;
  nameWidth: number;
  valueWidth: number;
  /** Null while nothing is dragged. */
  drag: ShownDrag | null;
  dispatch: (action: RowListAction) => void;
  /** A button in the header was used. */
  onHeaderAction: (action: WaveAction) => void;
  onPress: (event: React.PointerEvent, key: number) => void;
  /** The rows in view changed. */
  onView: (range: RowRange) => void;
  onMenu: (x: number, y: number) => void;
  onRenameEnd: () => void;
  onKeyDown: (event: React.KeyboardEvent<HTMLElement>) => void;
}

/** The name and value columns. The focus of the wave area is here. */
export function WaveTable({
  gridRef,
  scrollerRef,
  view,
  entries,
  rows,
  pinnedGroups,
  renaming,
  nameWidth,
  valueWidth,
  drag,
  dispatch,
  onHeaderAction,
  onPress,
  onView,
  onMenu,
  onRenameEnd,
  onKeyDown,
}: WaveTableProps) {
  const time = activeTime(useSyncExternalStore(view.subscribeCursors, view.getCursors));
  const { first, end } = useVisibleRows(scrollerRef, ROW_HEIGHT, rows.count);
  useLayoutEffect(() => onView({ first, end }), [onView, first, end]);

  const shown: number[] = [];
  for (let index = first; index < Math.min(end, rows.count); index++) {
    shown.push(index);
  }
  const isRendered = (index: number): boolean => shown.includes(index);
  if (renaming !== -1 && !isRendered(renaming)) {
    // Scrolling the name out of view must not end its editing.
    shown.push(renaming);
  }

  const renderRow = (index: number) => {
    const { entry, depth, modulePath } = rows.rowAt(index);
    const key = entryKey(entry);
    const common = {
      index,
      rowKey: key,
      isSelected: rows.isSelected(index),
      isActive: index === rows.active,
      isDragged: drag?.moves?.isMoved(index) ?? false,
      depth,
      nameWidth,
      dispatch,
      onPress,
      onMenu,
    };
    if (entry.kind === 'divider') {
      return (
        <DividerRow
          key={key}
          {...common}
          name={entry.name}
          isRenaming={index === renaming}
          onRenameEnd={onRenameEnd}
        />
      );
    }
    if (entry.kind === 'group') {
      return (
        <GroupRow
          key={key}
          {...common}
          group={entry}
          isRenaming={index === renaming}
          onRenameEnd={onRenameEnd}
        />
      );
    }
    const row = rows.viewOf(entry);
    const value = valueAt(row, time);
    return (
      <SourceRow
        key={key}
        {...common}
        name={row.name}
        scope={row.scope}
        title={rows.titleAt(index)}
        error={row.error}
        color={rows.colorAt(index)}
        isInOwnModule={modulePath === row.scope}
        isCollapsed={collapsedState(entry)}
        value={row.note ?? value?.text ?? ''}
        state={row.note === undefined ? STATE_NAMES[value?.state ?? KNOWN] : 'note'}
      />
    );
  };

  return (
    <div
      ref={gridRef}
      role="treegrid"
      aria-label="Waves"
      aria-multiselectable={true}
      aria-rowcount={rows.count + 1}
      aria-activedescendant={
        isRendered(rows.active) ? tableRowId(entryKey(rows.rowAt(rows.active).entry)) : undefined
      }
      tabIndex={0}
      className="wave-table"
      data-drag={drag ? (drag.place ? 'place' : 'none') : undefined}
      style={
        {
          width: nameWidth + valueWidth,
          '--wave-level': `${LEVEL_WIDTH}px`,
          '--wave-guide-left': `${GUIDE_LEFT}px`,
        } as React.CSSProperties
      }
      onKeyDown={onKeyDown}
    >
      <PinnedRows
        scrollerRef={scrollerRef}
        groups={pinnedGroups}
        rows={rows}
        nameWidth={nameWidth}
        dispatch={dispatch}
        onMenu={onMenu}
      />
      <div
        role="row"
        aria-rowindex={1}
        className="wave-table-header"
        style={{ height: HEADER_HEIGHT }}
      >
        <NameHeader entries={entries} width={nameWidth} onAction={onHeaderAction} />
        <span role="columnheader" className="wave-cell">
          Value
        </span>
      </div>
      {shown.map(renderRow)}
    </div>
  );
}
