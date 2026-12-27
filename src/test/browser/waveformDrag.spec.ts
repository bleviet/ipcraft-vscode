/** Moving the rows of the waves by drag and drop, and with Alt+Up and Alt+Down. */

import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Locator, type Page } from '@playwright/test';
import type { LayoutRow } from '../../shared/waveLayout';
import {
  BYTE,
  design,
  harness,
  idOf,
  openRun,
  post,
  row,
  sendFormat,
  sendSignals,
  sentOf,
  shownRows,
  STREAM,
  waves,
} from './waveformPage';

const LONG = Array.from({ length: 200 }, (_, i) => `s_${i}`);
const DESIGN = design(['u', ['a', 'b', 'c', 'd', 'e', 'f']], ['v', LONG], ['w', STREAM]);
const signals = (...names: string[]): LayoutRow[] =>
  names.map((name) => ({ signal: `tb.${name}` }));

/** a, G1 (b, G2 (c)), Rest, d, G3- (e), f */
const ROWS: LayoutRow[] = [
  ...signals('u.a'),
  { group: 'G1', rows: [...signals('u.b'), { group: 'G2', rows: signals('u.c') }] },
  { divider: 'Rest' },
  ...signals('u.d'),
  { group: 'G3', collapsed: true, rows: signals('u.e') },
  ...signals('u.f'),
];
const SHOWN = [...['1 a', '1 G1', '2 b', '2 G2', '3 c', '1 Divider Rest', '1 d', '1 G3', '1 f']];

async function open(page: Page, layout = ROWS): Promise<void> {
  await page.goto(harness);
  await openRun(page, 1, DESIGN, { layout });
  await expect(page.locator('.wave-row').first()).toBeVisible();
}

const expectRows = (page: Page, rows: string[]): Promise<void> =>
  expect.poll(() => shownRows(page)).toEqual(rows);
/** The row of a signal or a group; the names here are also parts of others. */
const named = (page: Page, name: string): Locator =>
  page.locator('.wave-row').filter({
    has: page.locator('.wave-signal-name, .wave-group-name').getByText(name, { exact: true }),
  });
const selected = (page: Page): Promise<string[]> =>
  page
    .locator('.wave-row[aria-selected="true"]')
    .evaluateAll((rows) =>
      rows
        .sort((a, b) => Number(a.ariaRowIndex) - Number(b.ariaRowIndex))
        .map(
          (each) => each.querySelector('.wave-signal-name, .wave-group-name')?.textContent ?? '|'
        )
    );
const line = (page: Page): Locator => page.locator('.wave-drop-line');
const label = (page: Page): Locator => page.locator('.wave-drag-label');
const target = (page: Page): Locator => page.locator('.wave-drop-target');
const scroller = (page: Page): Locator => page.locator('.wave-scroller');
const scrollTop = (page: Page): Promise<number> =>
  scroller(page).evaluate((element) => element.scrollTop);
const boxOf = async (item: Locator) => (await item.boundingBox())!;

/** A point at a part of the height of a row; `x` from the left end of the rows. */
async function pointIn(item: Locator, part: number, x = 60): Promise<[number, number]> {
  const box = await boxOf(item);
  return [box.x + x, box.y + box.height * part];
}
/** Presses a row and takes it to a point, but does not release it. */
async function drag(page: Page, from: Locator, to: [number, number]): Promise<void> {
  await page.mouse.move(...(await pointIn(from, 0.5)));
  await page.mouse.down();
  await page.mouse.move(...to, { steps: 3 });
}
const TOP = 0.2;
const BOTTOM = 0.8;
/** The first level of names, and the one in a group. */
const OUTSIDE = 8;
const INSIDE = 24;

