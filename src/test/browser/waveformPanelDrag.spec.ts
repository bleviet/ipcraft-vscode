/** Dragging signals from the signal panel into the waves. */

import { expect, test, type Locator, type Page } from '@playwright/test';
import type { LayoutRow } from '../../shared/waveLayout';
import {
  BOTTOM,
  boxOf,
  drag,
  expectRows,
  INSIDE,
  label,
  line,
  named,
  OUTSIDE,
  pointIn,
  scroller,
  scrollTop,
  selected,
  target,
  TOP,
} from './waveformDragPage';
import { design, harness, openRun, post, searchBox, STREAM, waves } from './waveformPage';

const LONG = Array.from({ length: 200 }, (_, i) => `s_${i}`);
const DESIGN = design(['u', ['a', 'b', 'c']], ['v', LONG], ['w', STREAM], ['x', ['d', 'e', 'f']]);
const signals = (...names: string[]): LayoutRow[] =>
  names.map((name) => ({ signal: `tb.${name}` }));

/** d, G1 (e), f */
const ROWS: LayoutRow[] = [
  ...signals('x.d'),
  { group: 'G1', rows: signals('x.e') },
  ...signals('x.f'),
];
const SHOWN = ['1 d', '1 G1', '2 e', '1 f'];

const tree = (page: Page): Locator => page.getByRole('tree', { name: 'Signals' });
/** An entry of the panel; the names here are also parts of others. */
const entry = (page: Page, name: string): Locator =>
  page
    .locator('.wave-tree-row')
    .filter({ has: page.locator('.wave-tree-name').getByText(name, { exact: true }) });
const arrow = (page: Page, name: string): Locator =>
  entry(page, name).locator('.wave-tree-twistie');
const selectedEntries = (page: Page): Promise<string[]> =>
  page.locator('.wave-tree-row[aria-selected="true"] .wave-tree-name').allTextContents();
const undoButton = (page: Page): Locator => page.getByRole('button', { name: /^Undo/ });

/** Opens the module u in the panel, with rows or with empty waves. */
async function open(page: Page, layout?: LayoutRow[]): Promise<void> {
  await page.goto(harness);
  await openRun(page, 1, DESIGN, { layout });
  await arrow(page, 'u').click();
  await expect(entry(page, 'a')).toBeVisible();
}

test('drags one signal, shows where it lands, and drops it there', async ({ page }) => {
  await open(page, ROWS);
  const [x, y] = await pointIn(named(page, 'e'), TOP);
  await drag(page, entry(page, 'b'), [x, y]);
  await expect(label(page)).toHaveText('b');
  await expect(waves(page)).toHaveCSS('cursor', 'grabbing');
  expect(await selectedEntries(page)).toEqual(['b']);
  const [e, mark] = [await boxOf(named(page, 'e')), await boxOf(line(page))];
  expect(mark.y + mark.height / 2).toBe(e.y);
  expect(mark.x).toBe(e.x + INSIDE);
  const pane = await boxOf(page.locator('.wave-pane'));
  expect(mark.x + mark.width).toBe(pane.x + pane.width);
  expect((await boxOf(target(page))).y).toBe((await boxOf(named(page, 'G1'))).y);
  const text = await boxOf(label(page));
  expect([text.x - x, text.y - y].map(Math.round)).toEqual([12, 12]);
  await expect(page.locator('.wave-row[data-dragged="true"]')).toHaveCount(0);
  await expectRows(page, SHOWN);

  await page.mouse.up();
  await expectRows(page, ['1 d', '1 G1', '2 b', '2 e', '1 f']);
  expect(await selected(page)).toEqual(['b']);
  await expect(waves(page)).toBeFocused();
  await expect(label(page)).toHaveCount(0);
  await expect(line(page)).toHaveCount(0);
  await expect(target(page)).toHaveCount(0);
  await expect(waves(page)).toHaveCSS('cursor', 'auto');
  // The panel keeps its selection and shows what is in the waves.
  expect(await selectedEntries(page)).toEqual(['b']);
  await expect(entry(page, 'b').locator('.wave-tree-mark')).toBeVisible();
  await expect(entry(page, 'a').locator('.wave-tree-mark')).toHaveCount(0);

  await page.keyboard.press('ControlOrMeta+z');
  await expectRows(page, SHOWN);
  await expect(undoButton(page)).toBeDisabled();
  await page.keyboard.press('ControlOrMeta+y');
  await expectRows(page, ['1 d', '1 G1', '2 b', '2 e', '1 f']);
});

