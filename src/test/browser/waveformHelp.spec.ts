/** What helps users who do not know the keys: toolbar, hints, first steps, menu, list of keys. */

import { expect, test, type Locator, type Page } from '@playwright/test';
import {
  addSignals,
  cursorTime,
  design,
  harness,
  openRun,
  post,
  row,
  searchBox,
  sendFormat,
  sentOf,
  seriousViolations,
  setTheme,
  STREAM,
  WAVE_THEMES,
  waves,
} from './waveformPage';

const DESIGN = design(['u_a', ['clk', 'data_0']], ['u_s', STREAM]);

const tool = (page: Page, name: string | RegExp): Locator =>
  page.getByRole('toolbar').getByRole('button', { name });
const hint = (page: Page): Locator => page.locator('.wave-footer-hint');
const pane = (page: Page): Locator => page.locator('.wave-pane');
const cursor = (page: Page, index: 1 | 2): Locator =>
  page.locator(`.wave-cursor[data-cursor="${index}"]`);
const thumbWidth = async (page: Page): Promise<number> =>
  (await page.locator('.wave-slider-thumb').boundingBox())!.width;

/** The clock rises at 100, 300, ... 900 and falls at 200, ... 800; the data changes at 500. */
const sendData = (page: Page): Promise<void> =>
  page.evaluate(() => {
    const steps = Array.from({ length: 10 }, (_, i) => i);
    const signals = [
      {
        ...{ signalId: 0, kind: 'binary', width: 1 },
        ...{ times: Float64Array.from(steps, (i) => i * 100) },
        values: Uint8Array.from(steps, (i) => i % 2),
      },
      {
        ...{ signalId: 1, kind: 'binary', width: 8 },
        ...{ times: Float64Array.of(0, 500), values: Uint8Array.of(0, 1) },
      },
    ];
    window.postMessage({ type: 'signals', signals }, '*');
  });

/** With a signal that this run does not have, and one that is still being read. */
async function openWithoutData(page: Page): Promise<void> {
  await page.goto(harness);
  const layout = [{ signal: 'tb.u_a.gone' }, { signal: 'tb.u_a.clk' }];
  await openRun(page, 1, DESIGN, { layout });
  await expect(row(page, 'gone')).toContainText('Not in this run');
}

async function openEmpty(page: Page): Promise<void> {
  await page.goto(harness);
  await openRun(page, 1, DESIGN);
  await expect(searchBox(page)).toBeVisible();
}

/** With the clock, the data and a signal of a stream, of which the clock is active. */
async function open(page: Page): Promise<void> {
  await openEmpty(page);
  await addSignals(page, 'a data_0', 's_tvalid', 'a clk');
  await sendData(page);
  await expect(row(page, 'clk')).toHaveAttribute('data-active', 'true');
}

/** Client position of a time of the full range, below the rows or on one. */
async function pointAt(page: Page, time: number, name?: string): Promise<[number, number]> {
  const { x, y, width, height } = (await pane(page).boundingBox())!;
  const on = name === undefined ? null : (await row(page, name).boundingBox())!;
  return [x + (time / 1000) * width, on ? on.y + on.height / 2 : y + height - 20];
}