test('drags a row, shows where it lands, and drops it there', async ({ page }) => {
  await open(page);
  const table = waves(page);
  await drag(page, named(page, 'f'), await pointIn(named(page, 'a'), BOTTOM));
  await expect(label(page)).toHaveText('f');
  await expect(named(page, 'f')).toHaveCSS('opacity', '0.4');
  await expect(named(page, 'a')).toHaveCSS('opacity', '1');
  await expect(table).toHaveCSS('cursor', 'grabbing');
  await expect(target(page)).toHaveCount(0);
  const [a, first] = [await boxOf(named(page, 'a')), await boxOf(line(page))];
  expect(first.y + first.height / 2).toBe(a.y + a.height);
  expect(first.x).toBe(a.x + OUTSIDE);
  // Over the waves too.
  const pane = await boxOf(page.locator('.wave-pane'));
  expect(first.x + first.width).toBe(pane.x + pane.width);

  const [x, y] = await pointIn(named(page, 'b'), TOP);
  await page.mouse.move(x, y);
  await expect(target(page)).toBeVisible();
  expect((await boxOf(target(page))).y).toBe((await boxOf(named(page, 'G1'))).y);
  expect((await boxOf(line(page))).x).toBe(a.x + INSIDE);
  const text = await boxOf(label(page));
  expect([text.x - x, text.y - y].map(Math.round)).toEqual([12, 12]);

  // The rows stay as they are until the release.
  await expectRows(page, SHOWN);
  await page.mouse.up();
  await expectRows(page, [...['1 a', '1 G1', '2 f'], ...SHOWN.slice(2, -1)]);
  expect(await selected(page)).toEqual(['f']);
  await expect(label(page)).toHaveCount(0);
  await expect(line(page)).toHaveCount(0);
  await expect(named(page, 'f')).toHaveCSS('opacity', '1');
  await expect(table).toHaveCSS('cursor', 'auto');
  await expect(table).toBeFocused();
});

test('is a click up to three pixels, and shows no line where nothing changes', async ({ page }) => {
  await open(page);
  const [x, y] = await pointIn(named(page, 'd'), 0.5);
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x, y + 3);
  await expect(label(page)).toHaveCount(0);
  await page.mouse.move(x, y + 4);
  await expect(label(page)).toHaveText('d');
  await expect(line(page)).toHaveCount(0);
  await expect(waves(page)).toHaveCSS('cursor', 'no-drop');
  await page.mouse.up();
  await expectRows(page, SHOWN);
  await expect(page.getByRole('button', { name: /^Undo/ })).toBeDisabled();
});

test('drags all selected rows as one block, in one undo step', async ({ page }) => {
  await open(page);
  await named(page, 'f').click();
  await named(page, 'b').click({ modifiers: ['Control'] });
  await row(page, 'Divider Rest').click({ modifiers: ['Control'] });
  await drag(page, named(page, 'b'), await pointIn(named(page, 'a'), TOP));
  await expect(label(page)).toHaveText('3 rows');
  await page.mouse.up();
  const moved = ['1 b', '1 Divider Rest', '1 f', '1 a', '1 G1', '2 G2', '3 c', '1 d', '1 G3'];
  await expectRows(page, moved);
  expect(await selected(page)).toEqual(['b', '|', 'f']);
  await page.keyboard.press('Control+z');
  await expectRows(page, SHOWN);
  expect(await selected(page)).toEqual(['b', '|', 'f']);
  await page.keyboard.press('Control+y');
  await expectRows(page, moved);
});

test('drags a group with its rows, but not into itself', async ({ page }) => {
  await open(page);
  await drag(page, named(page, 'G1'), await pointIn(named(page, 'c'), TOP));
  await expect(label(page)).toHaveText('G1');
  await expect(line(page)).toHaveCount(0);
  for (const name of ['G1', 'b', 'G2', 'c']) {
    await expect(named(page, name)).toHaveCSS('opacity', '0.4');
  }
  await page.mouse.move(...(await pointIn(named(page, 'G3'), BOTTOM)));
  await page.mouse.up();
  await expectRows(page, [
    ...['1 a', '1 Divider Rest', '1 d', '1 G3', '1 G1', '2 b', '2 G2', '3 c', '1 f'],
  ]);
  expect(await selected(page)).toEqual(['G1', 'b', 'G2', 'c']);
});