test('drags the whole selection in the order of the tree', async ({ page }) => {
  await open(page, ROWS);
  await arrow(page, 'x').click();
  await entry(page, 'f').click();
  await entry(page, 'b').click({ modifiers: ['ControlOrMeta'] });
  await entry(page, 'a').click({ modifiers: ['ControlOrMeta'] });
  await drag(page, entry(page, 'b'), await pointIn(named(page, 'd'), TOP));
  await expect(label(page)).toHaveText('3 signals');
  await page.mouse.up();
  // The signals of a module get its group, and the one that was in the waves moves.
  await expectRows(page, ['1 u', '2 a', '2 b', '1 f', '1 d', '1 G1', '2 e']);
  expect(await selected(page)).toEqual(['u', 'a', 'b', 'f']);
  expect(await selectedEntries(page)).toEqual(['a', 'b', 'f']);
  await page.keyboard.press('ControlOrMeta+z');
  await expectRows(page, SHOWN);
});

test('selects another entry when it is dragged, with Ctrl also the others', async ({ page }) => {
  await open(page, ROWS);
  await entry(page, 'a').click();
  const to = await pointIn(named(page, 'f'), BOTTOM, OUTSIDE);
  await page.mouse.move(...(await pointIn(entry(page, 'c'), 0.5)));
  await page.mouse.down();
  // Not before it is a drag.
  expect(await selectedEntries(page)).toEqual(['a']);
  await page.mouse.move(...to, { steps: 3 });
  await expect(label(page)).toHaveText('c');
  expect(await selectedEntries(page)).toEqual(['c']);
  await page.keyboard.press('Escape');
  await page.mouse.up();

  await page.keyboard.down('ControlOrMeta');
  await drag(page, entry(page, 'a'), to);
  await expect(label(page)).toHaveText('2 signals');
  await page.mouse.up();
  // Dragging one of them again takes it along, unlike a click.
  await drag(page, entry(page, 'a'), await pointIn(named(page, 'd'), TOP));
  await page.keyboard.up('ControlOrMeta');
  await expect(label(page)).toHaveText('2 signals');
  await page.mouse.up();
  await expectRows(page, ['1 u', '2 a', '2 c', ...SHOWN]);
  expect(await selectedEntries(page)).toEqual(['a', 'c']);
});

test('drags a module as a group, also when it is in the waves already', async ({ page }) => {
  await open(page, ROWS);
  await drag(page, entry(page, 'u'), await pointIn(named(page, 'e'), BOTTOM, INSIDE));
  await expect(label(page)).toHaveText('u');
  await page.mouse.up();
  const inside = ['1 d', '1 G1', '2 e', '2 u', '3 a', '3 b', '3 c', '1 f'];
  await expectRows(page, inside);
  expect(await selected(page)).toEqual(['u', 'a', 'b', 'c']);

  // Its place shows the line too, and makes no step.
  await drag(page, entry(page, 'u'), await pointIn(named(page, 'e'), BOTTOM, INSIDE));
  await expect(line(page)).toBeVisible();
  await page.mouse.up();
  await expectRows(page, inside);

  // The group goes with its new name.
  await named(page, 'u').click();
  await page.keyboard.press('F2');
  await page.getByRole('textbox', { name: 'Name of the group' }).fill('Mine');
  await page.keyboard.press('Enter');
  await drag(page, entry(page, 'u'), await pointIn(named(page, 'd'), TOP));
  await page.mouse.up();
  const moved = ['1 Mine', '2 a', '2 b', '2 c', ...SHOWN];
  await expectRows(page, moved);
  await page.keyboard.press('ControlOrMeta+z');
  await expectRows(
    page,
    inside.map((each) => each.replace('u', 'Mine'))
  );
  await page.keyboard.press('ControlOrMeta+z');
  await expectRows(page, inside);
  await page.keyboard.press('ControlOrMeta+z');
  await expectRows(page, SHOWN);
  await expect(undoButton(page)).toBeDisabled();
});

test('takes signals of other modules along in the group of a module', async ({ page }) => {
  const rows = signals('u.a', 'x.d', 'u.b', 'u.c');
  await open(page, [{ group: 'u', origin: { module: 'tb.u' }, rows }, ...signals('x.f')]);
  await drag(page, entry(page, 'u'), await pointIn(named(page, 'f'), BOTTOM));
  await page.mouse.up();
  await expectRows(page, ['1 f', '1 u', '2 a', '2 d', '2 b', '2 c']);
  expect(await selected(page)).toEqual(['u', 'a', 'd', 'b', 'c']);
  await page.keyboard.press('ControlOrMeta+z');
  await expectRows(page, ['1 u', '2 a', '2 d', '2 b', '2 c', '1 f']);
});

