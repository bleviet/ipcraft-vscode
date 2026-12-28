import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';
import {
  addSignals,
  design,
  harness,
  openRun,
  post,
  row,
  searchBox,
  sendFormat,
  shownRows,
  STREAM,
  waves,
} from './waveformPage';

const NAMES = Array.from({ length: 80 }, (_, i) => `s_${i}`);
const DESIGN = design(
  ['u_a', ['clk', 'rst']],
  ['u_long', NAMES],
  ['u_b', ['one']],
  ['u_s', STREAM]
);

const tree = (page: Page) => page.getByRole('tree', { name: 'Signals' });
const treeItem = (page: Page, name: string) => page.getByRole('treeitem', { name }).first();
const hideButton = (page: Page) =>
  page.getByRole('button', { name: 'Hide the signal panel (B)', exact: true });
const showButton = (page: Page) =>
  page.getByRole('button', { name: 'Show the signal panel (B)', exact: true });
const resizer = (page: Page) => page.getByRole('separator', { name: 'Resize the signal tree' });
const expand = (page: Page, name: string) =>
  treeItem(page, name).locator('.wave-tree-twistie').click();

async function open(page: Page, more = {}): Promise<void> {
  await page.goto(harness);
  await openRun(page, 1, DESIGN, more);
  await expect(tree(page)).toBeVisible();
}

const paneWidth = async (page: Page): Promise<number> =>
  (await page.locator('.wave-pane').boundingBox())!.width;

/**
 * Text and place of the entries in the tree. With `isShowing` it presses the first tool before,
 * in the same task: no frame can show anything else.
 */
const treeState = (page: Page, isShowing = false): Promise<string[]> =>
  page.locator('.wave-tree').evaluate((element, isPressing) => {
    if (isPressing) {
      document.querySelector<HTMLElement>('.wave-toolbar button')!.click();
    }
    const { top, bottom, left } = element.getBoundingClientRect();
    const rows = [...element.querySelectorAll('.wave-tree-row')]
      .map((each) => ({ each, box: each.getBoundingClientRect() }))
      .filter(({ box }) => box.bottom > top && box.top < bottom)
      .sort((a, b) => a.box.top - b.box.top)
      .map(({ each, box }) => {
        const name = each.querySelector('.wave-tree-name')!.textContent;
        return `${name} ${box.top} ${box.width} ${each.getAttribute('aria-selected')}`;
      });
    return [`${left} ${element.scrollTop}`, ...rows];
  }, isShowing);

