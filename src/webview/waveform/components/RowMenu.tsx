import React from 'react';
import type { MenuPosition } from '../../shared/hooks/useClampedMenuPosition';
import type { StreamChoices } from '../hooks/usePacketStreams';
import { collapsibleEntries, hasCollapsed, nextCollapsed } from '../logic/collapseRows';
import { entriesInSelection } from '../logic/entryTree';
import { isSignal } from '../logic/rowEntries';
import {
  activeEntry,
  canGroup,
  hasSelectedGroup,
  isNamed,
  type RowList,
  type RowListAction,
} from '../logic/rowList';
import { colorItems } from './colorMenu';
import { ContextMenu, type ContextMenuItem } from './ContextMenu';

interface RowMenuProps {
  list: RowList;
  /** For the stream of the active row; null without one. */
  choices: StreamChoices | null;
  /** Shows the clocks to choose from; absent while there are none. */
  onPickClock?: () => void;
  position: MenuPosition;
  dispatch: (action: RowListAction) => void;
  onClose: () => void;
}

/** The context menu of the rows. It acts on the selection. */
export function RowMenu({ list, choices, onPickClock, position, dispatch, onClose }: RowMenuProps) {
  const active = activeEntry(list);
  const targets = collapsibleEntries(list.entries, list.selection.keys);
  const [first = active] = targets;
  const isOneOfFields = first?.kind === 'signal' || first?.kind === 'field';
  const inside =
    targets.length > 1 ? 'selected' : targets.length > 0 && isOneOfFields ? 'fields' : 'group';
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
  const clockItems: ContextMenuItem[] = onPickClock
    ? [
        {
          label: 'Clock domain...',
          disabled: !entriesInSelection(list.entries, list.selection.keys, isSignal).length,
          onSelect: onPickClock,
        },
      ]
    : [];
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
          label: `${targets.length === 0 || nextCollapsed(targets) ? 'Collapse' : 'Expand'} ${inside}`,
          shortcut: 'Enter',
          disabled: targets.length === 0,
          onSelect: () => dispatch({ type: 'collapse' }),
        },
        {
          label: 'Expand all',
          disabled: !hasCollapsed(list.entries, true),
          onSelect: () => dispatch({ type: 'collapseAll', isCollapsed: false }),
        },
        {
          label: 'Collapse all',
          disabled: !hasCollapsed(list.entries, false),
          onSelect: () => dispatch({ type: 'collapseAll', isCollapsed: true }),
        },
        ...colorItems(list, dispatch),
        ...clockItems,
        ...streamItems,
        { label: 'Remove', shortcut: 'Delete', onSelect: () => dispatch({ type: 'remove' }) },
      ]}
    />
  );
}
