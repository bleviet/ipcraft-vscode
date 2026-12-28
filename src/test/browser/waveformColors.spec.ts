/** Giving waves a color in the context menus of the rows and of the waves. */

import { expect, test, type Locator, type Page } from '@playwright/test';
import { LAYOUT_COLORS, type LayoutRow } from '../../shared/waveLayout';
import { named, selected } from './waveformDragPage';
import {
  design,
  harness,
  openRun,
  row,
  sentOf,
  seriousViolations,
  setTheme,
  WAVE_THEMES,
  waves,
} from './waveformPage';

const DESIGN = design(['u', ['a', 'data_b', 'c', 'd']]);
/** a, G1 (data_b, c), Rest, d */
const ROWS: LayoutRow[] = [
  { signal: 'tb.u.a' },
  { group: 'G1', rows: [{ signal: 'tb.u.data_b[7:0]' }, { signal: 'tb.u.c' }] },
  { divider: 'Rest' },
  { signal: 'tb.u.d' },
];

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

async function openTheme(page: Page, theme: string): Promise<void> {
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

/** Every signal has a known value at first, x from 300 to 500, z up to 700, and is known again. */
async function open(page: Page, layout = ROWS, theme = 'dark'): Promise<void> {
  await page.goto(harness);
  await openRun(page, 1, DESIGN, { layout });
  await openTheme(page, theme);
  await page.evaluate(() => {
    const signals = [1, 8, 1, 1].map((width, signalId) => ({
      ...{ signalId, kind: 'logic', width, times: Float64Array.of(0, 300, 500, 700) },
      values: Uint8Array.from(
        ['1', 'x', 'z', '0'].flatMap((bit) => Array<number>(width).fill(bit.charCodeAt(0)))
      ),
    }));
    window.postMessage({ type: 'signals', signals }, '*');
  });
  await expect(page.getByText('Loading')).toHaveCount(0);
}

/** The pixel that a color of the viewer gives. */
const pixelOf = (page: Page, name: string): Promise<string> =>
  page.evaluate((property) => {
    const root = document.getElementById('waveform-root')!;
    const context = document.createElement('canvas').getContext('2d')!;
    context.fillStyle = getComputedStyle(root).getPropertyValue(`--wave-${property}`);
    context.fillRect(0, 0, 1, 1);
    return context.getImageData(0, 0, 1, 1).data.join();
  }, name);

/** Which of some colors of the viewer the wave of a row has. */
async function inkOf(page: Page, name: string, ...colors: string[]): Promise<string[]> {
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

const swatch = (page: Page, name: string): Locator =>
  page.getByRole('group', { name: 'Color' }).getByRole('menuitemradio', { name });
const item = (page: Page, name: string): Locator => page.getByRole('menuitem', { name });
const activeInMenu = (page: Page): Promise<string | null> =>
  page.getByRole('menu').evaluate((menu) => {
    const active = document.getElementById(menu.getAttribute('aria-activedescendant')!);
    return active && (active.getAttribute('aria-label') ?? active.textContent);
  });

test('colors a wave by mouse, but not its unknown and high-impedance values', async ({ page }) => {
  await open(page);
  const ALL = ['scalar', 'lane', 'color-magenta', 'unknown', 'high-z'];
  await expect.poll(() => inkOf(page, 'a', ...ALL)).toEqual(['scalar', 'unknown', 'high-z']);
  await expect
    .poll(() => inkOf(page, 'data_b[7:0]', ...ALL))
    .toEqual(['lane', 'unknown', 'high-z']);
  await expect(named(page, 'a')).not.toHaveAttribute('data-color');

  await named(page, 'a').click();
  await named(page, 'G1').click({ modifiers: ['ControlOrMeta'], button: 'left' });
  await named(page, 'G1').click({ button: 'right' });
  await swatch(page, 'Magenta').click();
  await expect(page.getByRole('menu')).toHaveCount(0);
  await expect(waves(page)).toBeFocused();
  for (const name of ['a', 'data_b[7:0]', 'c']) {
    await expect
      .poll(() => inkOf(page, name, ...ALL))
      .toEqual(['color-magenta', 'unknown', 'high-z']);
  }
  expect(await inkOf(page, 'd', ...ALL)).toEqual(['scalar', 'unknown', 'high-z']);

  // The bar at the left end of the row.
  const bar = await named(page, 'c').evaluate((each) => {
    const { width, height, left, backgroundColor } = getComputedStyle(each, '::before');
    const context = document.createElement('canvas').getContext('2d')!;
    context.fillStyle = backgroundColor;
    context.fillRect(0, 0, 1, 1);
    return { width, height, left, pixel: context.getImageData(0, 0, 1, 1).data.join() };
  });
  const pixel = await pixelOf(page, 'color-magenta');
  expect(bar).toEqual({ width: '3px', height: '24px', left: '0px', pixel });

  await page.keyboard.press('ControlOrMeta+z');
  await expect
    .poll(() => inkOf(page, 'data_b[7:0]', ...ALL))
    .toEqual(['lane', 'unknown', 'high-z']);
  await expect(page.getByRole('button', { name: /^Undo/ })).toBeDisabled();
});

test('is chosen by keyboard alone, saved, and cleared', async ({ page }) => {
  await open(page);
  await named(page, 'a').click();
  await page.keyboard.press('Shift+F10');
  // Nothing in the line takes a stray Enter.
  expect(await activeInMenu(page)).toMatch(/^Group/);
  await expect(item(page, 'Clear color')).toHaveAttribute('aria-disabled', 'true');
  // Above "Remove".
  await page.keyboard.press('End');
  await page.keyboard.press('ArrowUp');
  expect(await activeInMenu(page)).toBe('Orange');
  await page.keyboard.press('ArrowLeft');
  expect(await activeInMenu(page)).toBe('Gray');
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('ArrowRight');
  expect(await activeInMenu(page)).toBe('Cyan');
  await page.keyboard.press('Enter');
  await expect(named(page, 'a')).toHaveAttribute('data-color', 'cyan');
  await expect.poll(() => inkOf(page, 'a', 'scalar', 'color-cyan')).toEqual(['color-cyan']);
  await expect(waves(page)).toBeFocused();
  await page.keyboard.press('ControlOrMeta+s');
  await expect
    .poll(() => sentOf(page, 'saveLayout'))
    .toMatchObject([{ rows: [{ signal: 'tb.u.a', color: 'cyan' }, ...ROWS.slice(1)] }]);

  // The line starts at the color that the selection has.
  await page.keyboard.press('Shift+F10');
  await expect(swatch(page, 'Cyan')).toHaveAttribute('aria-checked', 'true');
  await page.keyboard.press('End');
  await page.keyboard.press('ArrowUp');
  await page.keyboard.press('ArrowUp');
  expect(await activeInMenu(page)).toBe('Cyan');
  await page.keyboard.press('ArrowDown');
  expect(await activeInMenu(page)).toBe('Clear color');
  await page.keyboard.press('Space');
  await expect(named(page, 'a')).not.toHaveAttribute('data-color');
  await expect.poll(() => inkOf(page, 'a', 'scalar', 'color-cyan')).toEqual(['scalar']);
});

test('is in the menu of the waves too, for the row there or the selection', async ({ page }) => {
  await open(page, [{ signal: 'tb.u.a', color: 'green' }, ...ROWS.slice(1)]);
  await expect(named(page, 'a')).toHaveAttribute('data-color', 'green');
  const press = async (target: Locator): Promise<void> => {
    const { x } = (await page.locator('.wave-pane').boundingBox())!;
    const { y, height } = (await target.boundingBox())!;
    await page.mouse.click(x + 200, y + height / 2, { button: 'right' });
  };
  await press(named(page, 'd'));
  await expect(swatch(page, 'Green')).toHaveAttribute('aria-checked', 'false');
  await swatch(page, 'Blue').click();
  await expect(named(page, 'd')).toHaveAttribute('data-color', 'blue');
  await expect(named(page, 'a')).toHaveAttribute('data-color', 'green');

  await named(page, 'a').click({ modifiers: ['ControlOrMeta'] });
  expect(await selected(page)).toEqual(['a', 'd']);
  await press(named(page, 'd'));
  // They have different ones.
  await expect(page.locator('.wave-swatch[aria-checked="true"]')).toHaveCount(0);
  await swatch(page, 'Gray').click();
  await expect(page.locator('.wave-row[data-color="gray"]')).toHaveCount(2);

  // Nothing to color: a divider, and the place below the rows.
  await press(row(page, 'Divider Rest'));
  await expect(swatch(page, 'Gray')).toHaveAttribute('aria-disabled', 'true');
  await swatch(page, 'Gray').click({ force: true });
  await expect(page.getByRole('menu')).toBeVisible();
  await page.keyboard.press('Escape');
  await named(page, 'a').click();
  const pane = (await page.locator('.wave-pane').boundingBox())!;
  await page.mouse.click(pane.x + 200, pane.y + pane.height - 20, { button: 'right' });
  await expect(swatch(page, 'Gray')).toHaveAttribute('aria-disabled', 'true');
  await expect(item(page, 'Clear color')).toHaveAttribute('aria-disabled', 'true');
});

for (const theme of Object.keys(WAVE_THEMES)) {
  test(`has enough contrast, and no serious accessibility violations: ${theme}`, async ({
    page,
  }) => {
    await open(page, ROWS, theme);
    const luminance = (pixel: string): number => {
      const [r, g, b] = pixel.split(',').map((level) => {
        const part = Number(level) / 255;
        return part <= 0.04045 ? part / 12.92 : ((part + 0.055) / 1.055) ** 2.4;
      });
      return 0.2126 * r + 0.7152 * g + 0.0722 * b;
    };
    const background = await pixelOf(page, 'background');
    const selection = await pixelOf(page, 'selection');
    // The selection color can be transparent.
    const behind = [background, selection.endsWith(',0') ? background : selection];
    const pixels = await Promise.all(LAYOUT_COLORS.map((color) => pixelOf(page, `color-${color}`)));
    expect(new Set(pixels).size).toBe(LAYOUT_COLORS.length);
    for (const pixel of pixels) {
      for (const each of behind) {
        const [low, high] = [luminance(pixel), luminance(each)].sort((a, b) => a - b);
        expect((high + 0.05) / (low + 0.05)).toBeGreaterThanOrEqual(3);
      }
    }
    await named(page, 'a').click({ button: 'right' });
    await swatch(page, 'Blue').click();
    await named(page, 'a').click({ button: 'right' });
    await expect(swatch(page, 'Blue')).toHaveAttribute('aria-checked', 'true');
    expect(await seriousViolations(page)).toEqual([]);
  });
}
