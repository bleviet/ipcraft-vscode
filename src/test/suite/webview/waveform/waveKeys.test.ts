import type { WaveEntry } from '../../../../webview/waveform/logic/rowEntries';
import {
  historyKeyAction,
  isFindKey,
  isHelpKey,
  isLabelsKey,
  isReloadKey,
  isSaveKey,
  waveKeyAction,
  wheelIntent,
} from '../../../../webview/waveform/logic/waveKeys';

const keyPress = (key: string, modifiers = {}) => ({
  key,
  shiftKey: false,
  ctrlKey: false,
  metaKey: false,
  altKey: false,
  repeat: false,
  ...modifiers,
});
const press = (key: string, modifiers = {}, activeKind?: WaveEntry['kind']) =>
  waveKeyAction(keyPress(key, modifiers), activeKind);

it('knows the question mark by its character', () => {
  expect(isHelpKey(keyPress('?'))).toBe(true);
  expect(isHelpKey(keyPress('?', { shiftKey: true }))).toBe(true);
  expect(isHelpKey(keyPress('/', { shiftKey: true }))).toBe(false);
  expect(isHelpKey(keyPress('?', { ctrlKey: true }))).toBe(false);
});

it('finds with Ctrl+F or Cmd+F only', () => {
  expect(isFindKey(keyPress('f', { ctrlKey: true }))).toBe(true);
  expect(isFindKey(keyPress('F', { metaKey: true }))).toBe(true);
  expect(isFindKey(keyPress('f'))).toBe(false);
  expect(isFindKey(keyPress('f', { ctrlKey: true, shiftKey: true }))).toBe(false);
});

