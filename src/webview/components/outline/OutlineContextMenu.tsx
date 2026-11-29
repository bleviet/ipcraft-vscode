import React, { useEffect } from 'react';
import { useClampedMenuPosition } from '../../shared/hooks/useClampedMenuPosition';

/** Where the menu opened and which row it belongs to. */
export interface OutlineContextMenuTarget {
  x: number;
  y: number;
  blockIndex: number;
  /** Absent for an address block (or, with `parentRegIndex`, an array element). */
  regIndex?: number;
  /** Index of the enclosing register array when the row sits inside one. */
  parentRegIndex?: number;
}

/** The selector entries of a top-level register array row; absent for every other row. */
export interface ArraySelectorMenuEntries {
  /** The array's current `REGISTER.FIELD`, undefined while it is address-indexed. */
  selector: string | undefined;
  /** Whether any field of the block could serve as the selector (see `selectorCandidates`). */
  hasCandidates: boolean;
  /** Opens the selector picker; the menu closes itself afterwards. */
  onChoose: () => void;
  /** Makes the array address-indexed again; the menu closes itself afterwards. */
  onRemove: () => void;
}

interface OutlineContextMenuProps {
  target: OutlineContextMenuTarget;
  arraySelector?: ArraySelectorMenuEntries;
  onRegisterAction?: (
    blockIndex: number,
    regIndex: number | undefined,
    action: 'insertBefore' | 'insertAfter' | 'delete',
    kind?: 'register' | 'flat-array' | 'array',
    parentRegIndex?: number
  ) => void;
  onBlockAction?: (
    blockIndex: number,
    action: 'insertBefore' | 'insertAfter' | 'delete',
    kind?: 'block' | 'ram'
  ) => void;
  onClose: () => void;
}

const NO_CANDIDATES_HINT =
  'No read-write field in a plain register of this block is wide enough for count - 1.';

const SectionHeader = ({ children }: { children: React.ReactNode }) => (
  <div className="px-3 py-1 text-xs font-semibold vscode-muted bg-[var(--vscode-editorWidget-background)] uppercase tracking-wider">
    {children}
  </div>
);

interface MenuItemProps {
  icon: string;
  label: string;
  onClick: () => void;
  /** Tighter row used by the insert entries. */
  compact?: boolean;
  danger?: boolean;
  disabled?: boolean;
  title?: string;
}

const MenuItem = ({ icon, label, onClick, compact, danger, disabled, title }: MenuItemProps) => (
  <button
    className={`w-full text-left px-4 ${compact ? 'py-1.5' : 'py-2'} flex items-center gap-2 transition-colors ${
      disabled
        ? 'opacity-50 cursor-not-allowed'
        : 'cursor-pointer hover:bg-[var(--vscode-list-hoverBackground)]'
    }`}
    style={danger ? { color: 'var(--vscode-errorForeground)' } : undefined}
    onClick={onClick}
    disabled={disabled}
    title={title}
  >
    <span className={`codicon codicon-${icon} text-xs`} />
    {label}
  </button>
);

/**
 * The Outline's context menu, shared by right-click and the kebab button. Its entries depend on the
 * row: an address block, a register or register array, an element of an array, or a register
 * inside one. It reports through the typed actions and closes itself after every choice.
 */