test('drags a row alone out of the only selected group', async ({ page }) => {
  await open(page);
  await named(page, 'G1').click();
  expect(await selected(page)).toEqual(['G1', 'b', 'G2', 'c']);
  await drag(page, named(page, 'b'), await pointIn(named(page, 'a'), TOP));
  await expect(label(page)).toHaveText('b');
  expect(await selected(page)).toEqual(['b']);
  await page.mouse.up();
  await expectRows(page, ['1 b', '1 a', '1 G1', '2 G2', ...SHOWN.slice(4)]);

  // A group in it too, with its rows.
  await named(page, 'G1').click();
  await drag(page, named(page, 'G2'), await pointIn(named(page, 'a'), TOP));
  await page.mouse.up();
  await expectRows(page, ['1 b', '1 G2', '2 c', '1 a', ...SHOWN.slice(5)]);
  expect(await selected(page)).toEqual(['G2', 'c']);
});

test('drags all of several selected groups by a row in one of them', async ({ page }) => {
  await open(page);
  await named(page, 'G1').click();
  await named(page, 'f').click({ modifiers: ['Control'] });
  await drag(page, named(page, 'b'), await pointIn(named(page, 'a'), TOP));
  await expect(label(page)).toHaveText('2 rows');
  await page.mouse.up();
  await expectRows(page, ['1 G1', '2 b', '2 G2', '3 c', '1 f', '1 a', ...SHOWN.slice(5, -1)]);
});

test('goes into and out of groups by the place of the pointer', async ({ page }) => {
  await open(page);
  // After the last row of both groups: the more to the left, the further outside.
  await drag(page, named(page, 'd'), await pointIn(named(page, 'c'), BOTTOM, 200));
  const lineAt = async (): Promise<number> =>
    (await boxOf(line(page))).x - (await boxOf(waves(page))).x;
  expect(await lineAt()).toBe(40);
  await page.mouse.move(...(await pointIn(named(page, 'c'), BOTTOM, INSIDE)));
  await expect.poll(lineAt).toBe(INSIDE);
  expect((await boxOf(target(page))).y).toBe((await boxOf(named(page, 'G1'))).y);
  await page.mouse.move(...(await pointIn(named(page, 'c'), BOTTOM, OUTSIDE)));
  await expect.poll(lineAt).toBe(OUTSIDE);
  await expect(target(page)).toHaveCount(0);

  await page.mouse.move(...(await pointIn(named(page, 'G3'), 0.5)));
  expect((await boxOf(target(page))).y).toBe((await boxOf(named(page, 'G3'))).y);
  await page.mouse.up();
  await expectRows(
    page,
    SHOWN.filter((each) => each !== '1 d')
  );
  // Its header stands for what is in there now.
  expect(await selected(page)).toEqual(['G3']);
  await page.keyboard.press('Enter');
  await expectRows(page, [...SHOWN.slice(0, 6), '1 G3', '2 e', '2 d', '1 f']);

  // The last signal leaves its group.
  await drag(page, named(page, 'c'), await pointIn(named(page, 'a'), TOP));
  await page.mouse.up();
  await expectRows(page, [
    ...['1 c', '1 a', '1 G1', '2 b', '1 Divider Rest', '1 G3', '2 e', '2 d', '1 f'],
  ]);
});

test('drops below the last row at the end, and over the waves beside a row', async ({ page }) => {
  await open(page);
  const { x, y, height } = await boxOf(scroller(page));
  await drag(page, named(page, 'a'), [x + 60, y + height - 60]);
  await page.mouse.up();
  await expectRows(page, [...SHOWN.slice(1), '1 a']);
  const pane = await boxOf(page.locator('.wave-pane'));
  const [, top] = await pointIn(named(page, 'G1'), TOP);
  await drag(page, named(page, 'a'), [pane.x + 300, top]);
  await page.mouse.up();
  await expectRows(page, SHOWN);
});