test('drags a search result and leaves the search as it is', async ({ page }) => {
  await open(page, ROWS);
  await searchBox(page).fill('s_1');
  const results = tree(page).locator('.wave-tree-row');
  await expect(results.first()).toBeVisible();
  await tree(page).evaluate((element) => (element.scrollTop = 200));
  await expect(entry(page, 's_112')).toBeVisible();
  const top = await tree(page).evaluate((element) => element.scrollTop);
  await entry(page, 's_110').click();
  await entry(page, 's_112').click({ modifiers: ['Shift'] });
  await drag(page, entry(page, 's_111'), await pointIn(named(page, 'G1'), BOTTOM));
  await expect(label(page)).toHaveText('3 signals');
  await page.mouse.up();
  await expectRows(page, ['1 d', '1 G1', '2 v', '3 s_110', '3 s_111', '3 s_112', '2 e', '1 f']);
  await expect(searchBox(page)).toHaveValue('s_1');
  expect(await tree(page).evaluate((element) => element.scrollTop)).toBe(top);
  expect(await selectedEntries(page)).toHaveLength(3);
});

test('takes a drop all over the empty waves', async ({ page }) => {
  await open(page);
  const { x, y, width, height } = await boxOf(scroller(page));
  const places: [string, [number, number]][] = [
    ['names', [x + 20, y + 60]],
    ['waves', [x + width - 30, y + height - 20]],
    ['header', [x + 200, y + 10]],
  ];
  for (const [name, place] of places) {
    await test.step(name, async () => {
      await drag(page, entry(page, 'u'), place);
      const mark = await boxOf(line(page));
      expect([mark.x, Math.round(mark.y)]).toEqual([x + OUTSIDE, y + 30]);
      await expect(target(page)).toHaveCount(0);
      await page.mouse.up();
      await expectRows(page, ['1 u', '2 a', '2 b', '2 c']);
      await expect(waves(page)).toBeFocused();
      await page.keyboard.press('ControlOrMeta+z');
      await expectRows(page, []);
    });
  }
});

test('takes a drop over values, waves and below the rows', async ({ page }) => {
  await open(page, ROWS);
  const { x, y, width, height } = await boxOf(scroller(page));
  const pane = await boxOf(page.locator('.wave-pane'));
  const [, top] = await pointIn(named(page, 'd'), TOP);
  const cell = await boxOf(named(page, 'd').getByRole('gridcell').nth(1));
  for (const left of [cell.x + 10, pane.x + pane.width / 2]) {
    await drag(page, entry(page, 'b'), [left, top]);
    await page.mouse.up();
    await expectRows(page, ['1 b', ...SHOWN]);
    await page.keyboard.press('ControlOrMeta+z');
    await expectRows(page, SHOWN);
  }
  await drag(page, entry(page, 'b'), [x + width / 2, y + height - 40]);
  await page.mouse.up();
  await expectRows(page, [...SHOWN, '1 b']);
});

test('changes nothing outside the waves', async ({ page }) => {
  await open(page, ROWS);
  const { x, y, height } = await boxOf(scroller(page));
  const panel = await boxOf(tree(page));
  await entry(page, 'a').click();
  await entry(page, 'b').click({ modifiers: ['ControlOrMeta'] });
  await drag(page, entry(page, 'b'), await pointIn(named(page, 'd'), TOP));
  const outside: [number, number][] = [
    [panel.x + 40, panel.y + panel.height - 30],
    await pointIn(entry(page, 'b'), 0.5),
    [x + 200, y - 10],
    [x + 200, y + height + 10],
    [x + 200, -40],
  ];
  for (const point of outside) {
    await page.mouse.move(...(await pointIn(named(page, 'd'), TOP)));
    await expect(line(page)).toBeVisible();
    await page.mouse.move(...point);
    await expect(line(page)).toHaveCount(0);
    await expect(waves(page)).toHaveCSS('cursor', 'no-drop');
    const text = await boxOf(label(page));
    expect([text.x - point[0], text.y - point[1]].map(Math.round)).toEqual([12, 12]);
  }
  // On the pressed entry, which a click would select alone.
  await page.mouse.move(...outside[1]);
  await page.mouse.up();
  await expect(label(page)).toHaveCount(0);
  await expectRows(page, SHOWN);
  expect(await selectedEntries(page)).toEqual(['a', 'b']);
  await expect(undoButton(page)).toBeDisabled();
});

