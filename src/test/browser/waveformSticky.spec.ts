/** The headers of groups that stay below the ruler while the rows of the groups scroll. */

import { expect, test, type Locator, type Page } from '@playwright/test';
import type { LayoutRow } from '../../shared/waveLayout';
import { boxOf, scroller, scrollTop } from './waveformDragPage';
import { openTheme } from './waveformInk';
import {
  cursorTime,
  design,
  harness,
  openRun,
  post,
  sendFormat,
  seriousViolations,
  STREAM,
  WAVE_THEMES,
  waves,
} from './waveformPage';

const names = (prefix: string, count: number): string[] =>
  Array.from({ length: count }, (_, at) => `${prefix}${at}`);
const DESIGN = design(['u', [...names('a', 3), ...names('b', 30), ...names('c', 40)]]);
const signals = (prefix: string, count: number): LayoutRow[] =>
  names(prefix, count).map((name) => ({ signal: `tb.u.${name}` }));
/** 0 Outer (1 a0, 2 a1, 3 Inner (4 b0 ... 33 b29), 34 a2), 35 Next (36 c0 ... 75 c39) */
const LAYOUT: LayoutRow[] = [
  {
    group: 'Outer',
    rows: [...signals('a', 2), { group: 'Inner', rows: signals('b', 30) }, { signal: 'tb.u.a2' }],
  },
  { group: 'Next', rows: signals('c', 40) },
];
const ROW = 24;
const RULER = 30;

const pinned = (page: Page, name: string): Locator =>
  page.locator('.wave-pinned-row').filter({ hasText: name });
/** The row in its own place. */
const own = (page: Page, name: string): Locator =>
  page.locator('.wave-table > .wave-row').filter({
    has: page.locator('.wave-signal-name, .wave-group-name').getByText(name, { exact: true }),
  });
/** Pixels between the ruler and the top of an element. */
const topOf = async (page: Page, item: Locator): Promise<number> =>
  (await boxOf(item)).y - (await boxOf(scroller(page))).y - RULER;
/** The pinned headers with their places, the lowest first. */
const shownPinned = (page: Page): Promise<string[]> =>
  page
    .locator('.wave-pinned-row')
    .evaluateAll((rows: HTMLElement[]) =>
      rows.map((each) => `${each.querySelector('.wave-group-name')!.textContent} ${each.offsetTop}`)
    );

/** Scrolls by a number of rows, which can have a fraction, and waits for the next frame. */
async function scrollTo(page: Page, rows: number): Promise<void> {
  await scroller(page).evaluate(
    (element, top) =>
      new Promise<void>((resolve) => {
        element.scrollTop = top;
        requestAnimationFrame(() => requestAnimationFrame(() => resolve()));
      }),
    rows * ROW
  );
}

async function open(page: Page, scrolled: number): Promise<void> {
  await page.setViewportSize({ width: 1280, height: 480 });
  await page.goto(harness);
  await openRun(page, 1, DESIGN, { layout: LAYOUT });
  // Else the first group is selected, with all of its rows.
  await own(page, 'a0').click();
  await scrollTo(page, scrolled);
}

/** The colors on screen from the ruler down, at the right ends of the table and of the waves. */
async function columns(page: Page, height: number): Promise<[string[], string[]]> {
  const table = await boxOf(waves(page));
  const canvas = await boxOf(page.locator('.wave-pane canvas'));
  const colorsAt = async (x: number): Promise<string[]> => {
    const clip = { x: Math.round(x), y: Math.round(canvas.y) + RULER, width: 1, height };
    const shot = (await page.screenshot({ clip })).toString('base64');
    return page.evaluate(async (url) => {
      const image = new Image();
      image.src = url;
      await image.decode();
      const context = document.createElement('canvas').getContext('2d')!;
      context.canvas.height = image.height;
      context.drawImage(image, 0, 0);
      const { data } = context.getImageData(0, 0, 1, image.height);
      return Array.from({ length: image.height }, (_, y) => data.slice(y * 4, y * 4 + 3).join());
    }, `data:image/png;base64,${shot}`);
  };
  return [await colorsAt(table.x + table.width - 6), await colorsAt(canvas.x + canvas.width - 6)];
}