describe('waveKeyAction', () => {
  it('maps the keys of the wave area', () => {
    expect(press('i')).toEqual({ type: 'zoomIn' });
    expect(press('+')).toEqual({ type: 'zoomIn' });
    // On a US keyboard with Shift, on a German one without.
    expect(press('+', { shiftKey: true })).toEqual({ type: 'zoomIn' });
    expect(press('-')).toEqual({ type: 'zoomOut' });
    expect(press('+', { ctrlKey: true })).toBeNull();
    expect(press('c')).toEqual({ type: 'zoomInAtCursor' });
    expect(press('c', { ctrlKey: true })).toBeNull();
    expect(press('O')).toEqual({ type: 'zoomOut' });
    expect(press('Tab')).toEqual({ type: 'jump', direction: 1 });
    expect(press('Tab', { shiftKey: true })).toEqual({ type: 'jump', direction: -1 });
    expect(press('2')).toEqual({ type: 'activateCursor', cursor: 1 });
    expect(press('Backspace')).toEqual({ type: 'remove' });
    expect(press('Home')).toEqual({ type: 'panToEnd', direction: -1 });
    expect(press('End')).toEqual({ type: 'panToEnd', direction: 1 });
    expect(press('q')).toBeNull();
  });

  it('moves rows with Alt and an arrow key', () => {
    const moveUp = { type: 'moveRows', direction: -1, isRepeat: false };
    expect(press('ArrowUp', { altKey: true })).toEqual(moveUp);
    expect(press('ArrowDown', { altKey: true, repeat: true })).toEqual({
      ...{ type: 'moveRows', direction: 1, isRepeat: true },
    });
    for (const modifier of ['ctrlKey', 'metaKey', 'shiftKey']) {
      expect(press('ArrowUp', { altKey: true, [modifier]: true })).toBeNull();
    }
    expect(press('k', { altKey: true })).toBeNull();
    expect(press('ArrowUp')).toEqual({ type: 'move', direction: -1, isExtending: false });
  });

  it('leaves with a press of Escape, not with one held since something else', () => {
    expect(press('Escape')).toEqual({ type: 'leave' });
    expect(press('Escape', { repeat: true })).toBeNull();
  });

  it('deletes once while the key is held', () => {
    expect(press('Delete')).toEqual({ type: 'remove' });
    expect(press('Delete', { repeat: true })).toBeNull();
    expect(press('Backspace', { repeat: true })).toBeNull();
    expect(press('ArrowDown', { repeat: true })).not.toBeNull();
  });

  it('collapses or expands once while the key is held', () => {
    const repeat = true;
    expect(press('Enter', { repeat }, 'group')).toBeNull();
    expect(press(' ', { repeat }, 'group')).toBeNull();
    // These go to one state only.
    const collapse = { type: 'collapse', isCollapsed: true };
    expect(press('ArrowLeft', { repeat }, 'group')).toEqual(collapse);
  });

  it('selects and groups rows', () => {
    const shiftKey = true;
    expect(press('ArrowUp')).toEqual({ type: 'move', direction: -1, isExtending: false });
    expect(press('ArrowDown', { shiftKey })).toEqual({
      type: 'move',
      direction: 1,
      isExtending: true,
    });
    expect(press('a', { ctrlKey: true })).toEqual({ type: 'selectAll' });
    expect(press('a', { metaKey: true })).toEqual({ type: 'selectAll' });
    expect(press('a')).toEqual({ type: 'fit' });
    expect(press('g')).toEqual({ type: 'group' });
    expect(press('G', { shiftKey })).toEqual({ type: 'ungroup' });
    // Caps Lock.
    expect(press('G')).toEqual({ type: 'group' });
    expect(press('g', { ctrlKey: true })).toBeNull();
  });

  it('navigates with the keys of Vim', () => {
    expect(press('h')).toEqual({ type: 'jump', direction: -1 });
    expect(press('l')).toEqual({ type: 'jump', direction: 1 });
    expect(press('j')).toEqual({ type: 'move', direction: 1, isExtending: false });
    expect(press('K', { shiftKey: true })).toEqual({
      type: 'move',
      direction: -1,
      isExtending: true,
    });
    // A header has no changes to jump to.
    expect(press('h', {}, 'group')).toEqual({ type: 'collapse', isCollapsed: true });
    expect(press('l', {}, 'group')).toEqual({ type: 'collapse', isCollapsed: false });
    expect(press('l', { ctrlKey: true })).toBeNull();
  });

  it('jumps to rising and falling edges, backward only with Shift', () => {
    const shiftKey = true;
    const jump = (edge: string, direction: number) => ({ type: 'jumpToEdge', edge, direction });
    expect(press('r')).toEqual(jump('rising', 1));
    expect(press('R', { shiftKey })).toEqual(jump('rising', -1));
    expect(press('f')).toEqual(jump('falling', 1));
    expect(press('F', { shiftKey })).toEqual(jump('falling', -1));
    // Caps Lock, alone and with Shift.
    expect(press('R')).toEqual(jump('rising', 1));
    expect(press('f', { shiftKey })).toEqual(jump('falling', -1));
    expect(press('r', { ctrlKey: true })).toBeNull();
  });

  it('collapses with Enter or Space on any row, and picks the packet format once', () => {
    expect(press('Enter')).toEqual({ type: 'collapse' });
    expect(press('Enter', {}, 'field')).toEqual({ type: 'collapse' });
    expect(press(' ')).toEqual({ type: 'collapse' });
    expect(press(' ', { ctrlKey: true })).toBeNull();
    expect(press('Enter', {}, 'packet')).toEqual({ type: 'collapse' });
    expect(press('l', {}, 'field')).toEqual({ type: 'jump', direction: 1 });
    expect(press('p')).toEqual({ type: 'pickPacketFormat' });
    expect(press('p', { repeat: true })).toBeNull();
  });

  it('shows the colors of the clocks once with Shift+C, and zooms with C', () => {
    const toggle = { type: 'toggleClockDomains' };
    const shiftKey = true;
    // With Caps Lock on, Shift gives the small letter.
    for (const key of ['C', 'c']) {
      expect(press(key, { shiftKey })).toEqual(toggle);
      expect(press(key, { shiftKey }, 'group')).toEqual(toggle);
      expect(press(key, { shiftKey, repeat: true })).toBeNull();
      expect(press(key)).toEqual({ type: 'zoomInAtCursor' });
      expect(press(key, { shiftKey, ctrlKey: true })).toBeNull();
    }
  });

  it('hides or shows the signal panel once, and leaves Ctrl+B to VS Code', () => {
    expect(press('b')).toEqual({ type: 'togglePanel' });
    expect(press('B', {}, 'group')).toEqual({ type: 'togglePanel' });
    expect(press('b', { repeat: true })).toBeNull();
    for (const modifier of ['ctrlKey', 'metaKey', 'altKey']) {
      expect(press('b', { [modifier]: true })).toBeNull();
    }
  });

  it('has other keys for a group', () => {
    expect(press('ArrowLeft')).toEqual({ type: 'pan', direction: -1 });
    expect(press('F2')).toBeNull();
    expect(press('ArrowLeft', {}, 'group')).toEqual({ type: 'collapse', isCollapsed: true });
    expect(press('ArrowRight', {}, 'group')).toEqual({ type: 'collapse', isCollapsed: false });
    expect(press('Enter', {}, 'group')).toEqual({ type: 'collapse' });
    expect(press(' ', {}, 'group')).toEqual({ type: 'collapse' });
    expect(press('F2', {}, 'group')).toEqual({ type: 'startRename' });
    expect(press('i', {}, 'group')).toEqual({ type: 'zoomIn' });
  });

  it('inserts dividers, and renames an active one', () => {
    expect(press('d')).toEqual({ type: 'insertDivider' });
    expect(press('d', { ctrlKey: true })).toBeNull();
    expect(press('F2', {}, 'divider')).toEqual({ type: 'startRename' });
    // A selection can end on one.
    expect(press('Enter', {}, 'divider')).toEqual({ type: 'collapse' });
    expect(press(' ', {}, 'divider')).toEqual({ type: 'collapse' });
    expect(press('ArrowLeft', {}, 'divider')).toEqual({ type: 'pan', direction: -1 });
  });

  it('leaves keys with other modifiers to VS Code', () => {
    expect(press('i', { ctrlKey: true })).toBeNull();
    expect(press('Tab', { ctrlKey: true })).toBeNull();
    expect(press('ArrowLeft', { altKey: true })).toBeNull();
    expect(press('f', { metaKey: true })).toBeNull();
  });
});

