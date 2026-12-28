import React, { useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import type { LayoutColor } from '../../../shared/waveLayout';
import {
  useClampedMenuPosition,
  type MenuPosition,
} from '../../shared/hooks/useClampedMenuPosition';
import { findByLetters } from '../logic/typeAhead';
import { historyKeyAction } from '../logic/waveKeys';
import { firstSwatch, MenuSwatches, type MenuSwatch } from './MenuSwatches';

interface ContextMenuAction {
  label: string;
  /** The key that does the same without the menu. */
  shortcut?: string;
  disabled?: boolean;
  /** Set for one of several to choose from: whether it is the present choice. */
  isChecked?: boolean;
  /** Its mark, beside that of the choice. */
  color?: LayoutColor;
  /** Shown at the right end. */
  detail?: string;
  title?: string;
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

const TYPING_TIME = 1000;

function roleOf(item: ContextMenuItem): string {
  if (item.swatches) {
    return 'group';
  }
  return item.isChecked === undefined ? 'menuitem' : 'menuitemradio';
}

/** Before the name of a choice, with room also for a mark that is not there. */
function ChoiceMarks({ isChecked, color }: { isChecked: boolean; color?: LayoutColor }) {
  return (
    <span aria-hidden="true" className="wave-menu-marks">
      <span className={isChecked ? 'codicon codicon-check' : undefined} />
      {color && <span className="wave-swatch" data-color={color} />}
    </span>
  );
}

interface ContextMenuProps {
  label: string;
  /** Client position of the pointer or the row. */
  position: MenuPosition;
  items: ContextMenuItem[];
  /** What opened it and closes it again; a press there is not outside. */
  openerRef?: React.RefObject<HTMLElement>;
  onClose: () => void;
}

/**
 * A menu that works by keyboard: Up, Down, Home and End move, Left and Right within a line of
 * colors, letters find the entry that starts with them, Enter or Space selects. A space between
 * letters belongs to them if there is such an entry. Escape, a
 * press or scrolling outside and the loss of the focus close it. The focus then returns to
 * where it was, unless something else has it or the selected action takes it.
 */
export function ContextMenu({ label, position, items, openerRef, onClose }: ContextMenuProps) {
  const { menuRef, adjusted } = useClampedMenuPosition(position);
  const [active, setActive] = useState(() => {
    const checked = items.findIndex((item) => !item.swatches && item.isChecked);
    return checked === -1 ? items.findIndex((item) => !item.disabled) : checked;
  });
  const typed = useRef({ text: '', time: 0 });
  /** The active one in the line of colors that is active. */
  const [swatch, setSwatch] = useState(0);
  const idPrefix = useId();
  const itemId = (index: number): string => `${idPrefix}-${index}`;
  const swatchId = (index: number, at: number): string => `${itemId(index)}-${at}`;
  const activeSwatches = items[active]?.swatches;

  // A layout effect returns the focus before a new input of the selected action takes it.
  useLayoutEffect(() => {
    const previous = document.activeElement;
    const menu = menuRef.current;
    menu?.focus({ preventScroll: true });
    return () => {
      const { activeElement } = document;
      const isLeft = activeElement === document.body || menu?.contains(activeElement);
      if (isLeft && previous instanceof HTMLElement) {
        previous.focus({ preventScroll: true });
      }
    };
  }, [menuRef]);

  useEffect(() => {
    const closeOutside = (event: Event): void => {
      const { target } = event;
      const isInside = (element?: HTMLElement | null): boolean =>
        target instanceof Node && element?.contains(target) === true;
      if (!isInside(menuRef.current) && !isInside(openerRef?.current)) {
        onClose();
      }
    };
    document.addEventListener('pointerdown', closeOutside, true);
    document.addEventListener('wheel', closeOutside, true);
    return () => {
      document.removeEventListener('pointerdown', closeOutside, true);
      document.removeEventListener('wheel', closeOutside, true);
    };
  }, [menuRef, openerRef, onClose]);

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
    // Letters go on from the entry that they have found.
    typed.current = { text: '', time: 0 };
    setActive(index);
    const { swatches } = items[index] ?? {};
    if (swatches && index !== active) {
      setSwatch(firstSwatch(swatches));
    }
  };

  /** Events also come when the menu appears under a pointer that rests, even after a key. */
  const hasMoved = ({ movementX, movementY }: React.MouseEvent): boolean =>
    movementX !== 0 || movementY !== 0;

  /** Letters that follow each other quickly belong together. False for a space that selects. */
  const typeLetter = (letter: string, time: number, enabled: number[]): boolean => {
    const isNext = time - typed.current.time < TYPING_TIME;
    const text = (isNext ? typed.current.text : '') + letter;
    const labels = enabled.map((index) => items[index].label);
    const found = findByLetters(labels, text, enabled.indexOf(active));
    if (letter === ' ' && (text === ' ' || found === -1)) {
      return false;
    }
    if (found !== -1) {
      activate(enabled[found]);
    }
    typed.current = { text, time };
    return true;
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
      if (event.key === 'Enter' || !typeLetter(' ', event.timeStamp, enabled)) {
        select(items[active], activeSwatches?.[swatch]);
      }
    } else if (event.key in next) {
      event.preventDefault();
      activate(enabled[next[event.key]] ?? -1);
    } else if (activeSwatches && (event.key === 'ArrowLeft' || event.key === 'ArrowRight')) {
      event.preventDefault();
      const { length } = activeSwatches;
      setSwatch((swatch + (event.key === 'ArrowRight' ? 1 : length - 1)) % length);
    } else if (event.key.length === 1 && !event.ctrlKey && !event.metaKey && !event.altKey) {
      event.preventDefault();
      typeLetter(event.key, event.timeStamp, enabled);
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
      style={{
        left: adjusted?.x,
        top: adjusted?.y,
        // A long one scrolls below its opener instead of covering it.
        maxHeight: openerRef && `calc(100vh - ${position.y + 4}px)`,
      }}
      onKeyDown={onKeyDown}
      onBlur={onClose}
    >
      {items.map((item, index) => (
        <div
          // Two clocks can have the same name.
          key={index}
          id={itemId(index)}
          role={roleOf(item)}
          aria-label={item.swatches && item.label}
          aria-checked={item.swatches ? undefined : item.isChecked}
          title={item.swatches ? undefined : item.title}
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
          {!item.swatches && item.isChecked !== undefined && (
            <ChoiceMarks isChecked={item.isChecked} color={item.color} />
          )}
          <span className="wave-menu-label">{item.label}</span>
          {!item.swatches && item.detail !== undefined && (
            <span className="wave-menu-shortcut">{item.detail}</span>
          )}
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