test('stay below the ruler, the inner ones below the outer ones', async ({ page }) => {
  await open(page, 0);
  expect(await shownPinned(page)).toEqual([]);
  // The inner one is in its own place there, right below the outer one.
  await scrollTo(page, 2);
  expect(await shownPinned(page)).toEqual(['Outer 0']);
  await scrollTo(page, 10);
  expect(await shownPinned(page)).toEqual(['Inner 24', 'Outer 0']);
  await expect(pinned(page, 'Inner')).toContainText('30 signals');
  expect(await topOf(page, pinned(page, 'Inner'))).toBe(ROW);
  const name = await boxOf(pinned(page, 'Inner').locator('.wave-group-name'));
  await scrollTo(page, 0);
  expect((await boxOf(own(page, 'Inner').locator('.wave-group-name'))).x).toBe(name.x);
});

test('are pushed out by the end of their group', async ({ page }) => {
  await open(page, 32.5);
  expect(await shownPinned(page)).toEqual(['Inner 12', 'Outer 0']);
  await scrollTo(page, 34.25);
  expect(await shownPinned(page)).toEqual(['Outer -6']);
  // The header of the table is above it.
  const { x, y } = await boxOf(scroller(page));
  const hit = await page.evaluate(
    ([left, top]) => document.elementFromPoint(left, top)!.closest('[role="row"]')!.ariaRowIndex,
    [x + 60, y + RULER - 3]
  );
  expect(hit).toBe('1');
  await scrollTo(page, 40);
  expect(await shownPinned(page)).toEqual(['Next 0']);
});

for (const theme of Object.keys(WAVE_THEMES)) {
  test(`go on in the waves, and hide the rows behind them: ${theme}`, async ({ page }) => {
    await open(page, 0);
    await openTheme(page, theme);
    await page.mouse.move(0, 0);
    const [[band]] = await columns(page, 1);
    // Two headers in place, the inner one pushed, and the outer one pushed.
    for (const [scrolled, height] of [
      [10.25, 48],
      [32.5, 36],
      [34.25, 18],
    ]) {
      await scrollTo(page, scrolled);
      const [table, wave] = await columns(page, 96);
      expect(wave).toEqual(table);
      const lineAt = height - 1;
      expect(new Set(table.slice(0, lineAt))).toEqual(new Set([band]));
      expect(table[lineAt]).not.toBe(band);
    }
    expect(await seriousViolations(page)).toEqual([]);
  });
}

test('have the color of the selection in both parts', async ({ page }) => {
  await open(page, 0);
  await openTheme(page, 'light');
  const [[band]] = await columns(page, ROW);
  await own(page, 'Inner').click();
  // Only the table shows the focus.
  await waves(page).blur();
  await scrollTo(page, 10);
  await page.mouse.move(0, 0);
  const [table, wave] = await columns(page, 96);
  expect(table[10]).toBe(band);
  expect(table[ROW + 10]).not.toBe(band);
  expect(wave).toEqual(table);
});

test('are copies without ids', async ({ page }) => {
  // The own rows of the headers are still rendered, just above the view.
  await open(page, 4.5);
  expect(await shownPinned(page)).toEqual(['Inner 24', 'Outer 0']);
  await expect(own(page, 'Inner')).toHaveCount(1);
  const ids = await page
    .locator('[id]')
    .evaluateAll((elements) => elements.map((each) => each.id).filter((id) => id !== ''));
  expect(new Set(ids).size).toBe(ids.length);
  await expect(page.getByRole('row', { name: 'Inner' })).toHaveCount(1);
});

