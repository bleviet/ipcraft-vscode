import React, { useSyncExternalStore } from 'react';
import type { SelectedRadix } from '../logic/rowRadix';
import type { WaveAction } from '../logic/waveKeys';
import type { WaveView } from '../WaveView';
import { EdgeIcon } from './EdgeIcon';
import { RadixSelect } from './RadixSelect';
import { ToolButton, ToolGroup, ToolIcon } from './ToolButton';

interface WaveToolbarProps {
  toolbarRef: React.Ref<HTMLDivElement>;
  view: WaveView;
  isPanelShown: boolean;
  /** Undefined when neither a signal nor a field is selected. */
  radix: SelectedRadix | undefined;
  /** The active row has a wave, whose changes the cursor can jump to. */
  canJump: boolean;
  /** It also has edges. */
  canJumpToEdge: boolean;
  /** The active row belongs to a stream. */
  canPickFormat: boolean;
  /** Waves have the colors of their clocks. */
  isClockDomainsShown: boolean;
  canUndo: boolean;
  canRedo: boolean;
  canGroup: boolean;
  canUngroup: boolean;
  onAction: (action: WaveAction) => void;
  onSaveLayout: (asNewFile: boolean) => void;
  onLoadLayout: () => void;
  onReload: () => void;
}

const EDGE_TOOLS = [
  { edge: 'rising', direction: -1, title: 'Previous rising edge (Shift+R)' },
  { edge: 'rising', direction: 1, title: 'Next rising edge (R)' },
  { edge: 'falling', direction: -1, title: 'Previous falling edge (Shift+F)' },
  { edge: 'falling', direction: 1, title: 'Next falling edge (F)' },
] as const;

type JumpToolsProps = Pick<WaveToolbarProps, 'canJump' | 'canJumpToEdge' | 'onAction'>;

function JumpTools({ canJump, canJumpToEdge, onAction }: JumpToolsProps) {
  const changeNeeds = canJump ? undefined : 'select a signal with values first';
  return (
    <ToolGroup>
      <ToolButton
        title="Previous change of the selected signal (H or Shift+Tab)"
        needs={changeNeeds}
        onClick={() => onAction({ type: 'jump', direction: -1 })}
      >
        <ToolIcon name="arrow-left" />
      </ToolButton>
      <ToolButton
        title="Next change of the selected signal (L or Tab)"
        needs={changeNeeds}
        onClick={() => onAction({ type: 'jump', direction: 1 })}
      >
        <ToolIcon name="arrow-right" />
      </ToolButton>
      {EDGE_TOOLS.map(({ edge, direction, title }) => (
        <ToolButton
          key={title}
          title={title}
          needs={canJumpToEdge ? undefined : 'select a signal of one bit first'}
          onClick={() => onAction({ type: 'jumpToEdge', edge, direction })}
        >
          <EdgeIcon edge={edge} direction={direction} />
        </ToolButton>
      ))}
    </ToolGroup>
  );
}

export function WaveToolbar({
  toolbarRef,
  view,
  isPanelShown,
  radix,
  canJump,
  canJumpToEdge,
  canPickFormat,
  isClockDomainsShown,
  canUndo,
  canRedo,
  canGroup,
  canUngroup,
  onAction,
  onSaveLayout,
  onLoadLayout,
  onReload,
}: WaveToolbarProps) {
  const { active } = useSyncExternalStore(view.subscribeCursors, view.getCursors);
  return (
    <div ref={toolbarRef} role="toolbar" aria-label="Waveform" className="wave-toolbar">
      <ToolGroup>
        <ToolButton
          title={`${isPanelShown ? 'Hide' : 'Show'} the signal panel (B)`}
          onClick={() => onAction({ type: 'togglePanel' })}
        >
          <ToolIcon name={isPanelShown ? 'layout-sidebar-left' : 'layout-sidebar-left-off'} />
        </ToolButton>
      </ToolGroup>
      <ToolGroup>
        <ToolButton title="Zoom in (I)" onClick={() => onAction({ type: 'zoomIn' })}>
          <ToolIcon name="zoom-in" />
        </ToolButton>
        <ToolButton title="Zoom out (O)" onClick={() => onAction({ type: 'zoomOut' })}>
          <ToolIcon name="zoom-out" />
        </ToolButton>
        <ToolButton
          title="Zoom in at the cursor (C)"
          onClick={() => onAction({ type: 'zoomInAtCursor' })}
        >
          <ToolIcon name="target" />
        </ToolButton>
        <ToolButton title="Show the full time range (A)" onClick={() => onAction({ type: 'fit' })}>
          <ToolIcon name="screen-full" />
        </ToolButton>
      </ToolGroup>
      <JumpTools canJump={canJump} canJumpToEdge={canJumpToEdge} onAction={onAction} />
      <ToolGroup>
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
      </ToolGroup>
      <ToolGroup>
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
      </ToolGroup>
      <ToolGroup>
        <ToolButton
          title="Group the selected signals (G)"
          needs={canGroup ? undefined : 'select a signal first'}
          onClick={() => onAction({ type: 'group' })}
        >
          <ToolIcon name="group-by-ref-type" />
        </ToolButton>
        <ToolButton
          title="Ungroup the selected groups (Shift+G)"
          needs={canUngroup ? undefined : 'select a group first'}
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
      </ToolGroup>
      <ToolGroup>
        <RadixSelect
          radix={radix}
          onChange={(next) => onAction({ type: 'setRadix', radix: next })}
        />
        <ToolButton
          title="Packet format (P)"
          needs={canPickFormat ? undefined : 'select a signal of a stream first'}
          onClick={() => onAction({ type: 'pickPacketFormat' })}
        >
          <ToolIcon name="symbol-structure" />
        </ToolButton>
        <ToolButton
          title="Colors by clock domain (Shift+C)"
          pressed={isClockDomainsShown}
          onClick={() => onAction({ type: 'toggleClockDomains' })}
        >
          <ToolIcon name="watch" />
        </ToolButton>
      </ToolGroup>
      <ToolGroup>
        <ToolButton title="Save the layout (Ctrl+S)" onClick={() => onSaveLayout(false)}>
          <ToolIcon name="save" />
        </ToolButton>
        <ToolButton
          title="Save the layout to another file (Ctrl+Shift+S)"
          onClick={() => onSaveLayout(true)}
        >
          <ToolIcon name="save-as" />
        </ToolButton>
        <ToolButton title="Load a layout" onClick={onLoadLayout}>
          <ToolIcon name="folder-opened" />
        </ToolButton>
        <ToolButton title="Reload (Ctrl+Shift+R)" onClick={onReload}>
          <ToolIcon name="refresh" />
        </ToolButton>
      </ToolGroup>
      <ToolGroup>
        <ToolButton title="Keys and mouse (?)" onClick={() => onAction({ type: 'showKeys' })}>
          <ToolIcon name="question" />
        </ToolButton>
      </ToolGroup>
    </div>
  );
}