test.describe('the toolbar', () => {
  test('has buttons that do the same as the keys', async ({ page }) => {
    await open(page);
    const expectTime = (time: number): Promise<void> =>
      expect(cursorTime(page, 1)).toHaveText(`${time} ns`);
    await tool(page, 'Next rising edge (R)').click();
    await expectTime(100);
    await tool(page, 'Next rising edge (R)').click();
    await expectTime(300);
    await tool(page, 'Next falling edge (F)').click();
    await expectTime(400);
    await tool(page, 'Previous falling edge (Shift+F)').click();
    await expectTime(200);
    await tool(page, 'Previous rising edge (Shift+R)').click();
    await expectTime(100);
    // The keys go on in the waves.
    await expect(waves(page)).toBeFocused();

    const full = await thumbWidth(page);
    await tool(page, 'Zoom in at the cursor (C)').click();
    await expect.poll(() => thumbWidth(page)).toBeCloseTo(full / 2, 0);
    await tool(page, 'Zoom in at the cursor (C)').click();
    await expect.poll(() => thumbWidth(page)).toBeCloseTo(full / 4, 0);

    await row(page, 's_tvalid').click();
    await tool(page, /^Packet format \(P\)$/).click();
    await expect.poll(() => sentOf(page, 'pickPacketFormat')).toHaveLength(1);

    await tool(page, 'Save the layout to another file (Ctrl+Shift+S)').click();
    await expect
      .poll(async () => (await sentOf(page, 'saveLayout')).map((each) => ({ ...each, rows: 0 })))
      .toMatchObject([{ asNewFile: true }]);
    await tool(page, 'Keys and mouse (?)').click();
    await expect(page.getByRole('dialog', { name: 'Keys and mouse' })).toBeVisible();
  });

  test('says at a disabled button what it needs', async ({ page }) => {
    await openEmpty(page);
    const expectNeeds = async (name: string, needs: string | null): Promise<void> => {
      const button = tool(page, needs === null ? name : `${name}: ${needs}`);
      await expect(button).toHaveAttribute('title', needs === null ? name : `${name}: ${needs}`);
      await expect(button).toBeEnabled({ enabled: needs === null });
    };
    const change = 'Next change of the selected signal (L or Tab)';
    await expectNeeds(change, 'select a signal with values first');
    await expectNeeds('Next rising edge (R)', 'select a signal of one bit first');
    await expectNeeds('Packet format (P)', 'select a signal of a stream first');
    await expectNeeds('Group the selected signals (G)', 'select a signal first');
    await expectNeeds('Ungroup the selected groups (Shift+G)', 'select a group first');

    await addSignals(page, 'a data_0', 's_tvalid');
    await sendData(page);
    await row(page, 'data_0').click();
    await expectNeeds(change, null);
    await expectNeeds('Next rising edge (R)', 'select a signal of one bit first');
    await expectNeeds('Packet format (P)', 'select a signal of a stream first');
    await expectNeeds('Group the selected signals (G)', null);
    await row(page, 's_tvalid').click();
    await expectNeeds('Packet format (P)', null);
    await page.keyboard.press('g');
    await page.keyboard.press('Enter');
    await expectNeeds('Ungroup the selected groups (Shift+G)', null);
  });

  test('shows every tool, on one line at 1100 px and on two at 720 px', async ({ page }) => {
    await open(page);
    /** The groups by lines, with the tools and the separators that show. */
    const layout = () =>
      page.locator('.wave-toolbar').evaluate((toolbar) => {
        const { left, right, top, bottom } = toolbar.getBoundingClientRect();
        const lines = new Map<number, { separators: boolean[] }>();
        let isInside = true;
        for (const group of toolbar.querySelectorAll('.wave-tool-group')) {
          const box = group.getBoundingClientRect();
          const parts = [...group.children].map((each) => each.getBoundingClientRect());
          isInside &&= parts.every(
            (part) =>
              part.left >= left && part.right <= right && part.top >= top && part.bottom <= bottom
          );
          const middles = new Set(parts.map((part) => Math.round((part.top + part.bottom) / 2)));
          const [middle] = middles;
          const line = lines.get(middle) ?? { separators: [] };
          const hasOne = getComputedStyle(group, '::before').content !== 'none';
          line.separators.push(middles.size === 1 && hasOne && box.left - 9 >= left);
          lines.set(middle, line);
        }
        return { isInside, separators: [...lines.values()].map((line) => line.separators) };
      });
    await page.setViewportSize({ width: 1100, height: 600 });
    const wide = await layout();
    expect(wide.isInside).toBe(true);
    // None at the start of a line, nor before the last group at the right end.
    expect(wide.separators).toEqual([[false, ...Array.from({ length: 7 }, () => true), false]]);
    await page.setViewportSize({ width: 720, height: 600 });
    const narrow = await layout();
    expect(narrow.isInside).toBe(true);
    expect(narrow.separators).toHaveLength(2);
    expect(narrow.separators.flat()).toHaveLength(9);
    expect(narrow.separators.map(([first]) => first)).toEqual([false, false]);
  });
});