test('go to the start of their group with a click, and stay in place', async ({ page }) => {
  await open(page, 20);
  const before = await topOf(page, pinned(page, 'Inner'));
  await pinned(page, 'Inner').click();
  await expect(pinned(page, 'Inner')).toHaveCount(0);
  expect(await topOf(page, own(page, 'Inner'))).toBe(before);
  await expect(own(page, 'Inner')).toHaveAttribute('aria-selected', 'true');
  await expect(own(page, 'Outer')).toHaveAttribute('aria-selected', 'false');
  await expect(waves(page)).toBeFocused();
  expect(await topOf(page, own(page, 'b0'))).toBe(2 * ROW);
  await pinned(page, 'Outer').click({ modifiers: ['ControlOrMeta'] });
  await expect(own(page, 'Outer')).toHaveAttribute('aria-selected', 'true');
  expect(await scrollTop(page)).toBe(0);
});

test('collapse with their arrow', async ({ page }) => {
  await open(page, 20);
  await pinned(page, 'Inner').locator('.wave-twistie').click();
  await expect(own(page, 'Inner')).toHaveAttribute('aria-expanded', 'false');
  await expect(own(page, 'Inner')).toHaveAttribute('aria-selected', 'true');
  expect(await topOf(page, own(page, 'Inner'))).toBe(ROW);
  expect(await topOf(page, own(page, 'a2'))).toBe(2 * ROW);
});

test('can be renamed with a double-click', async ({ page }) => {
  await open(page, 20);
  await pinned(page, 'Inner').locator('.wave-group-name').dblclick();
  const input = page.getByRole('textbox', { name: 'Name of the group' });
  await expect(input).toBeFocused();
  expect(await topOf(page, own(page, 'b0'))).toBe(2 * ROW);
  await input.fill('Core');
  await input.press('Enter');
  await expect(own(page, 'Core')).toBeVisible();
  // Out of view, only its row has the input.
  await own(page, 'Core').locator('.wave-group-name').dblclick();
  await scrollTo(page, 10);
  await expect(pinned(page, 'Core')).toBeVisible();
  await expect(page.locator('.wave-pinned-rows input')).toHaveCount(0);
  await expect(input).toBeFocused();
});

test('do not cover their own row at a zoom level', async ({ playwright }) => {
  // The size of a page of a test does not change what the browser rounds scroll positions to.
  const browser = await playwright.chromium.launch({
    args: ['--force-device-scale-factor=1.2', '--window-size=1280,600'],
  });
  const page = await browser.newPage({ viewport: null, deviceScaleFactor: undefined });
  try {
    await page.goto(harness);
    await openRun(page, 1, DESIGN, { layout: LAYOUT });
    await own(page, 'a0').click();
    await scrollTo(page, 20);
    await pinned(page, 'Inner').locator('.wave-group-name').dblclick();
    const input = page.getByRole('textbox', { name: 'Name of the group' });
    await expect(input).toBeFocused();
    expect(await scrollTop(page)).toBeCloseTo(48.33, 1);
    const isOnTop = await input.evaluate((element) => {
      const { left, top, width, height } = element.getBoundingClientRect();
      return document.elementFromPoint(left + width / 2, top + height / 2) === element;
    });
    expect(isOnTop).toBe(true);
  } finally {
    await browser.close();
  }
});

test('take the click that ends the editing of a name', async ({ page }) => {
  await open(page, 30);
  await own(page, 'Next').locator('.wave-group-name').dblclick();
  await page.keyboard.type('Last');
  await scrollTo(page, 20);
  await pinned(page, 'Inner').click();
  await expect(page.getByRole('textbox', { name: 'Name of the group' })).toHaveCount(0);
  await expect(own(page, 'Inner')).toHaveAttribute('data-active', 'true');
  expect(await topOf(page, own(page, 'Inner'))).toBe(ROW);
  await scrollTo(page, 33);
  await expect(own(page, 'Last')).toBeVisible();
});

