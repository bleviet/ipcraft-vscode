import React, { useSyncExternalStore } from 'react';
import type { FieldRadix } from '../logic/rowEntries';
import type { SelectedRadix } from '../logic/rowList';
import { RADICES } from '../logic/valueFormat';
import type { WaveAction } from '../logic/waveKeys';
import type { WaveView } from '../WaveView';
import { ToolButton, ToolIcon } from './ToolButton';

const RADIX_LABELS: Record<FieldRadix, string> = {
  format: 'Packet format',
  hex: 'Hexadecimal',
  binary: 'Binary',
  unsigned: 'Unsigned',
  signed: 'Signed',
  ascii: 'ASCII',
};

interface WaveToolbarProps {
  toolbarRef: React.Ref<HTMLDivElement>;
  view: WaveView;
  isPanelShown: boolean;
  /** Undefined when neither a signal nor a field is selected. */
  radix: SelectedRadix | undefined;
  /** The active row has a wave, whose changes the cursor can jump to. */
  canJump: boolean;
  canUndo: boolean;
  canRedo: boolean;
  canGroup: boolean;
  canUngroup: boolean;
  onAction: (action: WaveAction) => void;
  onRadixChange: (radix: FieldRadix) => void;
  onSaveLayout: () => void;
  onLoadLayout: () => void;
  onReload: () => void;
}

export function WaveToolbar({
  toolbarRef,
  view,
  isPanelShown,
  radix,
  canJump,
  canUndo,
  canRedo,
  canGroup,
  canUngroup,
  onAction,
  onRadixChange,
  onSaveLayout,
  onLoadLayout,
  onReload,
}: WaveToolbarProps) {
  const { active } = useSyncExternalStore(view.subscribeCursors, view.getCursors);
  const radices: readonly FieldRadix[] = radix?.hasField ? ['format', ...RADICES] : RADICES;
  return (
    <div ref={toolbarRef} role="toolbar" aria-label="Waveform" className="wave-toolbar">
      <ToolButton
        title={`${isPanelShown ? 'Hide' : 'Show'} the signal panel (B)`}
        onClick={() => onAction({ type: 'togglePanel' })}
      >
        <ToolIcon name={isPanelShown ? 'layout-sidebar-left' : 'layout-sidebar-left-off'} />
      </ToolButton>
      <span className="wave-tool-separator" />
      <ToolButton title="Zoom in (I)" onClick={() => onAction({ type: 'zoomIn' })}>
        <ToolIcon name="zoom-in" />
      </ToolButton>
      <ToolButton title="Zoom out (O)" onClick={() => onAction({ type: 'zoomOut' })}>
        <ToolIcon name="zoom-out" />
      </ToolButton>
      <ToolButton title="Show the full time range (A)" onClick={() => onAction({ type: 'fit' })}>
        <ToolIcon name="screen-full" />
      </ToolButton>
      <span className="wave-tool-separator" />
      <ToolButton
        title="Previous change of the selected signal (H or Shift+Tab)"
        disabled={!canJump}
        onClick={() => onAction({ type: 'jump', direction: -1 })}
      >
        <ToolIcon name="arrow-left" />
      </ToolButton>
      <ToolButton
        title="Next change of the selected signal (L or Tab)"
        disabled={!canJump}
        onClick={() => onAction({ type: 'jump', direction: 1 })}
      >
        <ToolIcon name="arrow-right" />
      </ToolButton>
      <span className="wave-tool-separator" />
      {([0, 1] as const).map((cursor) => (
        <ToolButton
          key={cursor}
          title={`Use cursor ${cursor + 1} (${cursor + 1})`}
          pressed={active === cursor}
          onClick={() => onAction({ type: 'activateCursor', cursor })}
        >
          <span className="wave-cursor-badge" data-cursor={cursor + 1}>
            {cursor + 1}
          </span>
        </ToolButton>
      ))}
      <span className="wave-tool-separator" />
      <ToolButton
        title="Undo (Ctrl+Z)"
        disabled={!canUndo}
        onClick={() => onAction({ type: 'undo' })}
      >
        <ToolIcon name="discard" />
      </ToolButton>
      <ToolButton
        title="Redo (Ctrl+Y)"
        disabled={!canRedo}
        onClick={() => onAction({ type: 'redo' })}
      >
        <ToolIcon name="redo" />
      </ToolButton>
      <span className="wave-tool-separator" />
      <ToolButton
        title="Group the selected signals (G)"
        disabled={!canGroup}
        onClick={() => onAction({ type: 'group' })}
      >
        <ToolIcon name="group-by-ref-type" />
      </ToolButton>
      <ToolButton
        title="Ungroup the selected groups (Shift+G)"
        disabled={!canUngroup}
        onClick={() => onAction({ type: 'ungroup' })}
      >
        <ToolIcon name="ungroup-by-ref-type" />
      </ToolButton>
      <ToolButton
        title="Insert a divider above the active row (D)"
        onClick={() => onAction({ type: 'insertDivider' })}
      >
        <ToolIcon name="horizontal-rule" />
      </ToolButton>
      <span className="wave-tool-separator" />
      <select
        className="wave-select"
        aria-label="Radix of the selected signals"
        title="Radix of the selected signals"
        disabled={!radix}
        value={radix?.radix ?? 'hex'}
        onChange={(event) => onRadixChange(event.target.value as FieldRadix)}
      >
        {radix?.radix === 'mixed' && (
          <option value="mixed" disabled>
            Mixed
          </option>
        )}
        {radices.map((name) => (
          <option key={name} value={name}>
            {RADIX_LABELS[name]}
          </option>
        ))}
      </select>
      <span className="wave-tool-separator" />
      <ToolButton
        title="Save the layout (Ctrl+S, to another file with Ctrl+Shift+S)"
        onClick={onSaveLayout}
      >
        <ToolIcon name="save" />
      </ToolButton>
      <ToolButton title="Load a layout" onClick={onLoadLayout}>
        <ToolIcon name="folder-opened" />
      </ToolButton>
      <ToolButton title="Reload (Ctrl+Shift+R)" onClick={onReload}>
        <ToolIcon name="refresh" />
      </ToolButton>
    </div>
  );
}
