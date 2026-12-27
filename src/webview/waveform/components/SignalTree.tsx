import React, { useLayoutEffect, useRef } from 'react';
import type { WaveHierarchy } from '../../../shared/messages/waveform';
import type { MenuPosition } from '../../shared/hooks/useClampedMenuPosition';
import { useVisibleRows } from '../hooks/useVisibleRows';
import { scrollToRow, TREE_ROW_HEIGHT } from '../logic/rowGeometry';
import type { SelectModifiers } from '../logic/selection';
import type { MarkOf, ShownMark } from '../logic/shownSignals';
import { scopePath, type TreeNode } from '../logic/signalTree';
import { ScopePath } from './ScopePath';

export const TREE_ID = 'wave-signal-tree';

/** DOM id of the active row, for `aria-activedescendant`. */
export function treeRowId(node: TreeNode): string {
  return `wave-tree-${node.kind}-${node.index}`;
}

const INDENT = 12;

interface TreeRowProps {
  hierarchy: WaveHierarchy;
  node: TreeNode;
  top: number;
  isActive: boolean;
  isSelected: boolean;
  isExpanded: boolean;
  /** Show the path beside the name, for search results. */
  showPath: boolean;
  mark: ShownMark | undefined;
  onSelect: (modifiers: SelectModifiers) => void;
  onPress: (event: React.PointerEvent) => void;
  onToggle: () => void;
  onAdd: () => void;
  onMenu: (position: MenuPosition) => void;
}

function TreeRow({
  hierarchy,
  node,
  top,
  isActive,
  isSelected,
  isExpanded,
  showPath,
  mark,
  onSelect,
  onPress,
  onToggle,
  onAdd,
  onMenu,
}: TreeRowProps) {
  const isScope = node.kind === 'scope';
  const variable = isScope ? undefined : hierarchy.vars[node.index];
  const name = variable?.name ?? hierarchy.scopes[node.index].name;
  const path = variable && showPath ? scopePath(hierarchy, variable.scope) : '';
  const fullName = path ? `${path}.${name}` : name;
  return (
    <div
      id={treeRowId(node)}
      role="treeitem"
      aria-level={node.depth + 1}
      aria-selected={isSelected}
      aria-expanded={isScope ? isExpanded : undefined}
      data-active={isActive}
      data-shown={mark && (mark.isAll ? 'all' : 'some')}
      className="wave-tree-row"
      style={{ top, height: TREE_ROW_HEIGHT, paddingLeft: 4 + node.depth * INDENT }}
      title={mark ? `${fullName}\n${mark.text}` : fullName}
      onPointerDown={onPress}
      onClick={(event) => {
        const { shiftKey, ctrlKey, metaKey } = event;
        onSelect({ shiftKey, ctrlKey, metaKey });
      }}
      onDoubleClick={onAdd}
      onContextMenu={(event) => {
        onMenu({ x: event.clientX, y: event.clientY });
      }}
    >
      {isScope ? (
        <span
          aria-hidden="true"
          className="wave-tree-twistie"
          // The row drags, selects and adds.
          onPointerDown={(event) => event.stopPropagation()}
          onClick={(event) => {
            event.stopPropagation();
            onToggle();
          }}
          onDoubleClick={(event) => event.stopPropagation()}
        >
          <span className={`codicon codicon-chevron-${isExpanded ? 'down' : 'right'}`} />
        </span>
      ) : (
        <span className="wave-tree-twistie" />
      )}
      <span className="wave-tree-name">
        {name}
        {variable?.range && <span className="wave-muted">{variable.range}</span>}
      </span>
      {path && <ScopePath path={path} />}
      {mark && (
        <span
          role="img"
          aria-label={mark.text}
          className={`wave-tree-mark codicon codicon-${mark.isAll ? 'check' : 'circle-small-filled'}`}
        />
      )}
    </div>
  );
}

interface SignalTreeProps {
  hierarchy: WaveHierarchy;
  nodes: TreeNode[];
  /** Index of the active node; -1 when none is. */
  active: number;
  isSelected: (node: TreeNode) => boolean;
  expanded: ReadonlySet<number>;
  showPaths: boolean;
  markOf: MarkOf | null;
  onSelect: (node: TreeNode, modifiers: SelectModifiers) => void;
  /** A button went down on a node. */
  onPress: (event: React.PointerEvent, node: TreeNode) => void;
  onToggle: (scope: number) => void;
  /** Adds the selection and the node. */
  onAdd: (node: TreeNode) => void;
  onMenu: (node: TreeNode, position: MenuPosition) => void;
  onKeyDown: (event: React.KeyboardEvent<HTMLElement>) => void;
}

/** The list of scopes and variables. Only the rows in view are rendered. */
export function SignalTree({
  hierarchy,
  nodes,
  active,
  isSelected,
  expanded,
  showPaths,
  markOf,
  onSelect,
  onPress,
  onToggle,
  onAdd,
  onMenu,
  onKeyDown,
}: SignalTreeProps) {
  const scrollerRef = useRef<HTMLDivElement>(null);
  const { first, end } = useVisibleRows(scrollerRef, TREE_ROW_HEIGHT, nodes.length);
  /** Set by a click on an arrow, which can move the active row: the tree stays at the pointer. */
  const keepsPlaceRef = useRef(false);
  const shownHierarchy = useRef(hierarchy);

  useLayoutEffect(() => {
    const scroller = scrollerRef.current;
    // Nor does another run of the file move it.
    const keepsPlace = keepsPlaceRef.current || shownHierarchy.current !== hierarchy;
    keepsPlaceRef.current = false;
    shownHierarchy.current = hierarchy;
    if (scroller && active !== -1 && !keepsPlace) {
      scroller.scrollTop = scrollToRow(
        active,
        scroller.scrollTop,
        scroller.clientHeight,
        TREE_ROW_HEIGHT
      );
    }
    // Also when the rows change: another search can keep the index of the active row.
  }, [active, nodes]);

  return (
    <div
      ref={scrollerRef}
      id={TREE_ID}
      role="tree"
      aria-label="Signals"
      aria-multiselectable={true}
      aria-activedescendant={active >= first && active < end ? treeRowId(nodes[active]) : undefined}
      tabIndex={0}
      className="wave-tree"
      onKeyDown={onKeyDown}
    >
      <div role="none" style={{ height: nodes.length * TREE_ROW_HEIGHT }}>
        {nodes.slice(first, end).map((node, offset) => (
          <TreeRow
            key={treeRowId(node)}
            hierarchy={hierarchy}
            node={node}
            top={(first + offset) * TREE_ROW_HEIGHT}
            isActive={first + offset === active}
            isSelected={isSelected(node)}
            isExpanded={node.kind === 'scope' && expanded.has(node.index)}
            showPath={showPaths}
            mark={markOf?.(node)}
            onSelect={(modifiers) => onSelect(node, modifiers)}
            onPress={(event) => onPress(event, node)}
            onToggle={() => {
              keepsPlaceRef.current = true;
              onToggle(node.index);
            }}
            onAdd={() => onAdd(node)}
            onMenu={(position) => onMenu(node, position)}
          />
        ))}
      </div>
    </div>
  );
}
