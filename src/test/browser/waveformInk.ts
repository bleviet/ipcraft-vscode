/** The colors of the themes, and which of them the waves have on screen. */

import type { Page } from '@playwright/test';
import { named } from './waveformDragPage';
import { setTheme, WAVE_THEMES } from './waveformPage';

/** The colors that VS Code has for the swatches in its default themes. */
const CHARTS: Record<string, Record<string, string>> = {
  dark: { orange: '#d18616', green: '#89d185', blue: '#3794ff' },
  light: { orange: '#d18616', green: '#388a34', blue: '#1a85ff' },
  'high contrast': { orange: '#ab5a00', green: '#89d185', blue: '#3794ff' },
  'high contrast light': { orange: '#0f4a85', green: '#374e06', blue: '#1a85ff' },
};
const TERMINAL: Record<string, Record<string, string>> = {
  dark: { Cyan: '#11a8cd', Magenta: '#bc3fbc' },
  light: { Cyan: '#0598bc', Magenta: '#bc05bc' },
  'high contrast': { Cyan: '#00cdcd', Magenta: '#cd00cd' },
  'high contrast light': { Cyan: '#0598bc', Magenta: '#bc05bc' },
};

/** Sets the colors of a theme that the viewer uses. */
export async function openTheme(page: Page, theme: string): Promise<void> {
  const prefixed = (prefix: string, colors: Record<string, string>) =>
    Object.fromEntries(Object.entries(colors).map(([name, color]) => [prefix + name, color]));
  await page.evaluate(
    (name) => document.body.classList.toggle('vscode-high-contrast-light', name),
    theme === 'high contrast light'
  );
  await setTheme(page, {
    'list-inactiveSelectionBackground': theme === 'dark' ? '#37373d' : 'transparent',
    ...WAVE_THEMES[theme],
    ...prefixed('charts-', CHARTS[theme]),
    ...prefixed('terminal-ansi', TERMINAL[theme]),
  });
}

/** The pixel that a color of the viewer gives. */
export const pixelOf = (page: Page, name: string): Promise<string> =>
  page.evaluate((property) => {
    const root = document.getElementById('waveform-root')!;
    const context = document.createElement('canvas').getContext('2d')!;
    context.fillStyle = getComputedStyle(root).getPropertyValue(`--wave-${property}`);
    context.fillRect(0, 0, 1, 1);
    return context.getImageData(0, 0, 1, 1).data.join();
  }, name);

/** Which of some colors of the viewer the wave of a row has. */
export async function inkOf(page: Page, name: string, ...colors: string[]): Promise<string[]> {
  const { y, height } = (await named(page, name).boundingBox())!;
  const pixels = await page.locator('.wave-pane canvas').evaluate(
    (element, area) => {
      const canvas = element as HTMLCanvasElement;
      const top = area.y - canvas.getBoundingClientRect().top;
      const { data } = canvas.getContext('2d')!.getImageData(0, top, canvas.width, area.height);
      const found = new Set<string>();
      for (let at = 0; at < data.length; at += 4) {
        found.add(data.subarray(at, at + 4).join());
      }
      return [...found];
    },
    { y, height }
  );
  const wanted = await Promise.all(colors.map((color) => pixelOf(page, color)));
  return colors.filter((_, at) => pixels.includes(wanted[at]));
}
