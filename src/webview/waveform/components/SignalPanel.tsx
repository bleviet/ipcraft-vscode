import React, { useCallback, useMemo, useState } from 'react';
import type { MenuPosition } from '../../shared/hooks/useClampedMenuPosition';
import type { DraggedSignals, PressSignals } from '../hooks/useWaveDrag';
import type { WaveEntry } from '../logic/rowEntries';
import {
  activateKey,
  clickKey,
  EMPTY_SELECTION,
  hideKeys,
  keepKeys,
  moveActive,
  selectAll,
  selectOnly,
  type Selection,
  type SelectModifiers,
} from '../logic/selection';
import { createShownMarks } from '../logic/shownSignals';
import { createSignalSearch } from '../logic/signalSearch';
import {
  allVars,
  flattenTree,
  isScopeKey,
  nodeKey,
  nodeName,
  rootScopes,
  varsOfSelection,
  type SignalTree as SignalTreeModel,
  type TreeNode,
} from '../logic/signalTree';
import { treeKeyResult } from '../logic/treeKeys';
import { isMenuKey, isSelectAll, waveKeyAction } from '../logic/waveKeys';
import { ContextMenu, menuPositionOf, type ContextMenuItem } from './ContextMenu';
import { SignalTree, TREE_ID, treeRowId } from './SignalTree';

const countText = (count: number): string => `${count} ${count === 1 ? 'signal' : 'signals'}`;

interface SignalPanelProps {
  tree: SignalTreeModel;
  searchRef: React.Ref<HTMLInputElement>;
  width: number;
  /** What is in the waves; null while the panel is hidden. */
  waveEntries: readonly WaveEntry[] | null;
  onAdd: (varIndices: number[]) => void;
  /** A button went down on an entry, which can be the start of a drag. */
  onPressEntry: PressSignals;
  /** Escape in the empty search box. */
  onLeave: () => void;
  onHide: () => void;
}

