import fs from 'fs';
import path from 'path';
import {
  KEY_HELP,
  searchKeyHelp,
  type KeyCombination,
} from '../../../../webview/waveform/logic/keyHelp';

const FILE = path.resolve(__dirname, '../../../../../docs/reference/keyboard-shortcuts.md');

/** The rows "keys: action" of the tables in the section "Waveform Viewer", by their headings. */
function documentedKeys(): Record<string, string[]> {
  const text = fs.readFileSync(FILE, 'utf-8').replace(/\r\n/g, '\n');
  const [, section] = /^## Waveform Viewer\n([\s\S]*?)^## /m.exec(text)!;
  return Object.fromEntries(
    section
      .split(/^### /m)
      .slice(1)
      .map((part) => {
        const [title, ...lines] = part.split('\n');
        // Without the header of the table and the line below it.
        const rows = lines.filter((line) => line.startsWith('|')).slice(2);
        return [title, rows.map((row) => row.slice(2, -2).split(' | ').join(': '))];
      })
  );
}

/** `Shift+R`, or `Shift` + Click for a gesture. */
const written = ({ keys, gesture }: KeyCombination): string =>
  gesture === undefined
    ? `\`${keys.join('+')}\``
    : [...keys.map((key) => `\`${key}\``), gesture].join(' + ');

it('has the same keys and mouse actions as the documentation', () => {
  const shown = KEY_HELP.map(({ title, entries }) => [
    title,
    entries.map(
      ({ action, combinations }) => `${combinations.map(written).join(' or ')}: ${action}`
    ),
  ]);
  expect(Object.fromEntries(shown)).toEqual(documentedKeys());
});

describe('searchKeyHelp', () => {
  const found = (query: string): string[] =>
    searchKeyHelp(query).flatMap(({ title, entries }) =>
      entries.map(({ action }) => `${title}: ${action}`)
    );

  it('has everything without a query', () => {
    expect(searchKeyHelp(' ')).toEqual(KEY_HELP);
  });

  it('finds actions by the starts of their words, in any order and case', () => {
    expect(found('EDGE ris')).toEqual(['Time: Next rising edge', 'Time: Previous rising edge']);
    expect(found('dge')).toEqual([]);
  });

  it('finds keys, alone and together', () => {
    expect(found('f2')).toEqual(['Rows: Rename the group or divider']);
    expect(found('shift+r')).toContain('Time: Previous rising edge');
    expect(found('shift+r')).not.toContain('Time: Next rising edge');
    expect(found('+')).toEqual(['Time: Zoom in']);
    expect(found('wheel ctrl')).toEqual(['Mouse: Zoom around the pointer']);
  });

  it('finds keys by other names', () => {
    expect(found('plus')).toEqual(['Time: Zoom in']);
    expect(found('minus')).toEqual(['Time: Zoom out']);
    expect(found('arrow')).toContain('Time: Move left');
    expect(found('cmd s')).toEqual(found('ctrl s'));
    expect(found('cmd s')).toContain('Everywhere: Save the layout');
    // This one goes with Ctrl on macOS too.
    expect(found('cmd wheel')).toEqual([]);
    expect(found('color')).toEqual([
      'Mouse: Color a signal',
      'Rows: Show or hide the colors of the clock domains',
    ]);
  });

  it('finds whole sections, and leaves out those without a match', () => {
    expect(searchKeyHelp('everywhere')).toEqual(KEY_HELP.slice(-1));
    expect(searchKeyHelp('nothing like it')).toEqual([]);
  });
});