test.describe('the signal panel', () => {
  test('gives its room to the waves and comes back as it was', async ({ page }) => {
    await open(page);
    await expand(page, 'u_long');
    await tree(page).evaluate((element) => (element.scrollTop = 700));
    await treeItem(page, 's_40').click();
    await treeItem(page, 's_42').click({ modifiers: ['Shift'] });
    await resizer(page).focus();
    await page.keyboard.press('ArrowRight');
    await waves(page).focus();
    await page.keyboard.press('i');
    const before = await treeState(page);
    /** Start and length of the range on show, in thousandths of the whole time. */
    const range = () =>
      page.locator('.wave-slider').evaluate((track) => {
        const all = track.getBoundingClientRect();
        const shown = track.firstElementChild!.getBoundingClientRect();
        return [shown.left - all.left, shown.width].map((x) => Math.round((x / all.width) * 1000));
      });
    // The zoom shows with the next frame.
    await expect.poll(async () => (await range())[1]).toBeLessThan(900);
    const time = await range();
    const width = await paneWidth(page);

    await hideButton(page).click();
    await expect(tree(page)).toBeHidden();
    await expect(resizer(page)).toBeHidden();
    await expect(searchBox(page)).toBeHidden();
    await expect(waves(page)).toBeFocused();
    expect((await page.locator('.wave-main').boundingBox())!.x).toBe(0);
    await expect.poll(() => paneWidth(page)).toBeGreaterThan(width + 200);
    await expect.poll(range).toEqual(time);

    expect(await treeState(page, true)).toEqual(before);
    await expect(waves(page)).toBeFocused();
    await expect(resizer(page)).toBeVisible();
    expect(await paneWidth(page)).toBe(width);
    await expect.poll(range).toEqual(time);
  });

  test('keeps the search, and has the right rows after another size and run', async ({ page }) => {
    await page.setViewportSize({ width: 1000, height: 300 });
    await open(page);
    await searchBox(page).fill('s_');
    await tree(page).evaluate((element) => (element.scrollTop = 600));
    await expect(treeItem(page, 's_30')).toBeVisible();
    await hideButton(page).click();
    await page.setViewportSize({ width: 1000, height: 900 });
    await openRun(page, 2, design(['u_a', ['clk']], ['u_long', NAMES.slice(1)]));
    await expect(hideButton(page)).toHaveCount(0);

    const [place, ...rows] = await treeState(page, true);
    await expect(searchBox(page)).toHaveValue('s_');
    expect(place).toMatch(/ 600$/);
    // The list ends below the view, which is full of rows.
    const { height } = (await tree(page).boundingBox())!;
    expect(rows.length).toBeGreaterThanOrEqual(Math.floor(height / 22));
    expect(rows[0]).toMatch(/^s_28 /);
  });

  test('hides and shows with B in the waves and in the tree, once per press', async ({ page }) => {
    await open(page);
    await addSignals(page, 'clk');
    await page.keyboard.press('b');
    await expect(tree(page)).toBeHidden();
    await expect(waves(page)).toBeFocused();
    await page.keyboard.down('b');
    await page.keyboard.down('b');
    await page.keyboard.down('b');
    await page.keyboard.up('b');
    await expect(tree(page)).toBeVisible();
    await expect(waves(page)).toBeFocused();

    // From the tree the focus goes to the waves, which get the repeats.
    await tree(page).focus();
    await page.keyboard.down('b');
    await page.keyboard.down('b');
    await page.keyboard.up('b');
    await expect(tree(page)).toBeHidden();
    await expect(waves(page)).toBeFocused();
    await page.keyboard.press('b');
    await expect(tree(page)).toBeVisible();
    await expect(waves(page)).toBeFocused();
    await page.keyboard.press('ControlOrMeta+b');
    await expect(tree(page)).toBeVisible();
  });

  test('leaves B to text inputs, labels and menus', async ({ page }) => {
    await open(page);
    await addSignals(page, 'clk', 'rst');
    await searchBox(page).press('b');
    await expect(searchBox(page)).toHaveValue('b');
    await searchBox(page).fill('');
    await waves(page).focus();
    await page.keyboard.press('g');
    await page.keyboard.type('bb');
    await page.keyboard.press('Enter');
    expect((await shownRows(page)).join()).toContain('bb');
    await page.keyboard.press('s');
    await expect(page.locator('.wave-label')).not.toHaveCount(0);
    await page.keyboard.press('b');
    await expect(page.locator('.wave-label')).toHaveCount(0);
    for (const list of [waves(page), tree(page)]) {
      await list.focus();
      await page.keyboard.press('ArrowDown');
      await page.keyboard.press('Shift+F10');
      await expect(page.getByRole('menu')).toBeVisible();
      await page.keyboard.press('b');
      await expect(page.getByRole('menu')).toBeVisible();
      await page.keyboard.press('Escape');
    }
    await expect(tree(page)).toBeVisible();
  });

  test('moves the focus only out of the panel', async ({ page }) => {
    await open(page);
    for (const inside of [searchBox(page), tree(page), resizer(page)]) {
      await inside.focus();
      await hideButton(page).click();
      await expect(waves(page)).toBeFocused();
      await showButton(page).click();
      await expect(waves(page)).toBeFocused();
    }
    const other = page.getByRole('button', { name: 'Zoom in (I)' });
    await other.focus();
    await hideButton(page).click();
    await expect(other).toBeFocused();
    await hideButton(page).or(showButton(page)).focus();
    await page.keyboard.press('Enter');
    await expect(hideButton(page)).toBeFocused();
  });

  test('comes back for the search with its text selected', async ({ page }) => {
    await open(page);
    await searchBox(page).fill('clk');
    for (const key of ['ControlOrMeta+f', '/']) {
      await waves(page).focus();
      await page.keyboard.press('b');
      await expect(tree(page)).toBeHidden();
      await waves(page).evaluate((element, pressed) => {
        // The focus is there before the key press is over.
        const init = { bubbles: true, cancelable: true };
        const press =
          pressed === '/' ? { ...init, key: '/' } : { ...init, key: 'f', ctrlKey: true };
        element.dispatchEvent(new KeyboardEvent('keydown', press));
        Object.assign(window, { focused: document.activeElement?.getAttribute('aria-label') });
      }, key);
      expect(await page.evaluate(() => (window as unknown as { focused: string }).focused)).toBe(
        'Search signals'
      );
      await page.keyboard.type('rst');
      await expect(searchBox(page)).toHaveValue('rst');
      await expect(hideButton(page)).toBeVisible();
    }
  });

  test('says in the empty waves how it comes back, and stays hidden in a new run', async ({
    page,
  }) => {
    await open(page);
    const hint = page.locator('.wave-hint');
    await expect(hint).toContainText('Double-click a signal or a module on the left');
    await expect(hint).not.toContainText('hidden');
    await hideButton(page).click();
    await expect(hint).toContainText('The signal panel is hidden.');
    await openRun(page, 2, DESIGN);
    await post(page, { type: 'fileChanged', canLoad: true });
    await expect(page.locator('.wave-file-bar')).toContainText('The file has changed.');
    await expect(tree(page)).toBeHidden();
    await expect(showButton(page)).toBeVisible();
  });
});