test.describe('hints', () => {
  test('say what a key needs, and go away', async ({ page }) => {
    await openEmpty(page);
    await expect(hint(page)).toHaveRole('status');
    await waves(page).focus();
    for (const key of ['l', 'r', 'p']) {
      await page.keyboard.press(key);
      await expect(hint(page)).toHaveText('Select a signal first');
      await page.keyboard.press('i');
      await expect(hint(page)).toHaveText('');
    }
    await addSignals(page, 'a data_0', 'a clk');

    // Not while the signal is being read.
    await page.keyboard.press('r');
    await page.keyboard.press('l');
    await expect(row(page, 'clk')).toContainText('Loading');
    await expect(hint(page)).toHaveText('');

    await sendData(page);
    await expect(row(page, 'clk')).not.toContainText('Loading');
    await page.keyboard.press('p');
    await expect(hint(page)).toHaveText('Select a signal of a stream first');
    await page.keyboard.press('k');
    await expect(row(page, 'data_0')).toHaveAttribute('data-active', 'true');
    await expect(hint(page)).toHaveText('');
    await page.keyboard.press('f');
    await expect(hint(page)).toHaveText('Edges need a signal of one bit');
    // A cursor moves.
    await page.mouse.click(...(await pointAt(page, 900)));
    await expect(hint(page)).toHaveText('');
  });

  test('say in which direction there is nothing more', async ({ page }) => {
    await open(page);
    await page.mouse.click(...(await pointAt(page, 950)));
    for (const [key, text] of [
      ['l', 'No later change'],
      ['r', 'No later rising edge'],
      ['f', 'No later falling edge'],
    ]) {
      await page.keyboard.press(key);
      await expect(hint(page)).toHaveText(text);
    }
    await page.mouse.click(...(await pointAt(page, 50)));
    await expect(hint(page)).toHaveText('');
    await page.keyboard.press('h');
    await expect(cursorTime(page, 1)).toHaveText('0 ns');
    for (const [key, text] of [
      ['h', 'No earlier change'],
      ['Shift+R', 'No earlier rising edge'],
      ['Shift+F', 'No earlier falling edge'],
    ]) {
      await page.keyboard.press(key);
      await expect(hint(page)).toHaveText(text);
    }
    // The next jump finds one.
    await page.keyboard.press('r');
    await expect(cursorTime(page, 1)).toHaveText('100 ns');
    await expect(hint(page)).toHaveText('');
  });

  test('come from the buttons too', async ({ page }) => {
    await open(page);
    await page.mouse.click(...(await pointAt(page, 950)));
    await tool(page, 'Next rising edge (R)').click();
    await expect(hint(page)).toHaveText('No later rising edge');
    await tool(page, 'Previous rising edge (Shift+R)').click();
    await expect(hint(page)).toHaveText('');
  });

  test('are said again when a button is used again without the pointer', async ({ page }) => {
    await open(page);
    await page.mouse.click(...(await pointAt(page, 950)));
    const next = tool(page, 'Next rising edge (R)');
    await next.click();
    await expect(hint(page)).toHaveText('No later rising edge');
    await hint(page).evaluate((element) => {
      const texts: string[] = [];
      Object.assign(window, { __texts: texts });
      new MutationObserver((records) =>
        records.forEach(({ addedNodes, removedNodes }) => {
          removedNodes.forEach(() => texts.push('-'));
          addedNodes.forEach(({ textContent }) => texts.push(textContent!));
        })
      ).observe(element, { childList: true, subtree: true, characterData: true });
    });
    // As assistive technology does, without a press.
    await next.evaluate((button) => (button as HTMLElement).click());
    await expect
      .poll(() => page.evaluate(() => (window as unknown as { __texts: string[] }).__texts))
      .toEqual(['-', 'No later rising edge']);
  });

  test('tell why a row has no values', async ({ page }) => {
    await openWithoutData(page);
    await row(page, 'gone').click();
    await page.keyboard.press('l');
    await expect(hint(page)).toHaveText('Not in this run');
    for (const name of ['Next change', 'Previous change']) {
      await expect(tool(page, new RegExp(`^${name}`))).toBeDisabled();
    }
    // While it is being read, the buttons stay.
    await row(page, 'clk').click();
    await expect(hint(page)).toHaveText('');
    await page.keyboard.press('l');
    await expect(hint(page)).toHaveText('');
    await expect(tool(page, /^Next change/)).toBeEnabled();
    await page.keyboard.press('p');
    await expect(hint(page)).toHaveText('Select a signal of a stream first');
  });

  test('leave the time of the active cursor in view in a narrow editor', async ({ page }) => {
    await open(page);
    await page.mouse.click(...(await pointAt(page, 300)));
    await page.keyboard.down('Shift');
    await page.mouse.click(...(await pointAt(page, 950)));
    await page.keyboard.up('Shift');
    await page.setViewportSize({ width: 480, height: 500 });
    const footer = (await page.locator('.wave-footer').boundingBox())!;
    for (const index of [1, 2] as const) {
      await waves(page).press(`${index}`);
      await row(page, 'data_0').click();
      await page.keyboard.press('r');
      await expect(hint(page)).toHaveText('Edges need a signal of one bit');
      await expect(hint(page)).toHaveAttribute('title', 'Edges need a signal of one bit');
      const note = (await hint(page).boundingBox())!;
      expect(note.x + note.width).toBeLessThanOrEqual(footer.x + footer.width);
      expect(note.width).toBeGreaterThan(40);
      const readout = (await page.locator('.wave-readout-cursors').boundingBox())!;
      const time = (await cursorTime(page, index).boundingBox())!;
      expect(time.x + time.width).toBeLessThanOrEqual(readout.x + readout.width + 0.5);
      expect(time.x + time.width).toBeLessThanOrEqual(note.x);
      // The other time ends inside its button, with an ellipsis if it has to.
      const other = page.locator('.wave-readout-cursors > [aria-pressed="false"]');
      const button = (await other.boundingBox())!;
      const otherTime = (await cursorTime(page, index === 1 ? 2 : 1).boundingBox())!;
      expect(otherTime.x + otherTime.width).toBeLessThanOrEqual(button.x + button.width);
      await expect(cursorTime(page, index === 1 ? 2 : 1)).toHaveCSS('text-overflow', 'ellipsis');
    }
  });
});