test('cancels with Escape, also over the panel', async ({ page }) => {
  await open(page, ROWS);
  await entry(page, 'a').click();
  await entry(page, 'b').click({ modifiers: ['ControlOrMeta'] });
  await drag(page, entry(page, 'b'), await pointIn(named(page, 'd'), TOP));
  await page.keyboard.press('Delete');
  await page.keyboard.press('b');
  await expect(line(page)).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(label(page)).toHaveCount(0);
  await expect(line(page)).toHaveCount(0);
  await page.mouse.move(...(await pointIn(entry(page, 'b'), 0.5)));
  await expect(label(page)).toHaveCount(0);
  await page.mouse.up();
  await expectRows(page, SHOWN);
  expect(await selectedEntries(page)).toEqual(['a', 'b']);
  await expect(tree(page)).toBeFocused();
  // The next press is as always.
  await entry(page, 'c').click();
  expect(await selectedEntries(page)).toEqual(['c']);
});

test('leaves the clicks and the menu of the tree as they are', async ({ page }) => {
  await open(page, ROWS);
  // Up to three pixels are a click.
  const [x, y] = await pointIn(entry(page, 'b'), 0.5);
  await searchBox(page).focus();
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x, y + 3);
  await expect(label(page)).toHaveCount(0);
  await page.mouse.up();
  expect(await selectedEntries(page)).toEqual(['b']);

  // The arrow opens and closes, and drags nothing.
  await arrow(page, 'x').hover();
  await page.mouse.down();
  await page.mouse.move(...(await pointIn(named(page, 'd'), TOP)), { steps: 3 });
  await expect(label(page)).toHaveCount(0);
  await page.mouse.up();
  await arrow(page, 'u').click();
  await expect(entry(page, 'a')).toHaveCount(0);
  expect(await selectedEntries(page)).toEqual(['u']);
  await arrow(page, 'u').click();

  await entry(page, 'c').click({ button: 'right' });
  await expect(page.getByRole('menu')).toBeVisible();
  await page.keyboard.press('Escape');
  await entry(page, 'c').dblclick();
  await expectRows(page, [...SHOWN, '1 c']);
  expect(await page.evaluate(() => getSelection()?.toString())).toBe('');
});

test('is dragged by no other button, by no touch, and not after the menu', async ({ page }) => {
  await open(page, ROWS);
  const to = await pointIn(named(page, 'd'), TOP);
  for (const button of ['middle', 'right'] as const) {
    await entry(page, 'a').hover();
    await page.mouse.down({ button });
    await page.mouse.move(...to, { steps: 3 });
    await expect(label(page)).toHaveCount(0);
    await page.mouse.up({ button });
  }
  // Nor by one that was released where the page did not see it.
  await entry(page, 'a').hover();
  await page.mouse.down();
  await page.evaluate(() =>
    window.dispatchEvent(new PointerEvent('pointermove', { pointerId: 1, buttons: 0 }))
  );
  await expect(label(page)).toHaveCount(0);
  await page.mouse.move(...to, { steps: 3 });
  await expect(label(page)).toHaveCount(0);
  await page.mouse.up();
  // The primary button opens the menu too on some systems.
  await entry(page, 'a').hover();
  await page.mouse.down();
  await entry(page, 'a').dispatchEvent('contextmenu');
  await page.mouse.move(...to, { steps: 3 });
  await expect(page.getByRole('menu')).toBeVisible();
  await expect(label(page)).toHaveCount(0);
  await page.mouse.up();
  await page.keyboard.press('Escape');

  const press = (pointerType: string): Promise<void> =>
    entry(page, 'b').evaluate((element, type) => {
      // The browser captures no pointer that does not exist.
      Element.prototype.setPointerCapture = () => undefined;
      const send = (name: string, clientY: number): boolean =>
        element.dispatchEvent(
          new PointerEvent(name, {
            ...{ bubbles: true, pointerId: 5, pointerType: type, buttons: 1 },
            ...{ clientX: 300, clientY },
          })
        );
      send('pointerdown', 200);
      send('pointermove', 260);
    }, pointerType);
  await press('touch');
  await expect(label(page)).toHaveCount(0);
  await press('pen');
  await expect(label(page)).toHaveText('b');
});

