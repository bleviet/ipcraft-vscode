import React from 'react';
import type { MenuPosition } from '../../shared/hooks/useClampedMenuPosition';
import type { StreamChoices } from '../hooks/usePacketStreams';
import { collapsedState } from '../logic/rowEntries';
import {
  activeEntry,
  canGroup,
  hasSelectedGroup,
  isNamed,
  type RowList,
  type RowListAction,
} from '../logic/rowList';
import { ContextMenu, type ContextMenuItem } from './ContextMenu';

interface RowMenuProps {
  list: RowList;
  /** For the stream of the active row; null without one. */
  choices: StreamChoices | null;
  position: MenuPosition;
  dispatch: (action: RowListAction) => void;
  onClose: () => void;
}

/** The context menu of the rows. It acts on the selection. */
export function RowMenu({ list, choices, position, dispatch, onClose }: RowMenuProps) {
  const active = activeEntry(list);
  const isCollapsed = active ? collapsedState(active) : undefined;
  const inside = isCollapsed === undefined || active?.kind === 'group' ? 'group' : 'fields';
  const streamItems: ContextMenuItem[] = [];
  if (choices) {
    streamItems.push({
      label: 'Packet format...',
      shortcut: choices.needsClock ? undefined : 'P',
      onSelect: choices.pickFormat,
    });
    if (choices.pickClock) {
      streamItems.push({
        label: 'Clock of the stream...',
        shortcut: choices.needsClock ? 'P' : undefined,
        onSelect: choices.pickClock,
      });
    }
  }
  return (
    <ContextMenu
      label="Actions for the selected rows"
      position={position}
      onClose={onClose}
      items={[
        {
          label: 'Group',
          shortcut: 'G',
          disabled: !canGroup(list),
          onSelect: () => dispatch({ type: 'group' }),
        },
        {
          label: 'Ungroup',
          shortcut: 'Shift+G',
          disabled: !hasSelectedGroup(list),
          onSelect: () => dispatch({ type: 'ungroup' }),
        },
        {
          label: 'Insert divider',
          shortcut: 'D',
          onSelect: () => dispatch({ type: 'insertDivider' }),
        },
        {
          label: 'Rename',
          shortcut: 'F2',
          disabled: !isNamed(active),
          onSelect: () => dispatch({ type: 'startRename' }),
        },
        {
          label: `${isCollapsed ? 'Expand' : 'Collapse'} ${inside}`,
          shortcut: 'Enter',
          disabled: isCollapsed === undefined,
          onSelect: () => dispatch({ type: 'collapse' }),
        },
        ...streamItems,
        { label: 'Remove', shortcut: 'Delete', onSelect: () => dispatch({ type: 'remove' }) },
      ]}
    />
  );
}