test.describe('the empty waves', () => {
  const steps = (page: Page): Locator => page.locator('.wave-hint');
  const step = (page: Page, name: string): Locator => steps(page).getByRole('button', { name });

  test('offer the first steps, without placing a cursor', async ({ page }) => {
    await openEmpty(page);
    await expect(steps(page)).toContainText('No signals shown');
    await expect(steps(page).getByRole('button')).toHaveText([
      ...['Find a signal', 'Load a layout', 'Keys and mouse'],
    ]);
    await step(page, 'Load a layout').click();
    await expect.poll(() => sentOf(page, 'loadLayout')).toHaveLength(1);
    await step(page, 'Keys and mouse').click();
    await expect(page.getByRole('dialog')).toBeVisible();
    await page.keyboard.press('Escape');
    await step(page, 'Find a signal').click();
    await expect(searchBox(page)).toBeFocused();
    await expect(cursorTime(page, 1)).toHaveText('click in the waves');
    await expect(cursor(page, 1)).toBeHidden();
    // Beside the buttons the waves take a press.
    await page.mouse.click(...(await pointAt(page, 100)));
    await expect(cursor(page, 1)).toBeVisible();
  });

  test('bring the hidden panel back', async ({ page }) => {
    await openEmpty(page);
    await tool(page, 'Hide the signal panel (B)').click();
    await expect(steps(page)).toContainText('The signal panel is hidden.');
    await expect(steps(page)).not.toContainText('on the left');
    await step(page, 'Show the signal panel').click();
    await expect(searchBox(page)).toBeVisible();
    await expect(steps(page)).toContainText('Double-click a signal or a module on the left');
    await expect(cursor(page, 1)).toBeHidden();
  });

  test('have buttons with a border when their background is that of the editor', async ({
    page,
  }) => {
    await openEmpty(page);
    // As Dracula has it.
    await setTheme(page, {
      ...WAVE_THEMES.dark,
      ...{ 'button-border': 'transparent', 'button-secondaryBackground': '#1f1f1f' },
    });
    const border = await step(page, 'Load a layout').evaluate((element) => {
      const { borderTopColor, borderTopWidth } = getComputedStyle(element);
      const context = document.createElement('canvas').getContext('2d')!;
      context.fillStyle = borderTopColor;
      context.fillRect(0, 0, 1, 1);
      return { width: borderTopWidth, alpha: context.getImageData(0, 0, 1, 1).data[3] };
    });
    expect(border.width).toBe('1px');
    expect(border.alpha).toBeGreaterThan(60);
  });

  test('leave the focus in the waves when signals come', async ({ page }) => {
    await openEmpty(page);
    await step(page, 'Load a layout').focus();
    await post(page, { type: 'layout', load: 1, rows: [{ signal: 'tb.u_a.clk' }] });
    await expect(steps(page)).toHaveCount(0);
    await expect(waves(page)).toBeFocused();
  });
});