describe('isLabelsKey', () => {
  it('is S, whatever the case, but no chord', () => {
    expect(isLabelsKey(keyPress('s'))).toBe(true);
    expect(isLabelsKey(keyPress('S', { shiftKey: true }))).toBe(true);
    expect(isLabelsKey(keyPress('s', { ctrlKey: true }))).toBe(false);
    expect(isLabelsKey(keyPress('a'))).toBe(false);
  });
});

describe('wheelIntent', () => {
  const turn = (init: Partial<Parameters<typeof wheelIntent>[0]>, isOverTime = false) =>
    wheelIntent(
      { deltaX: 0, deltaY: 0, deltaMode: 0, shiftKey: false, ctrlKey: false, ...init },
      isOverTime
    );

  it('scrolls, pans and zooms', () => {
    expect(turn({ deltaY: 100 })).toEqual({ type: 'scroll', pixels: 100 });
    expect(turn({ deltaX: 30, deltaY: 4 })).toEqual({ type: 'pan', pixels: 30 });
    expect(turn({ deltaY: 100, shiftKey: true })).toEqual({ type: 'pan', pixels: 100 });
    expect(turn({ deltaX: 100, shiftKey: true })).toEqual({ type: 'pan', pixels: 100 });
    expect(turn({ deltaY: 3, deltaMode: 1 })).toEqual({ type: 'scroll', pixels: 72 });
  });

  it('pans over the ruler and the slider', () => {
    expect(turn({ deltaY: 100 }, true)).toEqual({ type: 'pan', pixels: 100 });
    expect(turn({ deltaY: -120, ctrlKey: true }, true).type).toBe('zoom');
  });

  it('zooms by one step per notch and gently on a pinch', () => {
    expect(turn({ deltaY: -120, ctrlKey: true })).toEqual({ type: 'zoom', factor: Math.SQRT2 });
    const pinch = turn({ deltaY: 2, ctrlKey: true });
    expect(pinch.type === 'zoom' && pinch.factor).toBeCloseTo(0.973, 3);
  });
});

describe('isReloadKey', () => {
  it('is Ctrl+Shift+R or Cmd+Shift+R', () => {
    const isReload = (modifiers: object, key = 'R') => isReloadKey(keyPress(key, modifiers));
    expect(isReload({ ctrlKey: true, shiftKey: true })).toBe(true);
    expect(isReload({ metaKey: true, shiftKey: true }, 'r')).toBe(true);
    expect(isReload({ ctrlKey: true })).toBe(false);
    expect(isReload({ shiftKey: true })).toBe(false);
    expect(isReload({ ctrlKey: true, shiftKey: true, altKey: true })).toBe(false);
  });
});

describe('isSaveKey', () => {
  it('is Ctrl+S or Cmd+S, also with Shift', () => {
    const isSave = (modifiers: object, key = 's') => isSaveKey(keyPress(key, modifiers));
    expect(isSave({ ctrlKey: true })).toBe(true);
    expect(isSave({ metaKey: true }, 'S')).toBe(true);
    expect(isSave({ ctrlKey: true, shiftKey: true }, 'S')).toBe(true);
    expect(isSave({})).toBe(false);
    expect(isSave({ ctrlKey: true, altKey: true })).toBe(false);
    expect(isSave({ ctrlKey: true }, 'd')).toBe(false);
  });
});

describe('historyKeyAction', () => {
  const action = (key: string, modifiers = {}) => historyKeyAction(keyPress(key, modifiers));
  const ctrlKey = true;
  const metaKey = true;
  const shiftKey = true;

  it('undoes and redoes with Ctrl or Cmd', () => {
    for (const command of [{ ctrlKey }, { metaKey }]) {
      expect(action('z', command)).toEqual({ type: 'undo' });
      expect(action('y', command)).toEqual({ type: 'redo' });
      expect(action('Z', { ...command, shiftKey })).toEqual({ type: 'redo' });
      // Caps Lock.
      expect(action('Z', command)).toEqual({ type: 'undo' });
      expect(action('z', { ...command, shiftKey })).toEqual({ type: 'redo' });
      expect(action('Y', command)).toEqual({ type: 'redo' });
      expect(action('z', { ...command, repeat: true })).toEqual({ type: 'undo' });
    }
  });

  it('takes no other keys', () => {
    expect(action('z')).toBeNull();
    expect(action('y')).toBeNull();
    expect(action('Y', { ctrlKey, shiftKey })).toBeNull();
    expect(action('z', { ctrlKey, altKey: true })).toBeNull();
    expect(action('x', { ctrlKey })).toBeNull();
  });
});
