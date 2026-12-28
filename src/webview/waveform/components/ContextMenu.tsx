import React, { useEffect, useId, useLayoutEffect, useState } from 'react';
import {
  useClampedMenuPosition,
  type MenuPosition,
} from '../../shared/hooks/useClampedMenuPosition';
import { historyKeyAction } from '../logic/waveKeys';
import { firstSwatch, MenuSwatches, type MenuSwatch } from './MenuSwatches';

interface ContextMenuAction {
  label: string;
  /** The key that does the same without the menu. */
  shortcut?: string;
  disabled?: boolean;
  swatches?: undefined;
  onSelect: () => void;
}

/** A line with colors to choose from. */
interface ContextMenuColors {
  label: string;
  disabled?: boolean;
  swatches: readonly MenuSwatch[];
}

export type ContextMenuItem = ContextMenuAction | ContextMenuColors;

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
 * A menu that works by keyboard: Up, Down, Home and End move, Left and Right within a line of
 * colors, Enter or Space selects. Escape, a
 * press or scrolling outside and the loss of the focus close it. The focus then returns to
 * where it was, unless the selected action takes it.
 */
export function ContextMenu({ label, position, items, onClose }: ContextMenuProps) {
  const { menuRef, adjusted } = useClampedMenuPosition(position);
  const [active, setActive] = useState(() => items.findIndex((item) => !item.disabled));
  /** The active one in the line of colors that is active. */
  const [swatch, setSwatch] = useState(0);
  const idPrefix = useId();
  const itemId = (index: number): string => `${idPrefix}-${index}`;
  const swatchId = (index: number, at: number): string => `${itemId(index)}-${at}`;
  const activeSwatches = items[active]?.swatches;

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

  // It can be outside a menu that scrolls.
  useEffect(() => {
    menuRef.current
      ?.querySelector(`[id="${idPrefix}-${active}"]`)
      ?.scrollIntoView({ block: 'nearest' });
  }, [menuRef, idPrefix, active]);

  const select = (item: ContextMenuItem | undefined, chosen?: MenuSwatch): void => {
    const onSelect = item?.swatches ? chosen?.onSelect : item?.onSelect;
    if (onSelect && !item?.disabled) {
      onClose();
      onSelect();
    }
  };

  const activate = (index: number): void => {
    setActive(index);
    const { swatches } = items[index] ?? {};
    if (swatches && index !== active) {
      setSwatch(firstSwatch(swatches));
    }
  };

  /** Events also come when the menu appears under a pointer that rests, even after a key. */
  const hasMoved = ({ movementX, movementY }: React.MouseEvent): boolean =>
    movementX !== 0 || movementY !== 0;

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
      select(items[active], activeSwatches?.[swatch]);
    } else if (event.key in next) {
      event.preventDefault();
      activate(enabled[next[event.key]] ?? -1);
    } else if (activeSwatches && (event.key === 'ArrowLeft' || event.key === 'ArrowRight')) {
      event.preventDefault();
      const { length } = activeSwatches;
      setSwatch((swatch + (event.key === 'ArrowRight' ? 1 : length - 1)) % length);
    }
  };

  return (
    <div
      ref={menuRef}
      role="menu"
      aria-label={label}
      aria-activedescendant={
        active === -1 ? undefined : activeSwatches ? swatchId(active, swatch) : itemId(active)
      }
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
          role={item.swatches ? 'group' : 'menuitem'}
          aria-label={item.swatches && item.label}
          aria-disabled={item.disabled}
          // In a line of colors only the active one is marked, which stays visible on any color.
          className={`wave-menu-item ${index === active && !item.swatches ? 'wave-menu-item-active' : ''}`}
          onMouseMove={(event) => {
            if (!item.disabled && hasMoved(event)) {
              activate(index);
            }
          }}
          onClick={() => select(item)}
        >
          {item.label}
          {item.swatches ? (
            <MenuSwatches
              swatches={item.swatches}
              active={index === active ? swatch : -1}
              isDisabled={item.disabled === true}
              idOf={(at) => swatchId(index, at)}
              onPoint={(event, at) => {
                if (!item.disabled && hasMoved(event)) {
                  // The line gets the event too, and must not choose another one.
                  event.stopPropagation();
                  setActive(index);
                  setSwatch(at);
                }
              }}
              onSelect={(chosen) => select(item, chosen)}
            />
          ) : (
            item.shortcut && (
              <span aria-hidden="true" className="wave-menu-shortcut">
                {item.shortcut}
              </span>
            )
          )}
        </div>
      ))}
    </div>
  );
}