test('cancels with Escape, once and without leaving the waves', async ({ page }) => {
  await open(page);
  const to = await pointIn(named(page, 'a'), TOP);
  await drag(page, named(page, 'f'), to);
  await expect(line(page)).toBeVisible();
  await page.keyboard.down('Escape');
  await expect(label(page)).toHaveCount(0);
  await expect(line(page)).toHaveCount(0);
  // The key repeats while it is held.
  await page.keyboard.down('Escape');
  await expect(waves(page)).toBeFocused();
  await page.keyboard.up('Escape');
  await page.mouse.move(to[0], to[1] + 5);
  await expect(label(page)).toHaveCount(0);
  await page.mouse.up();
  await expectRows(page, SHOWN);
  expect(await selected(page)).toEqual(['f']);
  await page.keyboard.press('Escape');
  await expect(waves(page)).not.toBeFocused();
});

test('takes no key but Escape', async ({ page }) => {
  await open(page);
  await page.evaluate(() => {
    const seen: string[] = [];
    Object.assign(window, { seen });
    window.addEventListener('keydown', ({ key }) => seen.push(key));
  });
  const slider = page.locator('.wave-slider-thumb');
  const width = (await boxOf(slider)).width;
  await drag(page, named(page, 'f'), await pointIn(named(page, 'a'), TOP));
  for (const key of ['Delete', 'g', 'i', 'b', 'ArrowDown', 'Alt+ArrowUp', 'Control+z', '/']) {
    await page.keyboard.press(key);
  }
  await expect(label(page)).toHaveText('f');
  await expectRows(page, SHOWN);
  expect((await boxOf(slider)).width).toBe(width);
  await expect(page.getByRole('tree', { name: 'Signals' })).toBeVisible();
  expect(await page.evaluate(() => (window as unknown as { seen: string[] }).seen)).toEqual([]);
  await page.mouse.up();
  await expectRows(page, ['1 f', ...SHOWN.slice(0, -1)]);
  await page.keyboard.press('i');
  await expect.poll(async () => (await boxOf(slider)).width).toBeLessThan(width);
});

test('drops where the line is when the pointer leaves the window', async ({ page }) => {
  await open(page);
  await drag(page, named(page, 'f'), [300, -40]);
  await expect(line(page)).toBeVisible();
  await page.mouse.up();
  await expectRows(page, ['1 f', ...SHOWN.slice(0, -1)]);
});

test('ends without a change when the pointer or the focus is lost', async ({ page }) => {
  await open(page);
  const ends: Record<string, () => Promise<unknown>> = {
    'the window loses the focus': () =>
      page.evaluate(() => window.dispatchEvent(new Event('blur'))),
    'the pointer is taken away': () =>
      waves(page).evaluate((grid) => grid.releasePointerCapture(1)),
    'the button was released elsewhere': () =>
      page.evaluate(() =>
        window.dispatchEvent(new PointerEvent('pointermove', { pointerId: 1, buttons: 0 }))
      ),
    'the system cancels it': () =>
      page.evaluate(() => window.dispatchEvent(new PointerEvent('pointercancel'))),
  };
  for (const [reason, lose] of Object.entries(ends)) {
    await test.step(reason, async () => {
      await drag(page, named(page, 'f'), await pointIn(named(page, 'a'), TOP));
      await expect(line(page)).toBeVisible();
      await lose();
      // The capture ends with the next event of the pointer.
      await page.mouse.move(...(await pointIn(named(page, 'a'), BOTTOM)));
      await expect(label(page)).toHaveCount(0);
      await page.mouse.up();
      await expectRows(page, SHOWN);
    });
  }
});