test('keep the rows below them in place when a hidden row gets others', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 480 });
  await page.goto(harness);
  const hierarchy = design(['u', [...STREAM, ...names('b', 30)]]);
  const rows = [{ signal: 'tb.u.s_tdata[7:0]' }, ...signals('b', 30)];
  await openRun(page, 1, hierarchy, { layout: [{ group: 'G', rows }] });
  await own(page, 'b0').click();
  // The data is behind the header, and b0 is the first row in view.
  await scrollTo(page, 1);
  expect(await shownPinned(page)).toEqual(['G 0']);
  expect(await topOf(page, own(page, 'b0'))).toBe(ROW);
  await sendFormat(page, 1);
  await expect(waves(page)).toHaveAttribute('aria-rowcount', '36');
  expect(await topOf(page, own(page, 'b0'))).toBe(ROW);
  await post(page, { type: 'packetFormats', formats: [{ stream: 0 }] });
  await expect(waves(page)).toHaveAttribute('aria-rowcount', '33');
  expect(await topOf(page, own(page, 'b0'))).toBe(ROW);
});

test('show the focus once when the active row is one of them', async ({ page }) => {
  await open(page, 0);
  await page.keyboard.press('ArrowUp');
  await expect(own(page, 'Outer')).toHaveAttribute('data-active', 'true');
  const outline = (item: Locator): Promise<string> =>
    item.evaluate((element) => getComputedStyle(element).outlineStyle);
  const header = page.locator('.wave-table-header');
  await scrollTo(page, 20);
  await expect(own(page, 'Outer')).toHaveCount(0);
  expect(await outline(pinned(page, 'Outer').locator('.wave-row'))).toBe('solid');
  expect(await outline(header)).toBe('none');
  // Its group is out of view.
  await scrollTo(page, 45);
  expect(await outline(header)).toBe('solid');
});

test('move without the rows', async ({ page }) => {
  await open(page, 0);
  // With a height of whole rows, the same rows are in view until the next one is the first.
  const height = await scroller(page).evaluate((element) => element.clientHeight);
  await page.setViewportSize({ width: 1280, height: 480 + ROW - (height % ROW) });
  await scrollTo(page, 32 + 1 / ROW);
  expect(await shownPinned(page)).toEqual(['Inner 23', 'Outer 0']);
  await waves(page).evaluate((grid) => {
    const changes: string[] = [];
    Object.assign(window, { changes });
    new MutationObserver((records) => {
      for (const { target } of records) {
        const element = target instanceof Element ? target : target.parentElement;
        changes.push(element?.closest('.wave-pinned-rows') ? 'pinned' : 'row');
      }
    }).observe(grid, { subtree: true, childList: true, attributes: true, characterData: true });
  });
  for (const pixels of [4, 9, 17]) {
    await scrollTo(page, 32 + pixels / ROW);
    expect(await shownPinned(page)).toEqual([`Inner ${ROW - pixels}`, 'Outer 0']);
  }
  const changes = await page.evaluate(() => (window as unknown as { changes: string[] }).changes);
  expect(changes).toEqual(['pinned', 'pinned', 'pinned']);
});

test('have the menu of a row', async ({ page }) => {
  await open(page, 20);
  await pinned(page, 'Inner').click({ button: 'right' });
  await expect(page.getByRole('menu')).toBeVisible();
  await expect(own(page, 'Inner')).toHaveAttribute('aria-selected', 'true');
  expect(await topOf(page, own(page, 'Inner'))).toBe(ROW);
  await page.getByRole('menuitem', { name: /^Ungroup/ }).click();
  await expect(own(page, 'Inner')).toHaveCount(0);
});