test('ends with a new run, but not with other rows', async ({ page }) => {
  await open(page, ROWS);
  const to = await pointIn(named(page, 'd'), BOTTOM);
  await drag(page, entry(page, 'b'), to);
  await post(page, { type: 'layout', load: 1, rows: signals('x.f', 'x.e') });
  await expect(named(page, 'd')).toHaveCount(0);
  await expect(label(page)).toHaveText('b');
  await expect(line(page)).toBeVisible();
  await page.mouse.up();
  await expectRows(page, ['1 f', '1 b', '1 e']);

  await drag(page, entry(page, 'c'), to);
  await expect(line(page)).toBeVisible();
  await openRun(page, 2, DESIGN);
  await expect(label(page)).toHaveCount(0);
  await page.mouse.up();
  await expectRows(page, ['1 f', '1 b', '1 e']);
  // Rows are still the same ones, also after a drag from the panel.
  await drag(page, named(page, 'e'), await pointIn(named(page, 'f'), TOP));
  await openRun(page, 3, DESIGN);
  await expect(label(page)).toHaveText('e');
  await page.mouse.up();
  await expectRows(page, ['1 e', '1 f', '1 b']);
  // An entry that is only pressed cannot be dragged after a new run either.
  await entry(page, 'a').hover();
  await page.mouse.down();
  await openRun(page, 4, design(['u', ['q', 'a']]));
  await expect(entry(page, 'q')).toBeVisible();
  await page.mouse.move(...to, { steps: 3 });
  await expect(label(page)).toHaveCount(0);
  await page.mouse.up();
});

test('scrolls at the edges and with the wheel, but not from the panel', async ({ page }) => {
  await open(page, signals(...LONG.map((name) => `v.${name}`)));
  const { x, y, height } = await boxOf(scroller(page));
  const panel = await boxOf(tree(page));
  // The edge is not one for a pointer that is still in the panel.
  await drag(page, entry(page, 'b'), [panel.x + 60, y + height - 4]);
  await page.waitForTimeout(150);
  expect(await scrollTop(page)).toBe(0);
  await page.mouse.move(x + 60, y + height - 4);
  await expect.poll(() => scrollTop(page)).toBeGreaterThan(300);
  await page.mouse.move(panel.x + 60, y + height - 4);
  await page.waitForTimeout(50);
  const stopped = await scrollTop(page);
  await page.waitForTimeout(150);
  expect(await scrollTop(page)).toBe(stopped);

  await page.mouse.move(x + 60, y + height / 2);
  await page.mouse.wheel(0, 240);
  await expect.poll(() => scrollTop(page)).toBe(stopped + 240);
  const mark = await boxOf(line(page));
  const index = Math.round((mark.y + 1 - y - 30 + stopped + 240) / 24);
  await page.mouse.up();
  await expect(named(page, 'b')).toHaveAttribute('aria-rowindex', `${index + 2}`);
  await expect.poll(() => scrollTop(page)).toBe(stopped + 240);

  // The new row is below the view then.
  const end = await scroller(page).evaluate((element) => {
    element.scrollTop = element.scrollHeight;
    return element.scrollTop;
  });
  await expect(named(page, 's_199')).toBeInViewport();
  await drag(page, entry(page, 'c'), [x + 60, y + height - 4]);
  await page.mouse.up();
  await expect(waves(page)).toHaveAttribute('aria-rowcount', '203');
  await page.waitForTimeout(100);
  expect(await scrollTop(page)).toBe(end);
});

test('goes on when the pressed entry has left the page', async ({ page }) => {
  await open(page, ROWS);
  await arrow(page, 'v').click();
  await drag(page, entry(page, 'b'), await pointIn(named(page, 'd'), TOP));
  await tree(page).evaluate((element) => (element.scrollTop = 3000));
  await expect(entry(page, 'b')).toHaveCount(0);
  await page.mouse.move(...(await pointIn(named(page, 'f'), BOTTOM, OUTSIDE)));
  await expect(line(page)).toBeVisible();
  await page.mouse.up();
  await expectRows(page, [...SHOWN, '1 b']);
  expect(await tree(page).evaluate((element) => element.scrollTop)).toBe(3000);
});

test('goes into a collapsed group and leaves it so', async ({ page }) => {
  await open(page, [...signals('x.d'), { group: 'G1', collapsed: true, rows: signals('x.e') }]);
  await drag(page, entry(page, 'u'), await pointIn(named(page, 'G1'), 0.5));
  expect((await boxOf(target(page))).y).toBe((await boxOf(named(page, 'G1'))).y);
  await page.mouse.up();
  await expectRows(page, ['1 d', '1 G1']);
  expect(await selected(page)).toEqual(['G1']);
  await page.keyboard.press('Enter');
  await expectRows(page, ['1 d', '1 G1', '2 e', '2 u', '3 a', '3 b', '3 c']);
});
