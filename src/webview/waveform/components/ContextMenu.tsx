import React, { useEffect, useId, useLayoutEffect, useState } from 'react';
import {
  useClampedMenuPosition,
  type MenuPosition,
} from '../../shared/hooks/useClampedMenuPosition';
import { historyKeyAction } from '../logic/waveKeys';

export interface ContextMenuItem {
  label: string;
  /** The key that does the same without the menu. */
  shortcut?: string;
  disabled?: boolean;
  onSelect: () => void;
}

/** Where a menu opened by a key belongs: below the active row of a tree. */
export function menuPositionOf(container: HTMLElement): MenuPosition {
  const activeId = container.getAttribute('aria-activedescendant');
  const row = activeId === null ? null : document.getElementById(activeId);
  const { left, top, bottom } = (row ?? container).getBoundingClientRect();
  return { x: left + 24, y: row ? bottom : top };
}

interface ContextMenuProps {
  label: string;
  /** Client position of the pointer or the row. */
  position: MenuPosition;
  items: ContextMenuItem[];
  onClose: () => void;
}

/**
 * A menu that works by keyboard: arrows, Home and End move, Enter or Space selects. Escape, a
 * press or scrolling outside and the loss of the focus close it. The focus then returns to
 * where it was, unless the selected action takes it.
 */
export function ContextMenu({ label, position, items, onClose }: ContextMenuProps) {
  const { menuRef, adjusted } = useClampedMenuPosition(position);
  const [active, setActive] = useState(() => items.findIndex((item) => !item.disabled));
  const idPrefix = useId();
  const itemId = (index: number): string => `${idPrefix}-${index}`;

  // A layout effect returns the focus before a new input of the selected action takes it.
  useLayoutEffect(() => {
    const previous = document.activeElement;
    menuRef.current?.focus({ preventScroll: true });
    return () => {
      if (previous instanceof HTMLElement) {
        previous.focus({ preventScroll: true });
      }
    };
  }, [menuRef]);

  useEffect(() => {
    const closeOutside = (event: Event): void => {
      if (!(event.target instanceof Node && menuRef.current?.contains(event.target))) {
        onClose();
      }
    };
    document.addEventListener('pointerdown', closeOutside, true);
    document.addEventListener('wheel', closeOutside, true);
    return () => {
      document.removeEventListener('pointerdown', closeOutside, true);
      document.removeEventListener('wheel', closeOutside, true);
    };
  }, [menuRef, onClose]);

  const select = (item: ContextMenuItem | undefined): void => {
    if (item && !item.disabled) {
      onClose();
      item.onSelect();
    }
  };

  const onKeyDown = (event: React.KeyboardEvent): void => {
    const enabled = [...items.keys()].filter((index) => !items[index].disabled);
    const at = enabled.indexOf(active);
    const next: Record<string, number> = {
      ArrowDown: (at + 1) % enabled.length,
      ArrowUp: (at - 1 + enabled.length) % enabled.length,
      Home: 0,
      End: enabled.length - 1,
    };
    // The keys of the menu are no commands of the list below it.
    event.stopPropagation();
    if (historyKeyAction(event)) {
      // The browser would undo what was typed in the search box.
      event.preventDefault();
    } else if (event.key === 'Escape' || event.key === 'Tab') {
      event.preventDefault();
      onClose();
    } else if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault();
      select(items[active]);
    } else if (event.key in next) {
      event.preventDefault();
      setActive(enabled[next[event.key]] ?? -1);
    }
  };

  return (
    <div
      ref={menuRef}
      role="menu"
      aria-label={label}
      aria-activedescendant={active === -1 ? undefined : itemId(active)}
      tabIndex={-1}
      className="wave-menu"
      style={{ left: adjusted?.x, top: adjusted?.y }}
      onKeyDown={onKeyDown}
      onBlur={onClose}
    >
      {items.map((item, index) => (
        <div
          key={item.label}
          id={itemId(index)}
          role="menuitem"
          aria-disabled={item.disabled}
          className={`wave-menu-item ${index === active ? 'wave-menu-item-active' : ''}`}
          onMouseMove={({ movementX, movementY }) => {
            // Events also come when the menu appears under a pointer that rests, even after a key.
            if (!item.disabled && (movementX !== 0 || movementY !== 0)) {
              setActive(index);
            }
          }}
          onClick={() => select(item)}
        >
          {item.label}
          {item.shortcut && (
            <span aria-hidden="true" className="wave-menu-shortcut">
              {item.shortcut}
            </span>
          )}
        </div>
      ))}
    </div>
  );
}