test('never hide the active row', async ({ page }) => {
  await open(page, 0);
  const checkPlace = async (): Promise<void> => {
    // All at once, as the headers can change with each frame.
    const [hidden, top, bottom, end] = await scroller(page).evaluate(async (element) => {
      await new Promise((resolve) => requestAnimationFrame(() => setTimeout(resolve)));
      const box = (selector: string) => element.querySelector(selector)?.getBoundingClientRect();
      const row = box('.wave-table > .wave-row[data-active="true"]')!;
      const lowest = box('.wave-pinned-row') ?? box('.wave-table-header')!;
      return [lowest.bottom, row.top, row.bottom, element.getBoundingClientRect().bottom];
    });
    expect(top).toBeGreaterThanOrEqual(hidden);
    expect(bottom).toBeLessThanOrEqual(end);
  };
  for (const [key, steps] of [
    ['ArrowDown', 40],
    ['ArrowUp', 41],
  ] as const) {
    for (let step = 0; step < steps; step++) {
      await page.keyboard.press(key);
      await checkPlace();
    }
  }
  await expect(own(page, 'Outer')).toHaveAttribute('data-active', 'true');
});

test('hide rows that get no label then', async ({ page }) => {
  await open(page, 20.25);
  await page.keyboard.press('s');
  const labels = page.locator('.wave-label');
  await expect(labels.first()).toBeVisible();
  const { y } = await boxOf(scroller(page));
  const tops = await labels.evaluateAll((all) => all.map((each) => each.getBoundingClientRect().y));
  // b18 is half in view, and b17 is not.
  expect(Math.min(...tops) - y - RULER).toBe(1.75 * ROW + 4);
});

test('give no label to a row that they stand for', async ({ page }) => {
  // More than half of Inner is below the header of Outer, but behind its own copy.
  await open(page, 2.25);
  expect(await shownPinned(page)).toEqual(['Inner 24', 'Outer 0']);
  await page.keyboard.press('s');
  const labels = page.locator('.wave-label');
  await expect(labels.first()).toBeVisible();
  const { y } = await boxOf(scroller(page));
  const tops = await labels.evaluateAll((all) => all.map((each) => each.getBoundingClientRect().y));
  expect(Math.min(...tops) - y - RULER).toBe(1.75 * ROW + 4);
});

test('only place the cursor with a click in the waves', async ({ page }) => {
  await open(page, 20);
  const { x, y, width } = await boxOf(page.locator('.wave-pane'));
  await page.mouse.click(x + width / 2, y + RULER + ROW * 1.5);
  await expect(cursorTime(page, 1)).toHaveText('500 ns');
  expect(await scrollTop(page)).toBe(20 * ROW);
  await expect(page.locator('.wave-row[aria-selected="true"]')).toHaveCount(0);
  await expect(waves(page)).toBeFocused();
  // Right below them is a row.
  await page.mouse.click(x + width / 2, y + RULER + ROW * 2.5);
  await expect(own(page, 'b18')).toHaveAttribute('data-active', 'true');
  expect(await scrollTop(page)).toBe(20 * ROW);
});

test('are out of the way of a drag, and start none', async ({ page }) => {
  await open(page, 20);
  const header = await boxOf(pinned(page, 'Inner'));
  await page.mouse.move(header.x + 60, header.y + 12);
  await page.mouse.down();
  await page.mouse.move(header.x + 60, header.y + 100, { steps: 3 });
  await expect(page.locator('.wave-drag-label')).toHaveCount(0);
  await page.mouse.up();
  expect(await scrollTop(page)).toBe(20 * ROW);

  const from = await boxOf(own(page, 'b20'));
  await page.mouse.move(from.x + 60, from.y + 12);
  await page.mouse.down();
  await page.mouse.move(from.x + 60, from.y + 40, { steps: 3 });
  await expect(page.locator('.wave-drag-label')).toBeVisible();
  await expect(page.locator('.wave-pinned-row')).toHaveCount(0);
  const [table, wave] = await columns(page, 48);
  expect(wave).toEqual(table);
  expect(new Set(table).size).toBe(1);
  await page.keyboard.press('Escape');
  await expect(page.locator('.wave-pinned-row')).toHaveCount(2);
  await page.mouse.up();
});
