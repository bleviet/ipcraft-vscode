import React, { useMemo } from 'react';
import { hasCollapsed } from '../logic/collapseRows';
import type { WaveEntry } from '../logic/rowEntries';
import type { WaveAction } from '../logic/waveKeys';
import { ToolButton, ToolIcon } from './ToolButton';

const NAME_ID = 'wave-name-header';

interface NameHeaderProps {
  entries: readonly WaveEntry[];
  width: number;
  onAction: (action: WaveAction) => void;
}

/** The header of the name column, with the buttons for all groups. */
export function NameHeader({ entries, width, onAction }: NameHeaderProps) {
  const canExpand = useMemo(() => hasCollapsed(entries, true), [entries]);
  const canCollapse = useMemo(() => hasCollapsed(entries, false), [entries]);
  return (
    <span
      role="columnheader"
      aria-labelledby={NAME_ID}
      className="wave-cell wave-name-header"
      style={{ width }}
    >
      <span id={NAME_ID}>Name</span>
      <ToolButton
        title="Expand all"
        disabled={!canExpand}
        onClick={() => onAction({ type: 'collapseAll', isCollapsed: false })}
      >
        <ToolIcon name="expand-all" />
      </ToolButton>
      <ToolButton
        title="Collapse all"
        disabled={!canCollapse}
        onClick={() => onAction({ type: 'collapseAll', isCollapsed: true })}
      >
        <ToolIcon name="collapse-all" />
      </ToolButton>
    </span>
  );
}