test('leaves clicks as they are', async ({ page }) => {
  await open(page);
  // A selected row stays with the others until the release.
  await named(page, 'a').click();
  await named(page, 'd').click({ modifiers: ['Shift'] });
  const many = ['a', 'G1', 'b', 'G2', 'c', '|', 'd'];
  expect(await selected(page)).toEqual(many);
  await named(page, 'b').hover();
  await page.mouse.down();
  await expect(named(page, 'b')).toHaveAttribute('data-active', 'true');
  expect(await selected(page)).toEqual(many);
  await page.mouse.up();
  await expect.poll(() => selected(page)).toEqual(['b']);

  // Ctrl takes a row out, which then does not drag the others.
  await named(page, 'd').click({ modifiers: ['Control'] });
  await page.keyboard.down('Control');
  await drag(page, named(page, 'b'), await pointIn(named(page, 'f'), BOTTOM));
  await page.keyboard.up('Control');
  await expect(label(page)).toHaveCount(0);
  await page.mouse.up();
  expect(await selected(page)).toEqual(['d']);
  await expectRows(page, SHOWN);

  // A double click renames, also with other rows selected before it.
  await named(page, 'd').click();
  await named(page, 'G3').click({ modifiers: ['Control'] });
  await page.locator('.wave-group-name').getByText('G3').dblclick();
  const input = page.getByRole('textbox', { name: 'Name of the group' });
  await expect(input).toBeFocused();
  expect(await selected(page)).toHaveLength(1);

  // Dragging in the input selects text.
  const { x, y, height } = await boxOf(input);
  await page.mouse.move(x + 3, y + height / 2);
  await page.mouse.down();
  await page.mouse.move(x + 60, y - 100, { steps: 3 });
  await expect(label(page)).toHaveCount(0);
  await page.mouse.up();
  await input.fill('Bus');
  // A press on another row accepts the name, and can go on as a drag.
  await drag(page, named(page, 'f'), await pointIn(named(page, 'a'), TOP));
  await page.mouse.up();
  await expectRows(page, ['1 f', ...SHOWN.slice(0, -2), '1 Bus']);
});

test('starts at no arrow, by no other button and by no touch', async ({ page }) => {
  await open(page);
  await named(page, 'a').click();
  await named(page, 'G3').click({ modifiers: ['Control'] });
  const arrow = named(page, 'G3').locator('.codicon');
  const to = await pointIn(named(page, 'a'), TOP);
  await arrow.hover();
  await page.mouse.down();
  await page.mouse.move(...to, { steps: 3 });
  await expect(label(page)).toHaveCount(0);
  await page.mouse.up();
  await expectRows(page, SHOWN);
  await arrow.click();
  await expectRows(page, [...SHOWN.slice(0, -1), '2 e', '1 f']);
  expect(await selected(page)).toEqual(['G3', 'e']);

  for (const button of ['middle', 'right'] as const) {
    await named(page, 'f').hover();
    await page.mouse.down({ button });
    await page.mouse.move(...to, { steps: 3 });
    await expect(label(page)).toHaveCount(0);
    await page.mouse.up({ button });
  }
  await page.keyboard.press('Escape');
  await named(page, 'f').evaluate((element) => {
    // The browser captures no pointer that does not exist.
    Element.prototype.setPointerCapture = () => undefined;
    const send = (type: string, clientY: number): boolean =>
      element.dispatchEvent(
        new PointerEvent(type, {
          ...{ bubbles: true, pointerId: 5, pointerType: 'touch', buttons: 1 },
          ...{ clientX: 300, clientY },
        })
      );
    send('pointerdown', 200);
    send('pointermove', 260);
  });
  expect(await selected(page)).toEqual(['f']);
  await expect(label(page)).toHaveCount(0);
});

test('opens no menu during a drag', async ({ page }) => {
  await open(page);
  await drag(page, named(page, 'f'), await pointIn(named(page, 'a'), TOP));
  await page.mouse.down({ button: 'right' });
  await page.mouse.up({ button: 'right' });
  await named(page, 'd').dispatchEvent('contextmenu');
  await expect(page.getByRole('menu')).toHaveCount(0);
  await expect(label(page)).toHaveText('f');
  await page.mouse.up();
  await expectRows(page, ['1 f', ...SHOWN.slice(0, -1)]);
  await named(page, 'd').click({ button: 'right' });
  await expect(page.getByRole('menu')).toBeVisible();
  await page.keyboard.press('Escape');

  // The primary button opens it too on some systems.
  await named(page, 'd').hover();
  await page.mouse.down();
  await named(page, 'd').dispatchEvent('contextmenu');
  await page.mouse.move(...(await pointIn(named(page, 'a'), TOP)), { steps: 3 });
  await expect(page.getByRole('menu')).toBeVisible();
  await expect(label(page)).toHaveCount(0);
  await page.mouse.up();
});