const OutlineContextMenu = ({
  target,
  arraySelector,
  onRegisterAction,
  onBlockAction,
  onClose,
}: OutlineContextMenuProps) => {
  const { menuRef, adjusted } = useClampedMenuPosition({ x: target.x, y: target.y });

  useEffect(() => {
    const handlePointerDown = (e: PointerEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) {
        onClose();
      }
    };
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        onClose();
      }
    };
    document.addEventListener('pointerdown', handlePointerDown);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('pointerdown', handlePointerDown);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [menuRef, onClose]);

  const { blockIndex, regIndex, parentRegIndex } = target;

  const registerItem = (
    icon: string,
    label: string,
    action: 'insertBefore' | 'insertAfter',
    kind: 'register' | 'flat-array' | 'array'
  ) => (
    <MenuItem
      compact
      icon={icon}
      label={label}
      onClick={() => {
        if (parentRegIndex === undefined) {
          onRegisterAction?.(blockIndex, regIndex, action, kind);
        } else {
          onRegisterAction?.(blockIndex, regIndex, action, kind, parentRegIndex);
        }
        onClose();
      }}
    />
  );

  const blockItem = (
    icon: string,
    label: string,
    action: 'insertBefore' | 'insertAfter',
    kind: 'block' | 'ram'
  ) => (
    <MenuItem
      compact
      icon={icon}
      label={label}
      onClick={() => {
        onBlockAction?.(blockIndex, action, kind);
        onClose();
      }}
    />
  );

  let entries: React.ReactNode;
  if (parentRegIndex !== undefined) {
    // Inside a register array or flat array context
    entries =
      regIndex === undefined ? (
        // Array element node context menu: only allow to insert register
        <MenuItem
          icon="symbol-field"
          label="Insert Register"
          onClick={() => {
            onRegisterAction?.(blockIndex, undefined, 'insertAfter', 'register', parentRegIndex);
            onClose();
          }}
        />
      ) : (
        // Child register node context menu: only allow to insert register (above/below) and delete
        <>
          <SectionHeader>Insert Above</SectionHeader>
          {registerItem('symbol-field', 'Register', 'insertBefore', 'register')}

          <div className="border-t vscode-border my-1" />

          <SectionHeader>Insert Below</SectionHeader>
          {registerItem('symbol-field', 'Register', 'insertAfter', 'register')}

          <div className="border-t vscode-border my-0.5" />

          <MenuItem
            danger
            icon="trash"
            label="Delete"
            onClick={() => {
              onRegisterAction?.(blockIndex, regIndex, 'delete', undefined, parentRegIndex);
              onClose();
            }}
          />
        </>
      );
  } else if (regIndex === undefined) {
    // Address Block context menu
    entries = (
      <>
        <SectionHeader>Insert Above</SectionHeader>
        {blockItem('package', 'Address Block', 'insertBefore', 'block')}
        {blockItem('database', 'RAM', 'insertBefore', 'ram')}

        <div className="border-t vscode-border my-1" />

        <SectionHeader>Insert Below</SectionHeader>
        {blockItem('package', 'Address Block', 'insertAfter', 'block')}
        {blockItem('database', 'RAM', 'insertAfter', 'ram')}

        <div className="border-t vscode-border my-0.5" />

        <MenuItem
          danger
          icon="trash"
          label="Delete"
          onClick={() => {
            onBlockAction?.(blockIndex, 'delete');
            onClose();
          }}
        />
      </>
    );
  } else {
    // Register/RegisterArray context menu
    entries = (
      <>
        <SectionHeader>Insert Above</SectionHeader>
        {registerItem('symbol-field', 'Register', 'insertBefore', 'register')}
        {registerItem('symbol-array', 'Flat Array', 'insertBefore', 'flat-array')}
        {registerItem('symbol-struct', 'Nested Array', 'insertBefore', 'array')}

        <div className="border-t vscode-border my-1" />

        <SectionHeader>Insert Below</SectionHeader>
        {registerItem('symbol-field', 'Register', 'insertAfter', 'register')}
        {registerItem('symbol-array', 'Flat Array', 'insertAfter', 'flat-array')}
        {registerItem('symbol-struct', 'Nested Array', 'insertAfter', 'array')}

        <div className="border-t vscode-border my-0.5" />

        {arraySelector && (
          <>
            <MenuItem
              compact
              icon="list-selection"
              label={arraySelector.selector ? 'Change Selector...' : 'Set Selector...'}
              disabled={!arraySelector.selector && !arraySelector.hasCandidates}
              title={
                !arraySelector.selector && !arraySelector.hasCandidates
                  ? NO_CANDIDATES_HINT
                  : undefined
              }
              onClick={() => {
                arraySelector.onChoose();
                onClose();
              }}
            />
            {!arraySelector.selector && !arraySelector.hasCandidates && (
              <div className="px-4 pb-1 text-xs vscode-muted max-w-[260px]">
                {NO_CANDIDATES_HINT}
              </div>
            )}
            {arraySelector.selector && (
              <MenuItem
                compact
                icon="close"
                label="Remove Selector"
                onClick={() => {
                  arraySelector.onRemove();
                  onClose();
                }}
              />
            )}

            <div className="border-t vscode-border my-0.5" />
          </>
        )}

        <MenuItem
          danger
          icon="trash"
          label="Delete"
          onClick={() => {
            onRegisterAction?.(blockIndex, regIndex, 'delete');
            onClose();
          }}
        />
      </>
    );
  }

  return (
    <div
      ref={menuRef}
      className="fixed z-[200] min-w-[160px] rounded-lg shadow-xl border vscode-border vscode-surface overflow-hidden text-sm py-1"
      style={{ left: adjusted?.x, top: adjusted?.y }}
      onPointerDown={(e) => e.stopPropagation()}
    >
      {entries}
    </div>
  );
};

export default OutlineContextMenu;
