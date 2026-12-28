import React, { memo, useLayoutEffect, useRef } from 'react';
import type { LayoutColor } from '../../../shared/waveLayout';
import { forEachEntry, signalsOf, type WaveGroup } from '../logic/rowEntries';
import {
  HEADER_HEIGHT,
  LEVEL_WIDTH,
  nameIndent,
  ROW_HEIGHT,
  twistieIndent,
} from '../logic/rowGeometry';
import type { RowListAction } from '../logic/rowList';
import { ScopePath } from './ScopePath';

export const tableRowId = (key: number): string => `wave-row-${key}`;

interface RowProps {
  index: number;
  rowKey: number;
  isSelected: boolean;
  isActive: boolean;
  /** The number of rows that it is below, as a member. */
  depth: number;
  nameWidth: number;
  /** A copy below the header of the table, in an element that has its place. */
  isPinned?: boolean;
  /** The row is being dragged to another place. */
  isDragged: boolean;
  dispatch: (action: RowListAction) => void;
  /** A button went down on the row. */
  onPress: (event: React.PointerEvent, key: number) => void;
  /** Opens the context menu at a client position. */
  onMenu: (x: number, y: number) => void;
}

/** What all rows share: their place, state and pointer actions. */
function rowAttributes(props: RowProps) {
  const { index, rowKey, isPinned, isSelected, isActive, isDragged, depth } = props;
  const { nameWidth, dispatch, onPress, onMenu } = props;
  return {
    id: isPinned ? undefined : tableRowId(rowKey),
    role: 'row',
    'aria-level': depth + 1,
    'aria-rowindex': index + 2,
    'aria-selected': isSelected,
    'data-active': isActive,
    'data-dragged': isDragged,
    style: {
      top: isPinned ? 0 : HEADER_HEIGHT + index * ROW_HEIGHT,
      height: ROW_HEIGHT,
      '--wave-levels': `${Math.min(depth * LEVEL_WIDTH, nameWidth)}px`,
    } as React.CSSProperties,
    onPointerDown: (event: React.PointerEvent) => onPress(event, rowKey),
    onContextMenu: (event: React.MouseEvent) => {
      dispatch({ type: 'activate', key: rowKey });
      onMenu(event.clientX, event.clientY);
    },
  };
}

interface TwistieProps {
  isCollapsed: boolean;
  rowKey: number;
  dispatch: (action: RowListAction) => void;
}

/** The arrow of a row with others below it. The keyboard has Enter for it. */
function Twistie({ isCollapsed, rowKey, dispatch }: TwistieProps) {
  return (
    <span
      aria-hidden="true"
      className={`wave-twistie codicon codicon-chevron-${isCollapsed ? 'right' : 'down'}`}
      onClick={() => dispatch({ type: 'collapse', key: rowKey })}
    />
  );
}

interface SourceRowProps extends RowProps {
  name: string;
  /** Path of the module of a signal; else empty. */
  scope: string;
  title: string;
  error?: string;
  /** That of the wave, when it is not the one of its kind. */
  color?: LayoutColor;
  /** In the group of its scope, whose header stands for the path. */
  isInOwnModule: boolean;
  /** Undefined without rows below it. */
  isCollapsed?: boolean;
  value: string;
  /** Selects the color of the value. */
  state: string;
}

/**
 * A row with a wave: a signal, the packets of a stream, or a field. Memoized: while a cursor
 * moves, only the rows whose value changes render.
 */
export const SourceRow = memo(function SourceRow(props: SourceRowProps) {
  const { name, scope, title, error, isInOwnModule, isCollapsed, value, state, color } = props;
  const { rowKey, depth, nameWidth, dispatch } = props;
  const hasTwistie = isCollapsed !== undefined;
  return (
    <div
      {...rowAttributes(props)}
      aria-expanded={hasTwistie ? !isCollapsed : undefined}
      data-color={color}
      className="wave-row"
    >
      <span
        role="gridcell"
        className={`wave-cell ${hasTwistie ? 'wave-group-cell' : 'wave-name-cell'}`}
        style={{
          width: nameWidth,
          paddingLeft: hasTwistie ? twistieIndent(depth) : nameIndent(depth),
        }}
        title={title}
      >
        {hasTwistie && <Twistie isCollapsed={isCollapsed} rowKey={rowKey} dispatch={dispatch} />}
        <span className="wave-signal-name">{name}</span>
        {scope && !isInOwnModule && <ScopePath path={scope} />}
        {error !== undefined && (
          <span className="wave-row-error">
            <span aria-hidden="true" className="codicon codicon-error wave-error-icon" /> {error}
          </span>
        )}
      </span>
      <span role="gridcell" className="wave-cell wave-value" data-state={state} title={value}>
        {value}
      </span>
    </div>
  );
});

