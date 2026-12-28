/** What the user can do in the waves, and the keys and wheel gestures for it. */

import type { Edge } from './edges';
import type { WaveEntry } from './rowEntries';
import type { RowHistoryAction } from './rowHistory';

export type WaveAction =
  /** Around `x`, in pixels from the left end of the waves; without it around the active cursor. */
  | { type: 'zoomIn'; x?: number }
  | { type: 'zoomOut'; x?: number }
  /** Centers the active cursor and zooms in. */
  | { type: 'zoomInAtCursor' }
  | { type: 'fit' }
  /** To the next (1) or previous (-1) change of the active signal. */
  | { type: 'jump'; direction: 1 | -1 }
  | { type: 'jumpToEdge'; edge: Edge; direction: 1 | -1 }
  | { type: 'pan'; direction: 1 | -1 }
  /** To the start (-1) or the end (1) of the file. */
  | { type: 'panToEnd'; direction: 1 | -1 }
  | { type: 'activateCursor'; cursor: 0 | 1 }
  /** Also makes it the active one. */
  | { type: 'placeCursor'; cursor: 0 | 1; time: number }
  /** Brings a cursor into view and makes it the active one. */
  | { type: 'showCursor'; cursor: 0 | 1 }
  /** Shows the time from one cursor to the other. */
  | { type: 'showCursors' }
  | { type: 'search' }
  /** Hides or shows the signal panel. */
  | { type: 'togglePanel' }
  /** For the stream of the active row; its clock comes first when that is missing. */
  | { type: 'pickPacketFormat' }
  /** Shows or hides the colors of the clocks. */
  | { type: 'toggleClockDomains' }
  /** Shows the list of keys and mouse actions. */
  | { type: 'showKeys' }
  | { type: 'leave' }
  | RowHistoryAction;

interface KeyPress {
  key: string;
  shiftKey: boolean;
  ctrlKey: boolean;
  metaKey: boolean;
  altKey: boolean;
  /** The key is held down and this is an automatic repeat. */
  repeat: boolean;
}

/** Ctrl+A or Cmd+A. */
export function isSelectAll(press: KeyPress): boolean {
  const isCommand = (press.ctrlKey || press.metaKey) && !press.altKey && !press.shiftKey;
  return isCommand && press.key.toLowerCase() === 'a';
}

/** Ctrl+Shift+R or Cmd+Shift+R. */
export function isReloadKey(press: KeyPress): boolean {
  const isCommand = (press.ctrlKey || press.metaKey) && press.shiftKey && !press.altKey;
  return isCommand && press.key.toLowerCase() === 'r';
}

/** Ctrl+S or Cmd+S, and with Shift for another file. */
export function isSaveKey(press: KeyPress): boolean {
  return (press.ctrlKey || press.metaKey) && !press.altKey && press.key.toLowerCase() === 's';
}

/** Ctrl+F or Cmd+F. */
export function isFindKey(press: KeyPress): boolean {
  const isCommand = (press.ctrlKey || press.metaKey) && !press.altKey && !press.shiftKey;
  return isCommand && press.key.toLowerCase() === 'f';
}

/** The question mark, which is on another key and with or without Shift on each keyboard. */
export function isHelpKey({ key, ctrlKey, metaKey, altKey }: KeyPress): boolean {
  return key === '?' && !ctrlKey && !metaKey && !altKey;
}

/** Undo with Ctrl+Z, redo with Ctrl+Y or Ctrl+Shift+Z; on macOS with Cmd. */
export function historyKeyAction(
  press: KeyPress
): Extract<WaveAction, { type: 'undo' | 'redo' }> | null {
  if (!(press.ctrlKey || press.metaKey) || press.altKey) {
    return null;
  }
  const key = press.key.toLowerCase();
  if (key === 'z') {
    return { type: press.shiftKey ? 'redo' : 'undo' };
  }
  return key === 'y' && !press.shiftKey ? { type: 'redo' } : null;
}

/** The keys that open a context menu. */
export function isMenuKey({ key, shiftKey }: KeyPress): boolean {
  return key === 'ContextMenu' || (key === 'F10' && shiftKey);
}

const ROW_STEPS: Record<string, 1 | -1> = { arrowup: -1, k: -1, arrowdown: 1, j: 1 };

/** With Alt they move the selected rows. */
const ARROW_STEPS: Partial<Record<string, 1 | -1>> = { ArrowUp: -1, ArrowDown: 1 };

const EDGES: Record<string, Edge> = { r: 'rising', f: 'falling' };

const ACTIONS: Record<string, WaveAction> = {
  i: { type: 'zoomIn' },
  o: { type: 'zoomOut' },
  '+': { type: 'zoomIn' },
  '-': { type: 'zoomOut' },
  c: { type: 'zoomInAtCursor' },
  a: { type: 'fit' },
  h: { type: 'jump', direction: -1 },
  l: { type: 'jump', direction: 1 },
  arrowleft: { type: 'pan', direction: -1 },
  arrowright: { type: 'pan', direction: 1 },
  home: { type: 'panToEnd', direction: -1 },
  end: { type: 'panToEnd', direction: 1 },
  d: { type: 'insertDivider' },
  delete: { type: 'remove' },
  backspace: { type: 'remove' },
  '1': { type: 'activateCursor', cursor: 0 },
  '2': { type: 'activateCursor', cursor: 1 },
  '/': { type: 'search' },
  b: { type: 'togglePanel' },
  p: { type: 'pickPacketFormat' },
  escape: { type: 'leave' },
  enter: { type: 'collapse' },
};

