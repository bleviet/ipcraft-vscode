import React from 'react';
import type { MenuPosition } from '../../shared/hooks/useClampedMenuPosition';
import { EMPTY_ROW_LIST, type RowList } from '../logic/rowList';
import type { WaveAction } from '../logic/waveKeys';
import type { WavePoint } from '../logic/wavePoint';
import { colorItems } from './colorMenu';
import { ContextMenu, type ContextMenuItem } from './ContextMenu';

interface WavesMenuProps {
  position: MenuPosition;
  /** What was under the pointer when the menu opened. */
  point: WavePoint;
  /** Its selection has the row of the point. */
  list: RowList;
  onAction: (action: WaveAction) => void;
  onClose: () => void;
}

/** The context menu of the waves. It acts at the place of the press; colors are for the selection. */
export function WavesMenu({ position, point, list, onAction, onClose }: WavesMenuProps) {
  const { x, time, row } = point;
  const item = (label: string, action: WaveAction, shortcut?: string): ContextMenuItem => ({
    label,
    shortcut,
    onSelect: () => onAction(action),
  });
  return (
    <ContextMenu
      label="Actions for the waves"
      position={position}
      onClose={onClose}
      items={[
        item('Place cursor 1 here', { type: 'placeCursor', cursor: 0, time }),
        item('Place cursor 2 here', { type: 'placeCursor', cursor: 1, time }),
        item('Zoom in here', { type: 'zoomIn', x }),
        item('Zoom out here', { type: 'zoomOut', x }),
        item('Zoom in at the cursor', { type: 'zoomInAtCursor' }, 'C'),
        item('Show the full time range', { type: 'fit' }, 'A'),
        ...colorItems(row === null ? EMPTY_ROW_LIST : list, onAction),
      ]}
    />
  );
}