test('scrolls near the edges and with the wheel, and follows with the line', async ({ page }) => {
  await open(page, signals(...LONG.map((name) => `v.${name}`)));
  const { x, y, height } = await boxOf(scroller(page));
  await drag(page, named(page, 's_2'), [x + 60, y + height / 2]);
  await page.waitForTimeout(100);
  expect(await scrollTop(page)).toBe(0);

  // Down to the end, long after the pressed row has left the page.
  await page.mouse.move(x + 60, y + height - 4);
  await expect(named(page, 's_199')).toBeInViewport({ timeout: 20_000 });
  await expect(named(page, 's_2')).toHaveCount(0);
  const end = await scroller(page).evaluate((each) => each.scrollHeight - each.clientHeight);
  await expect.poll(() => scrollTop(page)).toBe(end);
  const last = await boxOf(line(page));
  expect(last.y + last.height).toBe(y + height);

  // Up again, and it stops in the middle.
  await page.mouse.move(x + 60, y + 32);
  await expect.poll(() => scrollTop(page)).toBeLessThan(end - 300);
  await page.mouse.move(x + 60, y + height / 2);
  await page.waitForTimeout(50);
  const stopped = await scrollTop(page);
  await page.waitForTimeout(150);
  expect(await scrollTop(page)).toBe(stopped);

  // The line stays below the pointer, on another row.
  const index = async (): Promise<number> => {
    const [first, now] = [await boxOf(line(page)), await scrollTop(page)];
    return Math.round((first.y + 1 - y - 30 + now) / 24);
  };
  const before = await index();
  await page.mouse.wheel(0, -240);
  await expect.poll(() => scrollTop(page)).toBe(stopped - 240);
  await expect.poll(index).toBe(before - 10);
  await page.mouse.up();
  await expect.poll(() => scrollTop(page)).toBe(stopped - 240);
  await expect(named(page, 's_2')).toHaveAttribute('aria-rowindex', `${before - 10 + 1}`);
});

test('does not zoom with Ctrl and the wheel during a drag', async ({ page }) => {
  await open(page);
  const slider = page.locator('.wave-slider-thumb');
  const { width } = await boxOf(slider);
  const zoomIn = async (): Promise<void> => {
    await page.keyboard.down('Control');
    await page.mouse.wheel(0, -100);
    await page.keyboard.up('Control');
    await page.waitForTimeout(100);
  };
  await drag(page, named(page, 'f'), await pointIn(named(page, 'a'), TOP));
  await zoomIn();
  expect((await boxOf(slider)).width).toBe(width);
  await expect(line(page)).toBeVisible();
  await page.mouse.up();
  await zoomIn();
  expect((await boxOf(slider)).width).toBeLessThan(width);
});

test('keeps the line below the header when its row is half in view', async ({ page }) => {
  await open(page, signals(...LONG.map((name) => `v.${name}`)));
  await scroller(page).evaluate((element) => (element.scrollTop = 40 * 24 + 8));
  const { x, y, height } = await boxOf(scroller(page));
  const inMiddle = page.locator('.wave-row').filter({ hasText: 's_50' });
  await drag(page, inMiddle, [x + 60, y + height / 2]);
  // The first row has 8 pixels above the view, and the pointer is on its upper half.
  const tops = await waves(page).evaluate(
    async (grid, [clientX, clientY]) => {
      window.dispatchEvent(
        new PointerEvent('pointermove', { pointerId: 1, buttons: 1, clientX, clientY })
      );
      await new Promise((resolve) => {
        const observer = new MutationObserver(resolve);
        observer.observe(grid.parentElement!, { subtree: true, childList: true, attributes: true });
      });
      const header = grid.querySelector('.wave-table-header')!.getBoundingClientRect();
      return [
        document.querySelector('.wave-drop-line')!.getBoundingClientRect().top,
        header.bottom,
      ];
    },
    [x + 60, y + 31]
  );
  expect(tops[0]).toBeGreaterThanOrEqual(tops[1]);
  await page.keyboard.press('Escape');
  await page.mouse.up();
});