test.describe('the menu of the waves', () => {
  const menu = (page: Page): Locator => page.getByRole('menu', { name: 'Actions for the waves' });
  const item = (page: Page, name: string): Locator => menu(page).getByRole('menuitem', { name });

  test('places the cursors where it was opened', async ({ page }) => {
    await open(page);
    await page.mouse.click(...(await pointAt(page, 700)));
    await expect(cursorTime(page, 1)).toHaveText('700 ns');
    const [x, y] = await pointAt(page, 500, 'data_0');
    // Near enough to snap to the change.
    await page.mouse.click(x + 4, y, { button: 'right' });
    await expect(menu(page)).toBeVisible();
    await expect(row(page, 'data_0')).toHaveAttribute('data-active', 'true');
    await expect(cursorTime(page, 1)).toHaveText('700 ns');
    await item(page, 'Place cursor 2 here').click();
    await expect(menu(page)).toHaveCount(0);
    await expect(cursorTime(page, 2)).toHaveText('500 ns');
    await expect(tool(page, 'Use cursor 2 (2)')).toHaveAttribute('aria-pressed', 'true');
    await expect(cursorTime(page, 1)).toHaveText('700 ns');
    await expect(waves(page)).toBeFocused();

    // On the ruler, and below the rows.
    const { y: top } = (await pane(page).boundingBox())!;
    await page.mouse.click((await pointAt(page, 200))[0], top + 20, { button: 'right' });
    await item(page, 'Place cursor 1 here').click();
    await expect(cursorTime(page, 1)).toHaveText(/^(199|200|201) ns$/);
    await page.mouse.click(...(await pointAt(page, 800)), { button: 'right' });
    await item(page, 'Place cursor 1 here').click();
    await expect(cursorTime(page, 1)).toHaveText(/^(799|800|801) ns$/);
    // Neither changes the active row.
    await expect(row(page, 'data_0')).toHaveAttribute('data-active', 'true');
  });

  test('zooms around the pointer', async ({ page }) => {
    await open(page);
    await page.mouse.click(...(await pointAt(page, 250)));
    await expect(cursor(page, 1)).toBeVisible();
    const { x } = (await cursor(page, 1).boundingBox())!;
    await page.keyboard.press('2');
    await page.mouse.click(...(await pointAt(page, 900)));
    const full = await thumbWidth(page);
    const [, y] = await pointAt(page, 0);
    await page.mouse.click(x, y, { button: 'right' });
    await item(page, 'Zoom in here').click();
    await expect.poll(() => thumbWidth(page)).toBeCloseTo(full / 2, 0);
    expect(Math.abs((await cursor(page, 1).boundingBox())!.x - x)).toBeLessThanOrEqual(2);
    await page.mouse.click(x, y, { button: 'right' });
    await item(page, 'Zoom out here').click();
    await expect.poll(() => thumbWidth(page)).toBeCloseTo(full, 0);

    await page.mouse.click(x, y, { button: 'right' });
    await item(page, 'Zoom in at the cursor').click();
    await expect.poll(() => thumbWidth(page)).toBeCloseTo(full / 2, 0);
    await expect(cursor(page, 1)).toBeHidden();
    await page.mouse.click(x, y, { button: 'right' });
    await item(page, 'Show the full time range').click();
    await expect.poll(() => thumbWidth(page)).toBeCloseTo(full, 0);
  });

  test('does not open without signals, and leaves the keys to that of the rows', async ({
    page,
  }) => {
    await openEmpty(page);
    await page.mouse.click(...(await pointAt(page, 300)), { button: 'right' });
    await expect(page.getByRole('menu')).toHaveCount(0);
    await addSignals(page, 'a clk');
    await page.keyboard.press('Shift+F10');
    await expect(page.getByRole('menu')).toBeVisible();
    await expect(menu(page)).toHaveCount(0);
  });
});