interface NameInputProps {
  /** Names the input for assistive technology. */
  label: string;
  name: string;
  dispatch: (action: RowListAction) => void;
  /** Enter or Escape ended the editing. */
  onEnd: () => void;
}

function NameInput({ label, name, dispatch, onEnd }: NameInputProps) {
  const inputRef = useRef<HTMLInputElement>(null);
  useLayoutEffect(() => {
    inputRef.current?.focus({ preventScroll: true });
    inputRef.current?.select();
  }, []);

  const onKeyDown = (event: React.KeyboardEvent<HTMLInputElement>): void => {
    if (event.nativeEvent.isComposing || (event.key !== 'Enter' && event.key !== 'Escape')) {
      return;
    }
    event.preventDefault();
    dispatch(
      event.key === 'Enter'
        ? { type: 'rename', name: event.currentTarget.value }
        : { type: 'cancelRename' }
    );
    onEnd();
  };

  return (
    <input
      ref={inputRef}
      type="text"
      aria-label={label}
      className="wave-input wave-name-input"
      spellCheck={false}
      defaultValue={name}
      onKeyDown={onKeyDown}
      // Does nothing after Enter or Escape, which end the editing first.
      onBlur={(event) => dispatch({ type: 'rename', name: event.target.value })}
      onPointerDown={(event) => event.stopPropagation()}
      onDoubleClick={(event) => event.stopPropagation()}
      // The menu of the row would end the editing.
      onContextMenu={(event) => event.stopPropagation()}
    />
  );
}

interface GroupRowProps extends RowProps {
  group: WaveGroup;
  isRenaming: boolean;
  onRenameEnd: () => void;
}

/** What a group has: its signals, or the rows of a packet format. */
function countText({ members }: WaveGroup): string {
  let count = signalsOf(members).length;
  let noun = 'signal';
  if (count === 0) {
    forEachEntry(members, ({ kind }) => {
      count += kind === 'field' ? 1 : 0;
    });
    noun = 'field';
  }
  return `${count} ${count === 1 ? noun : `${noun}s`}`;
}

/** The header of a group. */
export const GroupRow = memo(function GroupRow(props: GroupRowProps) {
  const { group, isRenaming, rowKey, depth, nameWidth, dispatch, onRenameEnd } = props;
  const { name, origin, isCollapsed } = group;
  return (
    <div {...rowAttributes(props)} aria-expanded={!isCollapsed} className="wave-row wave-group-row">
      <span
        role="gridcell"
        className="wave-cell wave-group-cell"
        style={{ width: nameWidth, paddingLeft: twistieIndent(depth) }}
      >
        <Twistie isCollapsed={isCollapsed} rowKey={rowKey} dispatch={dispatch} />
        {isRenaming ? (
          <NameInput
            label="Name of the group"
            name={name}
            dispatch={dispatch}
            onEnd={onRenameEnd}
          />
        ) : (
          <span
            className="wave-group-name"
            title={origin?.scopePath ?? name}
            onDoubleClick={() => dispatch({ type: 'startRename' })}
          >
            {name}
          </span>
        )}
      </span>
      <span role="gridcell" className="wave-cell wave-muted">
        {countText(group)}
      </span>
    </div>
  );
});

interface DividerRowProps extends RowProps {
  name: string;
  isRenaming: boolean;
  onRenameEnd: () => void;
}

/** A line between other rows. The canvas draws the part of it beside the table. */
export const DividerRow = memo(function DividerRow(props: DividerRowProps) {
  const { name, isRenaming, depth, nameWidth, dispatch, onRenameEnd } = props;
  return (
    <div
      {...rowAttributes(props)}
      aria-label={`Divider ${name}`.trim()}
      className="wave-row"
      onDoubleClick={() => dispatch({ type: 'startRename' })}
    >
      <span
        role="gridcell"
        className="wave-cell"
        style={{ width: nameWidth, paddingLeft: nameIndent(depth) }}
        title={name}
      >
        {isRenaming ? (
          <NameInput
            label="Name of the divider"
            name={name}
            dispatch={dispatch}
            onEnd={onRenameEnd}
          />
        ) : (
          name
        )}
      </span>
      <span role="gridcell" className="wave-cell">
        <span
          className="wave-divider-line"
          // Without a name the line starts where the names of its neighbors do, or at the edge outside groups.
          style={{ left: name || isRenaming ? nameWidth : depth && nameIndent(depth) }}
        />
      </span>
    </div>
  );
});
