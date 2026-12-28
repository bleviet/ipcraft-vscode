/**
 * The list of keys and mouse actions that the viewer shows. The section "Waveform Viewer" in
 * docs/reference/keyboard-shortcuts.md has the same tables; a unit test compares them.
 */

/** One way to do something: keys pressed together, or a gesture of the mouse with keys held. */
export interface KeyCombination {
  /** The names on the keys, such as `Shift` and `R`. */
  keys: readonly string[];
  gesture?: string;
}

export interface KeyHelpEntry {
  action: string;
  /** Any of them does it. */
  combinations: readonly KeyCombination[];
}

export interface KeyHelpSection {
  title: string;
  /** Name of the codicon. */
  icon: string;
  entries: readonly KeyHelpEntry[];
}

type Entry = [action: string, ...combinations: KeyCombination[]];

const keys = (...names: string[]): KeyCombination => ({ keys: names });
const mouse = (gesture: string, ...held: string[]): KeyCombination => ({ keys: held, gesture });
const section = (title: string, icon: string, ...entries: Entry[]): KeyHelpSection => ({
  title,
  icon,
  entries: entries.map(([action, ...combinations]) => ({ action, combinations })),
});

export const KEY_HELP: readonly KeyHelpSection[] = [
  section(
    'Mouse',
    'inspect',
    ['Place the active cursor', mouse('Click'), mouse('Drag')],
    ['Place the other cursor', mouse('Click', 'Shift')],
    ['Place a cursor or zoom at the pointer', mouse('Right-click')],
    ['Zoom around the pointer', mouse('Wheel', 'Ctrl')],
    ['Move through time', mouse('Wheel', 'Shift'), mouse('Middle drag')],
    ['Move through time, on the ruler or slider', mouse('Wheel')],
    ['Scroll the rows', mouse('Wheel')],
    ['Go to the start of a group by its pinned header', mouse('Click')],
    ['Move rows by their name or value', mouse('Drag')],
    ['Rename a group or divider', mouse('Double-click')],
    ['Open the menu of a row or signal', mouse('Right-click')],
    ['Color a signal', mouse('Right-click')],
    ['Add a signal or module of the panel', mouse('Double-click'), mouse('Drag')],
    ['Select the rows or signals up to this one', mouse('Click', 'Shift')],
    ['Add a row or signal to the selection', mouse('Click', 'Ctrl')]
  ),
  section(
    'Time',
    'watch',
    ['Zoom in', keys('I'), keys('+')],
    ['Zoom out', keys('O'), keys('-')],
    ['Zoom in at the cursor', keys('C')],
    ['Show the full time range', keys('A')],
    ['Move left', keys('Left')],
    ['Move right', keys('Right')],
    ['Go to the start', keys('Home')],
    ['Go to the end', keys('End')],
    ['Next change', keys('L'), keys('Tab')],
    ['Previous change', keys('H'), keys('Shift', 'Tab')],
    ['Next rising edge', keys('R')],
    ['Previous rising edge', keys('Shift', 'R')],
    ['Next falling edge', keys('F')],
    ['Previous falling edge', keys('Shift', 'F')],
    ['Use cursor 1', keys('1')],
    ['Use cursor 2', keys('2')]
  ),
  section(
    'Rows',
    'list-flat',
    ['Select the previous row', keys('Up'), keys('K')],
    ['Select the next row', keys('Down'), keys('J')],
    ['Extend the selection', keys('Shift', 'Up'), keys('Shift', 'Down')],
    ['Select all rows', keys('Ctrl', 'A')],
    ['Select a row by typing its label', keys('S')],
    ['Move the selected rows up', keys('Alt', 'Up')],
    ['Move the selected rows down', keys('Alt', 'Down')],
    ['Group the selected rows', keys('G')],
    ['Dissolve the selected groups', keys('Shift', 'G')],
    ['Insert a divider', keys('D')],
    ['Rename the group or divider', keys('F2')],
    [
      'Collapse or expand the selected groups, stream data and fields',
      keys('Enter'),
      keys('Space'),
    ],
    ['Collapse the group', keys('Left'), keys('H')],
    ['Expand the group', keys('Right'), keys('L')],
    ['Choose the packet format of the stream', keys('P')],
    ['Show or hide the colors of the clock domains', keys('Shift', 'C')],
    ['Remove the selected rows', keys('Delete'), keys('Backspace')],
    ['Open the menu of the row', keys('Shift', 'F10'), keys('Menu')],
    ['Cancel, or go to the toolbar', keys('Escape')]
  ),
  section(
    'Signal panel',
    'layout-sidebar-left',
    ['Find a signal', keys('/'), keys('Ctrl', 'F')],
    ['Hide or show the panel', keys('B')],
    ['Select the previous entry', keys('Up'), keys('K')],
    ['Select the next entry', keys('Down'), keys('J')],
    ['Collapse the module', keys('Left'), keys('H')],
    ['Expand the module', keys('Right'), keys('L')],
    ['Add the selected signals or modules', keys('Enter'), keys('Space')],
    ['Add with everything below', keys('Shift', 'Enter'), keys('Shift', 'Space')]
  ),
  section(
    'Everywhere',
    'globe',
    ['Show or hide the list of keys', keys('?')],
    ['Undo', keys('Ctrl', 'Z')],
    ['Redo', keys('Ctrl', 'Y'), keys('Ctrl', 'Shift', 'Z')],
    ['Save the layout', keys('Ctrl', 'S')],
    ['Save the layout to another file', keys('Ctrl', 'Shift', 'S')],
    ['Read the file again', keys('Ctrl', 'Shift', 'R')]
  ),
];

/** Other names of keys, for the search. */
const KEY_WORDS: Partial<Record<string, string>> = {
  ...{ Left: 'arrow', Right: 'arrow', Up: 'arrow', Down: 'arrow' },
  ...{ '+': 'plus', '-': 'minus', Ctrl: 'cmd command' },
};

/** What a user can call a combination. On macOS the wheel goes with Ctrl too. */
function namesOf({ keys: names, gesture = '' }: KeyCombination): string[] {
  const others = names.map((name) =>
    name === 'Ctrl' && gesture === 'Wheel' ? '' : (KEY_WORDS[name] ?? '')
  );
  return [...names, gesture, ...others];
}

/** The words of a text in lower case; `Shift+R` has two, and a sign alone is one. */
function wordsOf(text: string): string[] {
  return text
    .toLowerCase()
    .split(/\s+/)
    .flatMap((part) => (/[a-z0-9]/.test(part) ? part.split(/[^a-z0-9]+/) : part))
    .filter((word) => word !== '');
}

/**
 * The entries in which each word of the query starts a word of the action, a key or the section.
 * Sections without one are left out.
 */
export function searchKeyHelp(query: string): KeyHelpSection[] {
  const terms = wordsOf(query);
  return KEY_HELP.map((each) => ({
    ...each,
    entries: each.entries.filter(({ action, combinations }) => {
      const words = wordsOf([each.title, action, ...combinations.flatMap(namesOf)].join(' '));
      return terms.every((term) => words.some((word) => word.startsWith(term)));
    }),
  })).filter(({ entries }) => entries.length > 0);
}
