/** How the rows of the waves show which of them are groups, and what is in these. */

import { expect, test, type Page } from '@playwright/test';
import type { LayoutRow } from '../../shared/waveLayout';
import { openTheme } from './waveformInk';
import { boxOf, named } from './waveformDragPage';
import { design, harness, openRun, WAVE_THEMES } from './waveformPage';

const DESIGN = design(['u', ['a', 'b', 'c', 'd']]);
const signal = (name: string) => ({ signal: `tb.u.${name}` });
/** a, G1 (b, G2 (c)), d */
const LAYOUT = [
  signal('a'),
  { group: 'G1', rows: [signal('b'), { group: 'G2', rows: [signal('c')] }] },
  signal('d'),
];

async function open(page: Page): Promise<void> {
  await page.goto(harness);
  await openRun(page, 1, DESIGN, { layout: LAYOUT });
  await expect(named(page, 'd')).toBeVisible();
}

/** Where the text of a name starts, from the left end of the rows. */
async function nameStart(page: Page, name: string): Promise<number> {
  const row = await boxOf(named(page, name));
  const text = named(page, name).locator('.wave-signal-name, .wave-group-name');
  return Math.round((await boxOf(text)).x - row.x);
}

/** The colors on screen at the right end of a row in the table and in the waves. */
async function backgrounds(page: Page, name: string): Promise<string[]> {
  const { x, y, width } = await boxOf(named(page, name));
  const canvas = await boxOf(page.locator('.wave-pane canvas'));
  const places = [x + width - 6, canvas.x + canvas.width - 6];
  const colors: string[] = [];
  for (const left of places) {
    const clip = { x: Math.round(left), y: Math.round(y) + 2, width: 1, height: 1 };
    colors.push((await page.screenshot({ clip })).toString('base64'));
  }
  return colors;
}

test('start the names in a group to the right of its name', async ({ page }) => {
  await open(page);
  const starts: Record<string, number> = {};
  for (const name of ['a', 'G1', 'b', 'G2', 'c', 'd']) {
    starts[name] = await nameStart(page, name);
  }
  expect(starts).toEqual({ a: 24, G1: 24, b: 40, G2: 40, c: 56, d: 24 });
});

/** Where the lines of groups are in a row, from its left end: columns unlike the one before. */
async function guides(page: Page, name: string, part: number): Promise<number[]> {
  const { x, y, height } = await boxOf(named(page, name));
  const top = Math.round(y + (height - 1) * part);
  const shot = await page.screenshot({ clip: { x, y: top, width: 40, height: 1 } });
  return page.evaluate(
    async (url) => {
      const image = new Image();
      image.src = url;
      await image.decode();
      const context = document.createElement('canvas').getContext('2d')!;
      context.drawImage(image, 0, 0);
      const { data } = context.getImageData(0, 0, image.width, 1);
      const reds = Array.from({ length: image.width }, (_, at) => data[at * 4]);
      return reds.flatMap((red, at) => (red === reds[0] ? [] : [at]));
    },
    `data:image/png;base64,${shot.toString('base64')}`
  );
}

test('have a line below the arrow of each group around them', async ({ page }) => {
  await open(page);
  await openTheme(page, 'light');
  // The first and the last pixels of a row, so that the lines have no gaps between rows.
  for (const part of [0, 1]) {
    expect(await guides(page, 'a', part)).toEqual([]);
    expect(await guides(page, 'G1', part)).toEqual([]);
    expect(await guides(page, 'b', part)).toEqual([12]);
    expect(await guides(page, 'c', part)).toEqual([12, 28]);
  }
});

test('keep the lines of many levels in a narrow name column', async ({ page }) => {
  await page.setViewportSize({ width: 300, height: 400 });
  await page.goto(harness);
  let rows: LayoutRow[] = [signal('a')];
  for (let level = 9; level > 0; level--) {
    rows = [{ group: `L${level}`, rows }];
  }
  await openRun(page, 1, DESIGN, { layout: rows });
  const { width } = await boxOf(page.getByRole('columnheader', { name: 'Name' }));
  expect(width).toBeLessThan(9 * 16);
  const lines = await page
    .locator('.wave-row')
    .last()
    .evaluate((row) => getComputedStyle(row, '::after').width);
  expect(parseFloat(lines)).toBeCloseTo(width, 0);
});

for (const theme of Object.keys(WAVE_THEMES)) {
  test(`have a band for groups across the table and the waves: ${theme}`, async ({ page }) => {
    await open(page);
    await openTheme(page, theme);
    const [plain, plainWave] = await backgrounds(page, 'b');
    const [band, bandWave] = await backgrounds(page, 'G1');
    expect(plainWave).toBe(plain);
    expect(bandWave).toBe(band);
    expect(band).not.toBe(plain);
    expect(await backgrounds(page, 'G2')).toEqual([band, band]);
  });
}

for (const theme of ['dark', 'light']) {
  test(`show a selected group like any other selected row: ${theme}`, async ({ page }) => {
    await open(page);
    await openTheme(page, theme);
    const [band] = await backgrounds(page, 'G2');
    await named(page, 'a').click();
    await named(page, 'G2').click({ modifiers: ['ControlOrMeta'] });
    await page.mouse.move(0, 0);
    const selected = await backgrounds(page, 'G2');
    expect(selected).toEqual(await backgrounds(page, 'a'));
    expect(selected).not.toContain(band);
  });
}