test.describe('a context menu', () => {
  test('has all entries in reach in a low editor', async ({ page }) => {
    await open(page);
    await page.setViewportSize({ width: 900, height: 230 });
    await row(page, 's_tvalid').click();
    await page.keyboard.press('Shift+F10');
    const menu = page.getByRole('menu');
    const last = page.getByRole('menuitem', { name: 'Remove' });
    const box = (await menu.boundingBox())!;
    expect(box.y).toBeGreaterThanOrEqual(0);
    expect(box.y + box.height).toBeLessThanOrEqual(230);
    await page.keyboard.press('End');
    await expect(last).toBeInViewport({ ratio: 1 });
    await page.keyboard.press('Home');
    await expect(page.getByRole('menuitem').first()).toBeInViewport({ ratio: 1 });
    await expect(last).not.toBeInViewport();
    await page.mouse.move(box.x + 20, box.y + 60);
    await page.mouse.wheel(0, 1000);
    await expect(last).toBeInViewport({ ratio: 1 });
    await last.click();
    await expect(menu).toHaveCount(0);
    await expect(row(page, 's_tvalid')).toHaveCount(0);
  });

  for (const theme of ['high contrast', 'high contrast light']) {
    test(`marks the active entry: ${theme}`, async ({ page }) => {
      await open(page);
      await setTheme(page, WAVE_THEMES[theme]);
      await page.keyboard.press('Shift+F10');
      const looks = await page.getByRole('menuitem').evaluateAll((items) =>
        items.slice(0, 3).map((item) => {
          const { backgroundColor, outlineColor, outlineStyle } = getComputedStyle(item);
          return [backgroundColor, outlineStyle === 'none' ? '' : outlineColor].join();
        })
      );
      expect(looks[0]).not.toBe(looks[2]);
      expect(looks[1]).toBe(looks[2]);
    });
  }
});

