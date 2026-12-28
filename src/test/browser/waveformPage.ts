/** What the browser tests of the waveform viewer send to the page and look at. */

import AxeBuilder from '@axe-core/playwright';
import type { Locator, Page } from '@playwright/test';
import path from 'path';
import type { WaveformToExtensionMessage, WaveHierarchy } from '../../shared/messages/waveform';

export const harness = `file://${path.resolve(__dirname, 'waveform.html')}`;

const NS = { factor: 1, exponent: -9 };
export const BYTE = '[7:0]';

/** Modules below `tb` with their variables, which have the signal ids of their places. */
export function design(...modules: [name: string, vars: string[]][]): WaveHierarchy {
  const vars = modules.flatMap(([, names], module) => names.map((name) => ({ name, module })));
  return {
    scopes: [{ name: 'tb', parent: -1 }, ...modules.map(([name]) => ({ name, parent: 0 }))],
    vars: vars.map(({ name, module }, signalId) => {
      const isByte = /data/.test(name);
      const range = isByte ? { width: 8, range: BYTE } : { width: 1 };
      return { name, scope: module + 1, signalId, ...range };
    }),
    enums: [],
  };
}

export const STREAM = ['aclk', 's_tdata', 's_tvalid', 's_tready', 's_tlast'];
/** The page, or a frame with it. */
type Target = Pick<Page, 'evaluate'>;

export const post = (page: Target, message: unknown): Promise<void> =>
  page.evaluate((value) => window.postMessage(value, '*'), message);

export const sent = (page: Page): Promise<WaveformToExtensionMessage[]> =>
  page.evaluate(
    () => (window as unknown as { __vscodeMessages: WaveformToExtensionMessage[] }).__vscodeMessages
  );
export const sentOf = async (page: Page, type: string): Promise<WaveformToExtensionMessage[]> =>
  (await sent(page)).filter((message) => message.type === type);

export const openRun = (
  page: Target,
  run: number,
  hierarchy: WaveHierarchy,
  more = {}
): Promise<void> =>
  post(page, {
    type: 'opened',
    run,
    fileName: 'tb.vcd',
    timescale: NS,
    endTime: 1000,
    hierarchy,
    ...more,
  });

export const idOf = ({ vars }: WaveHierarchy, name: string): number =>
  vars.find((variable) => variable.name === name)!.signalId;

/** Sends signals of 8 bits with one value from 0 on and another from 500 on. */
export const sendSignals = (page: Page, signals: [id: number, before: number, after: number][]) =>
  page.evaluate((values) => {
    const data = values.map(([signalId, before, after]) => ({
      signalId,
      kind: 'binary',
      width: 8,
      times: Float64Array.from([0, 500]),
      values: Uint8Array.from([before, after]),
    }));
    window.postMessage({ type: 'signals', signals: data }, '*');
  }, signals);

const field = (name: string, lsb: number): object => ({
  ...{ name, path: name, lsb, width: 4, type: 'uint', description: '' },
});
export const sendFormat = (page: Page, id: number): Promise<void> =>
  post(page, {
    type: 'packetFormats',
    formats: [
      {
        stream: 0,
        format: {
          id,
          file: 'a.pkt.yml',
          reason: 'chosen',
          resolved: {
            ...{ name: 'block', description: '', dataWidth: 8, busTypes: [], extends: [] },
            beats: [
              {
                ...{ name: 'all', description: '', count: 1 },
                signals: { data: [field('low', 0), field('high', 4)] },
              },
            ],
          },
        },
      },
    ],
  });
export const sendBeat = (page: Page, formatId: number, word: number): Promise<void> =>
  page.evaluate(
    ([id, value]) =>
      window.postMessage(
        {
          type: 'packets',
          stream: 0,
          formatId: id,
          beats: {
            starts: Float64Array.from([100]),
            ends: Float64Array.from([900]),
            sections: Int16Array.from([0]),
            positions: Uint32Array.from([0]),
            flags: Uint8Array.from([1]),
            ports: { tdata: { kind: 'binary', width: 8, values: Uint8Array.from([value]) } },
          },
        },
        '*'
      ),
    [formatId, word]
  );

export const searchBox = (page: Page): Locator =>
  page.getByRole('combobox', { name: 'Search signals' });
export const waves = (page: Page): Locator => page.getByRole('treegrid', { name: 'Waves' });
export const row = (page: Page, name: string): Locator => page.getByRole('row', { name }).first();
export const value = (page: Page, name: string): Locator =>
  row(page, name).getByRole('gridcell').nth(1);
export const bar = (page: Page): Locator => page.locator('.wave-file-bar');
export const reloadButton = (page: Page): Locator =>
  bar(page).getByRole('button', { name: 'Reload', exact: true });
export const cursorTime = (page: Page, cursor: 1 | 2): Locator =>
  page.locator(`.wave-readout [data-cursor="${cursor}"] > span`).nth(1);
/** The rows as "level name", without the path of a signal; a divider is "Divider name". */
export const shownRows = (page: Page): Promise<string[]> =>
  page.locator('.wave-row').evaluateAll((rows) =>
    rows
      .map((each) => ({ each, index: Number(each.getAttribute('aria-rowindex')) }))
      .sort((a, b) => a.index - b.index)
      .map(({ each }) => {
        const name = each.querySelector('.wave-signal-name, .wave-group-name')?.textContent;
        return `${each.getAttribute('aria-level')} ${name ?? each.getAttribute('aria-label')}`;
      })
  );