test('draws the waves of the new order', async ({ page }) => {
  const names = ['data_0', 'data_1', 'data_2'];
  const hierarchy = design(['u', names]);
  await page.goto(harness);
  await openRun(page, 1, hierarchy, {
    layout: signals(...names.map((name) => `u.${name}${BYTE}`)),
  });
  await expect(named(page, `data_0`).or(row(page, 'data_0'))).toBeVisible();
  await sendSignals(
    page,
    names.map((name, at) => [idOf(hierarchy, name), 0x11 * (at + 1), 0xa0 + at])
  );
  const cells = page.locator('.wave-value');
  await expect(cells.last()).not.toHaveText('Loading...');
  /** The pixels of a row of the canvas, without the selected background. */
  const pixels = (index: number): Promise<string> =>
    page.locator('.wave-pane > canvas').evaluate((element, at) => {
      const canvas = element as HTMLCanvasElement;
      const top = (30 + at * 24) * window.devicePixelRatio;
      const height = 23 * window.devicePixelRatio;
      const { data } = canvas.getContext('2d')!.getImageData(0, top, canvas.width, height);
      return Array.from(data).join();
    }, index);
  await row(page, 'data_2').click();
  await page.waitForTimeout(100);
  const [zero, one] = [await pixels(0), await pixels(1)];
  expect(zero).not.toBe(one);
  await drag(page, row(page, 'data_2'), await pointIn(row(page, 'data_0'), TOP));
  await page.mouse.up();
  await expect(row(page, 'data_2')).toHaveAttribute('aria-rowindex', '2');
  await expect.poll(() => pixels(1)).toBe(zero);
  expect(await pixels(2)).toBe(one);
});

test('goes on with the rows that are left when a message changes them', async ({ page }) => {
  await open(page, [
    ...signals('u.a', `w.s_tdata${BYTE}`, 'u.b'),
    { group: 'G1', rows: signals('u.c') },
  ]);
  const data = `s_tdata${BYTE}`;
  await expect.poll(() => sentOf(page, 'streams')).toHaveLength(1);
  // The rows of a format push the others down below the pointer.
  await named(page, 'a').click();
  await named(page, 'G1').click({ modifiers: ['Control'] });
  await drag(page, named(page, 'a'), await pointIn(named(page, 'b'), BOTTOM));
  await expect(label(page)).toHaveText('2 rows');
  await sendFormat(page, 1);
  await row(page, 'high').waitFor();
  await expect(label(page)).toHaveText('2 rows');
  // The pointer is over the field now, where no signal goes.
  await expect(line(page)).toHaveCount(0);

  // Another layout has only one of them.
  await post(page, { type: 'layout', load: 1, rows: signals('u.d', 'u.a', 'u.e') });
  await expect(named(page, 'e')).toBeVisible();
  await expect(label(page)).toHaveText('a');
  await page.mouse.move(...(await pointIn(named(page, 'e'), BOTTOM)));
  await page.mouse.up();
  await expectRows(page, ['1 d', '1 e', '1 a']);

  // And this one has none.
  await drag(page, named(page, 'a'), await pointIn(named(page, 'd'), TOP));
  await expect(label(page)).toHaveText('a');
  await post(page, { type: 'layout', load: 2, rows: signals('u.f', `w.${data}`) });
  await expect(label(page)).toHaveCount(0);
  await page.mouse.up();
  await expect(line(page)).toHaveCount(0);
});