/** With Shift and C; C alone zooms. */
const TOGGLE_CLOCKS: WaveAction = { type: 'toggleClockDomains' };

/** The keys that depend on what the active row shows. */
const KIND_ACTIONS: Partial<Record<WaveEntry['kind'], Record<string, WaveAction>>> = {
  divider: { f2: { type: 'startRename' } },
  group: {
    arrowleft: { type: 'collapse', isCollapsed: true },
    arrowright: { type: 'collapse', isCollapsed: false },
    h: { type: 'collapse', isCollapsed: true },
    l: { type: 'collapse', isCollapsed: false },
    f2: { type: 'startRename' },
  },
};

/**
 * A held key must not go on removing rows, more than the user meant to, opening lists, or hiding
 * and showing the signal panel or the colors of the clocks. Nor must it leave when its first press
 * ended something else.
 */
const ONCE: ReadonlySet<WaveAction['type']> = new Set([
  'remove',
  'pickPacketFormat',
  'togglePanel',
  'toggleClockDomains',
  'leave',
]);

/** Collapsing without a state changes it each time. */
const isOnce = (action: WaveAction): boolean =>
  ONCE.has(action.type) || (action.type === 'collapse' && action.isCollapsed === undefined);

/** @param activeKind what the active row shows. */
export function waveKeyAction(
  press: KeyPress,
  activeKind: WaveEntry['kind'] | undefined
): WaveAction | null {
  if (isSelectAll(press)) {
    return { type: 'selectAll' };
  }
  const arrow = ARROW_STEPS[press.key];
  if (press.altKey && arrow && !press.ctrlKey && !press.metaKey && !press.shiftKey) {
    return { type: 'moveRows', direction: arrow, isRepeat: press.repeat };
  }
  if (press.ctrlKey || press.metaKey || press.altKey) {
    return null;
  }
  if (press.key === 'Tab') {
    return { type: 'jump', direction: press.shiftKey ? -1 : 1 };
  }
  // Lowercase, so the letters also work with Caps Lock on. Space does the same as Enter.
  const key = press.key === ' ' ? 'enter' : press.key.toLowerCase();
  const step = ROW_STEPS[key];
  if (step) {
    return { type: 'move', direction: step, isExtending: press.shiftKey };
  }
  const edge = EDGES[key];
  if (edge) {
    return { type: 'jumpToEdge', edge, direction: press.shiftKey ? -1 : 1 };
  }
  if (key === 'g') {
    return { type: press.shiftKey ? 'ungroup' : 'group' };
  }
  const action =
    key === 'c' && press.shiftKey
      ? TOGGLE_CLOCKS
      : (KIND_ACTIONS[activeKind ?? 'signal']?.[key] ?? ACTIONS[key] ?? null);
  return press.repeat && action && isOnce(action) ? null : action;
}

/** Whether a key shows the labels of the rows. */
export function isLabelsKey({ key, ctrlKey, metaKey, altKey }: KeyPress): boolean {
  return key.toLowerCase() === 's' && !ctrlKey && !metaKey && !altKey;
}

export type WheelIntent =
  | { type: 'zoom'; factor: number }
  | { type: 'pan'; pixels: number }
  | { type: 'scroll'; pixels: number };

interface WheelTurn {
  deltaX: number;
  deltaY: number;
  /** 0 pixels, 1 lines, 2 pages. */
  deltaMode: number;
  shiftKey: boolean;
  ctrlKey: boolean;
}

const LINE_PIXELS = 24;
const PAGE_PIXELS = 400;

/** One wheel notch (100 or more) zooms by the square root of 2; a pinch sends small steps. */
const MAX_ZOOM_DELTA = 25;

/** @param isOverTime the pointer is on the ruler or the slider, which have no rows to scroll. */
export function wheelIntent(turn: WheelTurn, isOverTime: boolean): WheelIntent {
  const unit = [1, LINE_PIXELS, PAGE_PIXELS][turn.deltaMode] ?? 1;
  const x = turn.deltaX * unit;
  const y = turn.deltaY * unit;
  if (turn.ctrlKey) {
    const delta = Math.min(Math.max(y, -MAX_ZOOM_DELTA), MAX_ZOOM_DELTA);
    return { type: 'zoom', factor: 2 ** (-delta / (2 * MAX_ZOOM_DELTA)) };
  }
  if (turn.shiftKey) {
    // Chromium already turns Shift + wheel into a horizontal delta on some systems.
    return { type: 'pan', pixels: x === 0 ? y : x };
  }
  if (Math.abs(x) > Math.abs(y)) {
    return { type: 'pan', pixels: x };
  }
  return { type: isOverTime ? 'pan' : 'scroll', pixels: y };
}