export const treeRows = (page: Page): Promise<string[]> =>
  page.locator('.wave-tree-name').evaluateAll((rows) => rows.map((each) => each.textContent));

export async function addSignals(page: Page, ...queries: string[]): Promise<void> {
  for (const query of queries) {
    await searchBox(page).fill(query);
    await searchBox(page).press('Enter');
  }
  await searchBox(page).fill('');
  await waves(page).focus();
}

/** What a theme of VS Code sets; without it the viewer has its own colors. */
export const setTheme = (page: Page, colors: Record<string, string>): Promise<void> =>
  page.evaluate((values) => {
    for (const [name, color] of Object.entries(values)) {
      document.documentElement.style.setProperty(`--vscode-${name}`, color);
    }
  }, colors);

/** The colors of the waves, as VS Code sets them. */
export const WAVE_THEMES: Record<string, Record<string, string>> = {
  dark: {
    ...{ foreground: '#cccccc', 'editor-background': '#1f1f1f', 'editor-foreground': '#cccccc' },
    ...{ descriptionForeground: '#9d9d9d', 'inputOption-activeBackground': '#2489db82' },
    'inputOption-activeForeground': '#ffffff',
    ...{ 'button-secondaryBackground': '#313131', 'button-secondaryForeground': '#cccccc' },
    ...{ 'menu-background': '#1f1f1f', 'menu-foreground': '#cccccc' },
    ...{ 'menu-selectionBackground': '#0078d4', 'menu-selectionForeground': '#ffffff' },
    ...{ 'editorWidget-background': '#202020', 'keybindingLabel-background': '#8080802b' },
  },
  light: {
    ...{ foreground: '#3b3b3b', 'editor-background': '#ffffff', 'editor-foreground': '#3b3b3b' },
    ...{ descriptionForeground: '#3b3b3b', 'inputOption-activeBackground': '#bed6ed' },
    ...{ 'inputOption-activeForeground': '#000000', 'list-inactiveSelectionBackground': '#e4e6f1' },
    ...{ 'charts-orange': '#d18616', 'charts-purple': '#652d90' },
    ...{ 'sideBar-background': '#f8f8f8', 'sideBar-foreground': '#3b3b3b' },
    ...{ 'button-secondaryBackground': '#e5e5e5', 'button-secondaryForeground': '#3b3b3b' },
    ...{ 'menu-background': '#ffffff', 'menu-foreground': '#3b3b3b' },
    ...{ 'menu-selectionBackground': '#005fb8', 'menu-selectionForeground': '#ffffff' },
    ...{ 'editorWidget-background': '#f8f8f8', 'keybindingLabel-background': '#dddddd66' },
    ...{ 'dropdown-background': '#ffffff', 'dropdown-foreground': '#3b3b3b' },
    ...{ 'input-background': '#ffffff', 'input-foreground': '#3b3b3b' },
    ...{ 'input-placeholderForeground': '#767676', 'icon-foreground': '#3b3b3b' },
  },
  'high contrast': {
    ...{ foreground: '#ffffff', 'editor-background': '#000000', 'editor-foreground': '#ffffff' },
    ...{ descriptionForeground: '#ffffffb3', contrastBorder: '#6fc3df' },
    'list-inactiveSelectionBackground': 'transparent',
    // VS Code has no background for a selected entry of a menu here, only a border.
    ...{ contrastActiveBorder: '#f38518', 'menu-selectionBorder': '#f38518' },
    'menu-background': '#000000',
    ...{ 'menu-foreground': '#ffffff', 'editorWidget-background': '#0c141f' },
  },
  'high contrast light': {
    ...{ foreground: '#292929', 'editor-background': '#ffffff', 'editor-foreground': '#292929' },
    ...{ descriptionForeground: '#292929b3', contrastBorder: '#0f4a85' },
    'list-inactiveSelectionBackground': 'transparent',
    ...{ contrastActiveBorder: '#006bbd', 'menu-selectionBorder': '#006bbd' },
    'menu-background': '#ffffff',
    ...{ 'menu-foreground': '#292929', 'editorWidget-background': '#ffffff' },
    ...{ 'charts-orange': '#d18616', 'charts-purple': '#652d90' },
    ...{ 'dropdown-background': '#ffffff', 'dropdown-foreground': '#292929' },
    ...{ 'input-background': '#ffffff', 'input-foreground': '#292929' },
    ...{ 'input-placeholderForeground': '#292929b3', 'icon-foreground': '#292929' },
    ...{ 'sideBar-background': '#ffffff', 'sideBar-foreground': '#292929' },
  },
};

/** The serious accessibility violations, with their messages. */
export async function seriousViolations(page: Page): Promise<unknown[]> {
  const { violations } = await new AxeBuilder({ page }).analyze();
  return violations
    .filter(({ impact }) => impact === 'serious' || impact === 'critical')
    .map(({ id, nodes }) => [
      id,
      nodes.map(({ html, any }) => `${html}: ${any.map((each) => each.message).join()}`),
    ]);
}