/** The search box and the signal tree, which turns into a flat list of matches while searching. */
export function SignalPanel({
  tree,
  searchRef,
  width,
  waveEntries,
  onAdd,
  onPressEntry,
  onLeave,
  onHide,
}: SignalPanelProps) {
  const { hierarchy } = tree;
  const [query, setQuery] = useState('');
  const [expanded, setExpanded] = useState<ReadonlySet<number>>(() => new Set(rootScopes(tree)));
  /** Null until the user selects something in the current list. */
  const [ownSelection, setSelection] = useState<Selection | null>(null);
  const [menu, setMenu] = useState<MenuPosition | null>(null);
  const isSearching = query.trim() !== '';

  const findSignals = useMemo(() => createSignalSearch(hierarchy), [hierarchy]);
  const { nodes, isFuzzy } = useMemo(
    () =>
      isSearching ? findSignals(query) : { nodes: flattenTree(tree, expanded), isFuzzy: false },
    [isSearching, findSignals, query, tree, expanded]
  );
  const keys = useMemo(() => nodes.map(nodeKey), [nodes]);
  const [shownTree, setShownTree] = useState(tree);
  if (shownTree !== tree) {
    // During rendering: a run without some of the selected entries does not list them.
    setShownTree(tree);
    setSelection((previous) => previous && keepKeys(previous, new Set(keys)));
  }
  const selection = useMemo(() => {
    // The best match is selected at once, so typing and Enter add a signal.
    const best = isSearching && keys.length > 0 ? selectOnly(keys[0]) : EMPTY_SELECTION;
    return ownSelection ?? best;
  }, [ownSelection, isSearching, keys]);
  const active = selection.active === null ? -1 : keys.indexOf(selection.active);

  const marksOf = useMemo(() => createShownMarks(tree), [tree]);
  const markOf = useMemo(() => waveEntries && marksOf(waveEntries), [marksOf, waveEntries]);

  const toggle = (scope: number): void => {
    const next = new Set(expanded);
    if (next.delete(scope)) {
      const shown = new Set(flattenTree(tree, next).map(nodeKey));
      const header = nodeKey({ kind: 'scope', index: scope });
      setSelection(
        (previous) => previous && hideKeys(previous, (key) => (shown.has(key) ? key : header))
      );
    } else {
      next.add(scope);
    }
    setExpanded(next);
  };

  const search = (next: string): void => {
    setQuery(next);
    setSelection(null);
  };

  const addSelection = (withBelow = false): void =>
    onAdd(varsOfSelection(tree, selection.keys, withBelow));
  const addAll = (): void =>
    onAdd(isSearching ? varsOfSelection(tree, new Set(keys)) : allVars(tree));

  /** Selects an entry that is dragged, as a click does, unless it goes with the others. */
  const dragSelection = (node: TreeNode, modifiers: SelectModifiers): DraggedSignals | null => {
    const key = nodeKey(node);
    const isSelected = selection.keys.has(key);
    const dragged = isSelected ? selection : clickKey(selection, keys, key, modifiers);
    if (!isSelected) {
      setSelection(dragged);
    }
    const varIndices = varsOfSelection(tree, dragged.keys);
    const { length: count } = varIndices;
    const label = dragged.keys.size === 1 ? nodeName(hierarchy, node) : countText(count);
    return count > 0 ? { varIndices, label } : null;
  };

  const onListKey = (event: React.KeyboardEvent): void => {
    if (event.ctrlKey || event.metaKey || event.altKey || event.nativeEvent.isComposing) {
      return;
    }
    const result = treeKeyResult(event.key, nodes, active, expanded);
    if (!result) {
      if (event.key === ' ') {
        // The browser would scroll the list.
        event.preventDefault();
      }
      return;
    }
    event.preventDefault();
    if (result.type === 'move') {
      setSelection(moveActive(selection, keys, result.direction, event.shiftKey));
    } else if (result.type === 'activate') {
      setSelection(selectOnly(keys[result.index]));
    } else if (result.type === 'toggle') {
      toggle(result.scope);
    } else {
      addSelection(event.shiftKey);
    }
  };

  const onTreeKey = (event: React.KeyboardEvent<HTMLElement>): void => {
    if (isSelectAll(event)) {
      event.preventDefault();
      setSelection(selectAll(selection, keys));
    } else if (isMenuKey(event)) {
      event.preventDefault();
      if (active !== -1) {
        setMenu(menuPositionOf(event.currentTarget));
      }
    } else if (waveKeyAction(event, undefined)?.type === 'togglePanel') {
      event.preventDefault();
      onHide();
    } else {
      onListKey(event);
    }
  };

  const onSearchKey = (event: React.KeyboardEvent): void => {
    if (event.key === 'Escape') {
      event.preventDefault();
      if (query === '') {
        onLeave();
      } else {
        search('');
      }
    } else if (['ArrowUp', 'ArrowDown', 'Enter'].includes(event.key)) {
      // The caret keeps left and right; these keys act on the list without leaving the box.
      onListKey(event);
    }
  };

  const closeMenu = useCallback(() => setMenu(null), []);

  const menuItems = (): ContextMenuItem[] => {
    const items = [{ label: 'Add selected', shortcut: 'Enter', onSelect: () => addSelection() }];
    if ([...selection.keys].some(isScopeKey)) {
      items.push({
        label: 'Add selected and everything below',
        shortcut: 'Shift+Enter',
        onSelect: () => addSelection(true),
      });
    }
    return items;
  };

  return (
    <div className="wave-side" style={{ width }}>
      <div className="wave-search">
        <input
          ref={searchRef}
          type="text"
          role="combobox"
          aria-label="Search signals"
          aria-haspopup="tree"
          aria-expanded={true}
          aria-controls={TREE_ID}
          aria-activedescendant={active === -1 ? undefined : treeRowId(nodes[active])}
          className="wave-input"
          placeholder="Search signals (Ctrl+F)"
          title="Terms separated by spaces match the full path in order"
          spellCheck={false}
          value={query}
          onChange={(event) => search(event.target.value)}
          onKeyDown={onSearchKey}
        />
      </div>
      <div className="wave-side-actions">
        <button
          type="button"
          className="wave-button"
          title="Add the selected signals (Enter)"
          disabled={selection.keys.size === 0}
          onMouseDown={(event) => event.preventDefault()}
          onClick={() => addSelection()}
        >
          Add selected
        </button>
        <button
          type="button"
          className="wave-button"
          disabled={nodes.length === 0}
          onMouseDown={(event) => event.preventDefault()}
          onClick={addAll}
        >
          {isSearching ? 'Add all results' : 'Add all signals'}
        </button>
      </div>
      {/* Always there: assistive technology reads what changes in it. */}
      <p role="status" className="wave-fuzzy-note wave-muted">
        {isFuzzy && 'No exact match. These are similar:'}
      </p>
      <SignalTree
        hierarchy={hierarchy}
        nodes={nodes}
        active={active}
        isSelected={(node) => selection.keys.has(nodeKey(node))}
        expanded={expanded}
        showPaths={isSearching}
        markOf={markOf}
        onSelect={(node, modifiers) =>
          setSelection(clickKey(selection, keys, nodeKey(node), modifiers))
        }
        onPress={(event, node) => {
          const { shiftKey, ctrlKey, metaKey } = event;
          onPressEntry(event, () => dragSelection(node, { shiftKey, ctrlKey, metaKey }));
        }}
        onToggle={toggle}
        onAdd={(node) => {
          // The clicks of a double-click with Ctrl select the entry and deselect it again.
          const withNode = new Set(selection.keys).add(nodeKey(node));
          setSelection({ ...selection, keys: withNode });
          onAdd(varsOfSelection(tree, withNode));
        }}
        onMenu={(node, position) => {
          setSelection(activateKey(selection, nodeKey(node)));
          setMenu(position);
        }}
        onKeyDown={onTreeKey}
      />
      {nodes.length === 0 && (
        <p className="wave-side-note wave-muted">
          {isSearching ? 'No signals match.' : 'This file has no signals.'}
        </p>
      )}
      {menu && (
        <ContextMenu
          label="Actions for the selected entries"
          position={menu}
          items={menuItems()}
          onClose={closeMenu}
        />
      )}
    </div>
  );
}