test('keeps the dragged rows in a new run, which gives others the first places', async ({
  page,
}) => {
  await open(page);
  await drag(page, named(page, 'f'), await pointIn(named(page, 'a'), TOP));
  await openRun(page, 2, design(['u', ['x', 'y', 'f', 'a', 'b', 'c', 'd', 'e']]));
  await expect(label(page)).toHaveText('f');
  await page.mouse.up();
  await expectRows(page, ['1 f', ...SHOWN.slice(0, -1)]);
});

test('moves packet rows below their data only', async ({ page }) => {
  await open(page, signals('u.a', `w.s_tdata${BYTE}`, 'u.b'));
  await expect.poll(() => sentOf(page, 'streams')).toHaveLength(1);
  await sendFormat(page, 1);
  await expectRows(page, [...['1 a', `1 s_tdata${BYTE}`, '2 block', '2 low', '2 high', '1 b']]);
  await drag(page, named(page, 'high'), await pointIn(named(page, 'a'), BOTTOM));
  await expect(line(page)).toHaveCount(0);
  await page.mouse.move(...(await pointIn(named(page, 'block'), TOP)));
  await expect(line(page)).toBeVisible();
  await page.mouse.up();
  await expectRows(page, [...['1 a', `1 s_tdata${BYTE}`, '2 high', '2 block', '2 low', '1 b']]);
});

test('moves rows with Alt+Up and Alt+Down, a held key in one step', async ({ page }) => {
  await open(page);
  const status = page.locator('.wave-main > [role="status"]');
  await named(page, 'a').click();
  await page.keyboard.press('Alt+ArrowDown');
  const inside = ['1 G1', '2 a', ...SHOWN.slice(2)];
  await expectRows(page, inside);
  await expect(status).toHaveText('Moved to position 1 of 3 in G1');
  await page.keyboard.down('Alt');
  for (let press = 0; press < 5; press++) {
    await page.keyboard.down('ArrowDown');
  }
  await page.keyboard.up('ArrowDown');
  await page.keyboard.up('Alt');
  const below = ['1 G1', '2 b', '2 G2', '3 c', '1 Divider Rest', ...SHOWN.slice(6)];
  await expectRows(page, [...below.slice(0, 4), '1 a', ...below.slice(4)]);
  await expect(status).toHaveText('Moved to position 2 of 6');
  await page.keyboard.press('Alt+ArrowUp');
  await expect(status).toHaveText('Moved to position 3 of 3 in G1');
  await named(page, 'f').click();
  await page.keyboard.press('Alt+ArrowDown');
  await expect(status).toHaveText('');
  await page.keyboard.press('Control+z');
  await expectRows(page, [...below.slice(0, 4), '1 a', ...below.slice(4)]);
  await page.keyboard.press('Control+z');
  await expectRows(page, inside);
  await page.keyboard.press('Control+z');
  await expectRows(page, SHOWN);
  expect(await selected(page)).toEqual(['a']);
});

test('scrolls to a row that Alt+Down moves out of view', async ({ page }) => {
  await open(page, signals(...LONG.map((name) => `v.${name}`)));
  await named(page, 's_0').click();
  await page.keyboard.down('Alt');
  for (let press = 0; press < 40; press++) {
    await page.keyboard.down('ArrowDown');
  }
  await page.keyboard.up('Alt');
  await expect(named(page, 's_0')).toHaveAttribute('aria-rowindex', '42');
  await expect(named(page, 's_0')).toBeInViewport({ ratio: 1 });
});

test('has no serious accessibility violations during a drag', async ({ page }) => {
  await open(page);
  await drag(page, named(page, 'f'), await pointIn(named(page, 'b'), TOP));
  await expect(target(page)).toBeVisible();
  const { violations } = await new AxeBuilder({ page })
    .include('.wave-main')
    // The dimmed rows are those that cannot be used right now.
    .exclude('[data-dragged="true"]')
    .analyze();
  expect(violations.filter(({ impact }) => impact === 'serious' || impact === 'critical')).toEqual(
    []
  );
  await page.mouse.up();
});