test.describe('the list of keys', () => {
  const dialog = (page: Page): Locator => page.getByRole('dialog', { name: 'Keys and mouse' });
  const search = (page: Page): Locator =>
    dialog(page).getByRole('textbox', { name: 'Search keys and mouse actions' });
  const actions = (page: Page): Locator => dialog(page).locator('dt');

  test('closes in every way, and gives the focus back', async ({ page }) => {
    await open(page);
    const closings: Record<string, () => Promise<void>> = {
      'the question mark': () => page.keyboard.press('?'),
      Escape: () => page.keyboard.press('Escape'),
      'the button': () => dialog(page).getByRole('button', { name: 'Close (Escape)' }).click(),
      // On the waves, where the press must not place a cursor.
      'the backdrop': async () => page.mouse.click(...(await pointAt(page, 990))),
    };
    for (const [name, close] of Object.entries(closings)) {
      await test.step(name, async () => {
        await waves(page).focus();
        await page.keyboard.press('?');
        await expect(dialog(page)).toBeVisible();
        await expect(search(page)).toBeFocused();
        await expect(search(page)).toHaveValue('');
        await close();
        await expect(dialog(page)).toHaveCount(0);
        await expect(waves(page)).toBeFocused();
      });
    }
    await expect(cursor(page, 1)).toBeHidden();
    // From elsewhere too.
    const tree = page.getByRole('tree', { name: 'Signals' });
    await tree.focus();
    await page.keyboard.press('?');
    await expect(dialog(page)).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(tree).toBeFocused();
  });

  test('gives the focus to the waves when its button has gone', async ({ page }) => {
    await openEmpty(page);
    const opener = page.locator('.wave-hint').getByRole('button', { name: 'Keys and mouse' });
    for (const close of ['Escape', '?']) {
      await opener.focus();
      await page.keyboard.press('Enter');
      await expect(dialog(page)).toBeVisible();
      await post(page, { type: 'layout', load: 1, rows: [{ signal: 'tb.u_a.clk' }] });
      await expect(page.locator('.wave-row')).toHaveCount(1);
      await page.keyboard.press(close);
      await expect(dialog(page)).toHaveCount(0);
      await expect(waves(page)).toBeFocused();
      await page.keyboard.press('Delete');
      await expect(opener).toBeVisible();
    }
  });

  test('stays open for a press inside it', async ({ page }) => {
    await open(page);
    await page.keyboard.press('?');
    await dialog(page).getByRole('heading', { name: 'Keys and mouse' }).click();
    await dialog(page).getByText('On macOS').click();
    await expect(dialog(page)).toBeVisible();
  });

  test('does not open while something else takes the character', async ({ page }) => {
    await open(page);
    await searchBox(page).focus();
    await page.keyboard.type('?');
    await expect(searchBox(page)).toHaveValue('?');
    await searchBox(page).fill('');
    await waves(page).focus();
    await page.keyboard.press('Shift+F10');
    await page.keyboard.press('?');
    await expect(page.getByRole('menu')).toBeVisible();
    await expect(dialog(page)).toHaveCount(0);
    await page.keyboard.press('Escape');
    await page.keyboard.press('s');
    await expect(page.locator('.wave-label').first()).toBeVisible();
    await page.keyboard.press('?');
    await expect(dialog(page)).toHaveCount(0);
    await page.keyboard.press('g');
    await page.keyboard.press('Escape');
  });

  test('searches actions, keys and sections', async ({ page }) => {
    await open(page);
    await page.keyboard.press('?');
    const count = await actions(page).count();
    expect(count).toBeGreaterThan(50);
    const size = (await dialog(page).boundingBox())!;
    await page.keyboard.type('edge');
    await expect(actions(page)).toHaveText([
      ...['Next rising edge', 'Previous rising edge'],
      ...['Next falling edge', 'Previous falling edge'],
    ]);
    await expect(dialog(page).getByRole('heading', { level: 3 })).toHaveText(['Time']);
    // The search box stays where it is.
    expect(await dialog(page).boundingBox()).toEqual(size);
    await search(page).fill('shift+g');
    await expect(actions(page)).toHaveText(['Dissolve the selected groups']);
    await search(page).fill('everywhere');
    await expect(actions(page)).toHaveCount(6);
    await search(page).fill('nothing like it');
    await expect(actions(page)).toHaveCount(0);
    await expect(dialog(page).getByRole('status')).toHaveText('Nothing matches');

    await page.keyboard.press('Escape');
    await expect(search(page)).toHaveValue('');
    await expect(actions(page)).toHaveCount(count);
    await expect(dialog(page).getByRole('status')).toHaveText('');
    await page.keyboard.type('zoom');
    await page.keyboard.press('?');
    await expect(dialog(page)).toHaveCount(0);
    await expect(waves(page)).toBeFocused();
  });

  test('shows each key as a cap, with the keys in line at the right', async ({ page }) => {
    await open(page);
    await page.setViewportSize({ width: 1400, height: 900 });
    await page.keyboard.press('?');
    const caps = dialog(page).locator('.wave-keys-row', { hasText: 'Previous rising edge' });
    await expect(caps.locator('kbd')).toHaveText(['Shift', 'R']);
    await expect(dialog(page).locator('kbd', { hasText: 'Left' }).first()).toHaveText('\u2190Left');
    const layout = await dialog(page).evaluate((element) => {
      const boxes = (selector: string): DOMRect[] =>
        [...element.querySelectorAll(selector)].map((each) => each.getBoundingClientRect());
      const keys = [...element.querySelectorAll('kbd')].map((each) => ({
        width: each.offsetWidth,
        height: each.offsetHeight,
      }));
      return {
        width: element.getBoundingClientRect().width,
        height: element.getBoundingClientRect().height,
        rowHeights: boxes('.wave-keys-row').map(({ height }) => height),
        ends: new Set(boxes('.wave-keys dd').map(({ right }) => Math.round(right))).size,
        capHeights: new Set(keys.map(({ height }) => height)).size,
        isWide: keys.every(({ width, height }) => width >= height),
      };
    });
    expect(layout.width).toBe(860);
    expect(layout.height).toBeLessThanOrEqual(720);
    // One line each, or two for a few long ones (how many depends on the font), in two columns.
    expect(Math.min(...layout.rowHeights)).toBeGreaterThanOrEqual(28);
    expect(Math.max(...layout.rowHeights)).toBeLessThan(50);
    expect(layout.rowHeights.filter((height) => height > 32).length).toBeLessThanOrEqual(4);
    expect(layout.ends).toBe(2);
    expect(layout.capHeights).toBe(1);
    expect(layout.isWide).toBe(true);
  });

  test('keeps the title and the search in view in a small editor', async ({ page }) => {
    await open(page);
    await page.setViewportSize({ width: 720, height: 400 });
    await page.keyboard.press('?');
    const list = dialog(page).getByRole('region', { name: 'Actions' });
    const xs = await dialog(page)
      .locator('section')
      .evaluateAll((all) => all.map((each) => each.getBoundingClientRect().left));
    expect(new Set(xs).size).toBe(1);
    await list.focus();
    await page.keyboard.press('End');
    await expect(actions(page).last()).toBeInViewport();
    await expect(search(page)).toBeInViewport({ ratio: 1 });
    await expect(dialog(page).getByRole('heading', { level: 2 })).toBeInViewport({ ratio: 1 });
    await expect(dialog(page).getByText('On macOS')).toBeInViewport({ ratio: 1 });
    await page.keyboard.press('Escape');
    await expect(dialog(page)).toHaveCount(0);
  });

  test('lets no key through to the waves, but saves and reloads', async ({ page }) => {
    await open(page);
    await page.mouse.click(...(await pointAt(page, 400)));
    await expect(cursor(page, 1)).toBeVisible();
    await page.keyboard.press('?');
    const state = async (): Promise<unknown[]> => [
      await page.locator('.wave-row').allTextContents(),
      await cursorTime(page, 1).textContent(),
      await cursorTime(page, 2).textContent(),
      await thumbWidth(page),
      await searchBox(page).isVisible(),
    ];
    const before = await state();
    const list = dialog(page).getByRole('region', { name: 'Actions' });
    for (const focused of [search(page), list]) {
      await focused.focus();
      for (const key of ['i', 'c', '2', 'l', 'b', 'd', 'Delete', '/', 'g', 'ArrowUp']) {
        await page.keyboard.press(key);
      }
      for (const key of ['z', 'f']) {
        await page.keyboard.press(`ControlOrMeta+${key}`);
      }
      await expect(focused).toBeFocused();
    }
    expect(await state()).toEqual(before);
    await page.keyboard.press('ControlOrMeta+s');
    await expect.poll(() => sentOf(page, 'saveLayout')).toHaveLength(1);
    await page.keyboard.press('ControlOrMeta+Shift+r');
    await expect.poll(() => sentOf(page, 'reload')).toHaveLength(1);
    await expect(dialog(page)).toBeVisible();
  });

  test('appears without motion for users who want less of it', async ({ page }) => {
    await open(page);
    const animation = (): Promise<string> =>
      dialog(page).evaluate((element) => getComputedStyle(element).animationName);
    await page.keyboard.press('?');
    expect(await animation()).toBe('wave-keys-appear');
    await page.emulateMedia({ reducedMotion: 'reduce' });
    expect(await animation()).toBe('none');
  });
});

for (const [theme, colors] of Object.entries(WAVE_THEMES)) {
  test(`has no serious accessibility violations: ${theme}`, async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await openEmpty(page);
    await setTheme(page, colors);
    await expect(page.locator('.wave-hint')).toBeVisible();
    expect(await seriousViolations(page)).toEqual([]);

    await addSignals(page, 'a clk');
    await sendData(page);
    await sendFormat(page, 1);
    await page.mouse.click(...(await pointAt(page, 950)));
    await page.keyboard.press('r');
    await expect(hint(page)).not.toHaveText('');
    expect(await seriousViolations(page)).toEqual([]);
    await page.mouse.click(...(await pointAt(page, 500)), { button: 'right' });
    await expect(page.getByRole('menu')).toBeVisible();
    expect(await seriousViolations(page)).toEqual([]);
    await page.keyboard.press('Escape');

    await page.keyboard.press('?');
    await page.locator('.wave-keys-row', { hasText: 'Move through time' }).first().hover();
    expect(await seriousViolations(page)).toEqual([]);
    await page.keyboard.type('nothing like it');
    expect(await seriousViolations(page)).toEqual([]);
  });
}