/** The marks of the entries in the tree, by the names. */
const marks = (page: Page): Promise<Record<string, string | null>> =>
  page.locator('.wave-tree-row').evaluateAll((rows) =>
    Object.fromEntries(
      rows.flatMap((each) => {
        const mark = each.querySelector('[role=img]');
        const name = each.querySelector('.wave-tree-name')!.textContent;
        return mark ? [[name, mark.getAttribute('aria-label')]] : [];
      })
    )
  );

test.describe('the marks in the signal panel', () => {
  test('follow every change of the rows', async ({ page }) => {
    await open(page);
    expect(await marks(page)).toEqual({});
    await expand(page, 'u_a');
    await addSignals(page, 'u_a clk');
    const some = {
      tb: '1 of 88 signals in the waves',
      u_a: '1 of 2 signals in the waves',
      clk: 'In the waves',
    };
    expect(await marks(page)).toEqual(some);
    await expect(treeItem(page, 'clk')).toHaveAttribute('title', 'clk\nIn the waves');
    await expect(treeItem(page, 'rst')).toHaveAttribute('title', 'rst');
    await expect(
      page.getByRole('treeitem', { name: 'u_a 1 of 2 signals in the waves' })
    ).toBeVisible();

    await treeItem(page, 'u_a').dblclick();
    await treeItem(page, 'u_b').dblclick();
    const all = {
      tb: '3 of 88 signals in the waves',
      u_a: 'All 2 signals in the waves',
      ...{ clk: 'In the waves', rst: 'In the waves', u_b: 'Its signal is in the waves' },
    };
    expect(await marks(page)).toEqual(all);
    await waves(page).focus();
    await page.keyboard.press('ControlOrMeta+z');
    await page.keyboard.press('ControlOrMeta+z');
    expect(await marks(page)).toEqual(some);
    await page.keyboard.press('ControlOrMeta+z');
    expect(await marks(page)).toEqual({});
    for (let i = 0; i < 3; i++) {
      await page.keyboard.press('ControlOrMeta+y');
    }
    expect(await marks(page)).toEqual(all);
    await row(page, 'clk').click();
    await page.keyboard.press('Delete');
    expect((await marks(page)).u_a).toBe('1 of 2 signals in the waves');

    await post(page, { type: 'layout', load: 1, rows: [{ signal: 'tb.u_b.one' }] });
    await expect
      .poll(() => marks(page))
      .toEqual({ tb: '1 of 88 signals in the waves', u_b: 'Its signal is in the waves' });
    await openRun(page, 2, design(['u_a', ['clk', 'rst']], ['u_b', ['two']]));
    await expect.poll(() => marks(page)).toEqual({});
    await openRun(page, 3, design(['u_b', ['two', 'one']]));
    await expect
      .poll(() => marks(page))
      .toEqual({ tb: '1 of 2 signals in the waves', u_b: '1 of 2 signals in the waves' });
  });

  test('are right when the panel comes back', async ({ page }) => {
    await open(page);
    await expand(page, 'u_a');
    await addSignals(page, 'u_a clk');
    await page.keyboard.press('b');
    await page.keyboard.press('Delete');
    await page.keyboard.press('b');
    expect(await marks(page)).toEqual({});
  });

  test('show in search results, after the path', async ({ page }) => {
    await open(page);
    await searchBox(page).fill('u_a clk');
    await searchBox(page).press('Enter');
    await expect(treeItem(page, 'clk')).toHaveAttribute('title', 'tb.u_a.clk\nIn the waves');
    await searchBox(page).fill('aclk');
    expect(await marks(page)).toEqual({});
  });

  test('stay in view beside long names, ranges and paths', async ({ page }) => {
    const long = 'a_rather_long_name_of_a_signal_with_data';
    const deep = 'a_rather_long_module_name';
    await page.setViewportSize({ width: 800, height: 600 });
    await page.goto(harness);
    await openRun(page, 1, design([deep, ['x', long]]));
    await expect(tree(page)).toBeVisible();
    await resizer(page).focus();
    for (let i = 0; i < 30; i++) {
      await page.keyboard.press('ArrowLeft');
    }
    expect((await page.locator('.wave-side').boundingBox())!.width).toBe(140);
    await page.getByRole('button', { name: 'Add all signals' }).click();
    await expand(page, deep);

    const expectInView = async (count: number): Promise<void> => {
      const right = (await tree(page).boundingBox())!.width;
      const rows = page.locator('.wave-tree-row');
      await expect(rows).toHaveCount(count);
      for (const each of await rows.all()) {
        const mark = (await each.getByRole('img').boundingBox())!;
        expect(mark.x + mark.width).toBeLessThanOrEqual(right);
        for (const text of await each.locator('.wave-tree-name, .wave-path').all()) {
          const { x, width } = (await text.boundingBox())!;
          expect(x + width).toBeLessThanOrEqual(mark.x);
        }
        expect((await each.locator('.wave-tree-name').boundingBox())!.width).toBeGreaterThan(5);
      }
    };
    await expectInView(4);
    await searchBox(page).fill('a_rather');
    await expectInView(2);
    // A short name stays whole, and the path gives way.
    const short = page.locator('.wave-tree-name').getByText('x', { exact: true });
    expect(await short.evaluate((each) => each.scrollWidth - each.clientWidth)).toBe(0);
  });

  // As VS Code sets them.
  const THEMES = {
    dark: {
      ...{ 'sideBar-background': '#181818', 'sideBar-foreground': '#cccccc' },
      'list-highlightForeground': '#2aaaff',
      ...{ 'list-activeSelectionBackground': '#04395e', 'list-activeSelectionForeground': '#fff' },
    },
    light: {
      ...{ foreground: '#3b3b3b', 'editor-background': '#ffffff', 'editor-foreground': '#3b3b3b' },
      ...{ 'sideBar-background': '#f8f8f8', 'sideBar-foreground': '#3b3b3b' },
      'list-highlightForeground': '#0066bf',
      ...{ 'list-activeSelectionBackground': '#0060c0', 'list-activeSelectionForeground': '#fff' },
      'list-inactiveSelectionBackground': '#e4e6f1',
    },
    'high contrast': {
      ...{ foreground: '#ffffff', 'editor-background': '#000000', 'editor-foreground': '#ffffff' },
      ...{ 'sideBar-background': '#000000', 'sideBar-foreground': '#ffffff' },
      'list-highlightForeground': '#f38518',
      ...{ contrastBorder: '#6fc3df', contrastActiveBorder: '#f38518' },
      'list-inactiveSelectionBackground': 'transparent',
    },
    'no colors of a theme': {},
  };
  for (const [theme, colors] of Object.entries(THEMES)) {
    test(`have no serious accessibility violations: ${theme}`, async ({ page }) => {
      await open(page);
      await page.evaluate((values) => {
        for (const [name, color] of Object.entries(values)) {
          document.documentElement.style.setProperty(`--vscode-${name}`, color);
        }
      }, colors);
      await expand(page, 'u_a');
      await expand(page, 'u_s');
      await addSignals(page, 'u_a clk', 'u_b one', 's_tdata');
      await sendFormat(page, 1);
      const expectNone = async (): Promise<void> => {
        const { violations } = await new AxeBuilder({ page }).include('.wave-side').analyze();
        expect(
          violations
            .filter(({ impact }) => impact === 'serious' || impact === 'critical')
            .map(({ id, nodes }) => [id, nodes.map(({ any }) => any.map((each) => each.message))])
        ).toEqual([]);
      };
      // One entry of each kind, selected without and with the focus.
      await treeItem(page, 'u_a').click();
      for (const name of ['clk', 'u_b', 's_tdata']) {
        await treeItem(page, name).click({ modifiers: ['ControlOrMeta'] });
      }
      await expectNone();
      await waves(page).focus();
      await expectNone();
      await treeItem(page, 'rst').click();
      await expectNone();
      await treeItem(page, 'rst').click({ button: 'right' });
      await expect(page.getByRole('menuitem').first()).toBeVisible();
      await expectNone();
      await page.keyboard.press('Escape');
      await searchBox(page).fill('clk');
      await expectNone();
    });
  }
});
