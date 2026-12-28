/** Collapsing and expanding all rows of the waves, and Space, which does what Enter does. */

import { expect, test, type Locator, type Page } from '@playwright/test';
import type { LayoutRow } from '../../shared/waveLayout';
import { expectRows, named, selected } from './waveformDragPage';
import {
  design,
  harness,
  openRun,
  row,
  searchBox,
  sentOf,
  sendSignals,
  seriousViolations,
  setTheme,
  WAVE_THEMES,
  waves,
} from './waveformPage';

const LONG = Array.from({ length: 200 }, (_, i) => `s_${i}`);
const DESIGN = design(['u', ['a', 'b', 'c', 'd', 'e']], ['v', LONG]);
const signals = (...names: string[]): LayoutRow[] =>
  names.map((name) => ({ signal: `tb.${name}` }));

/** a, G1 (b, G2 (c)), Rest, G3 (d), e */
const ROWS: LayoutRow[] = [
  ...signals('u.a'),
  { group: 'G1', rows: [...signals('u.b'), { group: 'G2', rows: signals('u.c') }] },
  { divider: 'Rest' },
  { group: 'G3', rows: signals('u.d') },
  ...signals('u.e'),
];
const EXPANDED = [...['1 a', '1 G1', '2 b', '2 G2', '3 c', '1 Divider Rest', '1 G3', '2 d', '1 e']];
const COLLAPSED = ['1 a', '1 G1', '1 Divider Rest', '1 G3', '1 e'];

const header = (page: Page): Locator => page.getByRole('columnheader', { name: 'Name' });
const button = (page: Page, name: string): Locator => header(page).getByRole('button', { name });
const item = (page: Page, name: string): Locator =>
  page.getByRole('menuitem', { name, exact: true });

async function open(page: Page, layout = ROWS): Promise<void> {
  await page.goto(harness);
  await openRun(page, 1, DESIGN, { layout });
  await expect(page.locator('.wave-row').first()).toBeVisible();
}

test.describe('all rows', () => {
  test('collapse and expand by the buttons beside the name', async ({ page }) => {
    await open(page);
    await named(page, 'c').click();
    await expect(button(page, 'Expand all')).toBeDisabled();
    await button(page, 'Collapse all').click();
    await expectRows(page, COLLAPSED);
    // The nearest row above that is still there.
    expect(await selected(page)).toEqual(['G1']);
    await expect(button(page, 'Collapse all')).toBeDisabled();
    await expect(waves(page)).toBeFocused();

    // An inner group shows closed, and can be collapsed again when its own does not show.
    await page.keyboard.press('Enter');
    await expectRows(page, ['1 a', '1 G1', '2 b', '2 G2', ...COLLAPSED.slice(2)]);
    await expect(button(page, 'Collapse all')).toBeEnabled();
    await button(page, 'Expand all').click();
    await expectRows(page, EXPANDED);
    await expect(waves(page)).toBeFocused();
  });

  test('collapse and expand by the menu alone, without a step to undo', async ({ page }) => {
    await open(page);
    await named(page, 'e').click();
    await page.keyboard.press('Delete');
    await named(page, 'd').click();
    await page.keyboard.press('Shift+F10');
    await expect(item(page, 'Expand all')).toBeDisabled();
    // Above the color and the last item.
    for (const key of ['End', 'ArrowUp', 'ArrowUp', 'Enter']) {
      await page.keyboard.press(key);
    }
    await expectRows(page, COLLAPSED.slice(0, -1));
    expect(await selected(page)).toEqual(['G3']);
    await expect(waves(page)).toBeFocused();

    await page.keyboard.press('Shift+F10');
    await expect(item(page, 'Collapse all')).toBeDisabled();
    for (const key of ['End', 'ArrowUp', 'ArrowUp', 'Enter']) {
      await page.keyboard.press(key);
    }
    await expectRows(page, EXPANDED.slice(0, -1));

    // Undo brings back the row; the groups stay as they are.
    await button(page, 'Collapse all').click();
    await page.keyboard.press('ControlOrMeta+z');
    await expectRows(page, COLLAPSED);
    await expect(page.getByRole('button', { name: /^Undo/ })).toBeDisabled();
  });

  test('select no group that the user has not, so that Delete keeps them', async ({ page }) => {
    await open(page);
    await named(page, 'c').click();
    await named(page, 'e').click({ modifiers: ['ControlOrMeta'] });
    await button(page, 'Collapse all').click();
    await expectRows(page, COLLAPSED);
    expect(await selected(page)).toEqual(['e']);
    await page.keyboard.press('Delete');
    await expectRows(page, COLLAPSED.slice(0, -1));
  });

  test('stay in reach when the name column is wider than the table', async ({ page }) => {
    await open(page);
    await page.setViewportSize({ width: 700, height: 500 });
    const resizer = page.getByRole('separator', { name: 'Resize the name column' });
    await resizer.focus();
    for (let i = 0; i < 60; i++) {
      await page.keyboard.press('ArrowRight');
    }
    const table = (await waves(page).boundingBox())!;
    expect(Number(await resizer.getAttribute('aria-valuenow'))).toBeGreaterThan(table.width);
    for (const name of ['Expand all', 'Collapse all']) {
      const { x, width } = (await button(page, name).boundingBox())!;
      expect(x + width).toBeLessThanOrEqual(table.x + table.width);
    }
    await button(page, 'Collapse all').click();
    await expectRows(page, COLLAPSED);
  });

  test('keep the focus in the waves when a button is used by keyboard', async ({ page }) => {
    await open(page);
    await button(page, 'Collapse all').focus();
    await page.keyboard.press('Space');
    await expectRows(page, COLLAPSED);
    await expect(waves(page)).toBeFocused();
  });

  test('are saved as they are, with a name that was being edited', async ({ page }) => {
    await open(page);
    await named(page, 'G2').click();
    await page.keyboard.press('F2');
    await page.getByRole('textbox', { name: 'Name of the group' }).fill('Inner');
    await button(page, 'Collapse all').click();
    await expectRows(page, COLLAPSED);
    await page.keyboard.press('ControlOrMeta+s');
    const inner = { group: 'Inner', collapsed: true, rows: signals('u.c') };
    await expect
      .poll(() => sentOf(page, 'saveLayout'))
      .toMatchObject([
        {
          rows: [
            ...signals('u.a'),
            { group: 'G1', collapsed: true, rows: [...signals('u.b'), inner] },
            { divider: 'Rest' },
            { group: 'G3', collapsed: true, rows: signals('u.d') },
            ...signals('u.e'),
          ],
        },
      ]);
  });

  test('keep the active row in view', async ({ page }) => {
    const long = signals(...LONG.map((name) => `v.${name}`));
    await open(page, [...long.slice(0, 100), { group: 'Long', rows: long.slice(100) }]);
    await page.locator('.wave-scroller').evaluate((each) => each.scrollTo(0, each.scrollHeight));
    await named(page, 's_199').click();
    await button(page, 'Collapse all').click();
    await expect(named(page, 'Long')).toBeInViewport();
    await expect(named(page, 'Long')).toHaveAttribute('data-active', 'true');
  });

  test('have buttons that stay in a narrow column, whose name gives way', async ({ page }) => {
    await open(page);
    const resizer = page.getByRole('separator', { name: 'Resize the name column' });
    await resizer.focus();
    for (let i = 0; i < 40; i++) {
      await page.keyboard.press('ArrowLeft');
    }
    const box = (await header(page).boundingBox())!;
    expect(box.width).toBe(Number(await resizer.getAttribute('aria-valuemin')));
    for (const name of ['Expand all', 'Collapse all']) {
      const { x, width } = (await button(page, name).boundingBox())!;
      expect(x).toBeGreaterThanOrEqual(box.x);
      expect(x + width).toBeLessThanOrEqual(box.x + box.width - 3);
      expect(width).toBe(22);
    }
    await button(page, 'Collapse all').click();
    await expectRows(page, COLLAPSED);
  });

  for (const [theme, colors] of Object.entries(WAVE_THEMES)) {
    test(`have no serious accessibility violations: ${theme}`, async ({ page }) => {
      await open(page);
      await setTheme(page, colors);
      await sendSignals(
        page,
        [0, 1, 2, 3, 4].map((id) => [id, 0, 1])
      );
      await expect(page.getByText('Loading')).toHaveCount(0);
      expect(await seriousViolations(page)).toEqual([]);
    });
  }
});

test.describe('Space', () => {
  test('collapses and expands a group, and never scrolls the rows', async ({ page }) => {
    await open(page, [...ROWS, ...signals(...LONG.map((name) => `v.${name}`))]);
    const top = (): Promise<number> =>
      page.locator('.wave-scroller').evaluate((each) => each.scrollTop);
    await named(page, 'G1').click();
    await page.keyboard.press('Space');
    await expect(named(page, 'b')).toHaveCount(0);
    await page.keyboard.press('Space');
    await expect(named(page, 'c')).toBeVisible();
    // Nothing to collapse.
    for (const name of ['a', 'Divider Rest']) {
      await row(page, name).click();
      await page.keyboard.press('Space');
      await page.keyboard.press('Shift+Space');
    }
    await page.evaluate(() => new Promise((done) => setTimeout(done, 200)));
    expect(await top()).toBe(0);
    await expect(named(page, 'c')).toBeVisible();
  });

  test('does so for all rows that Shift and a click select, and back', async ({ page }) => {
    await open(page);
    const G1_OPEN = ['1 a', '1 G1', '2 b', '2 G2', '1 Divider Rest', '1 G3', '2 d', '1 e'];
    await named(page, 'G2').locator('.codicon').click();
    await expectRows(page, G1_OPEN);
    await named(page, 'a').click();
    await named(page, 'e').click({ modifiers: ['Shift'] });
    await page.keyboard.press('Space');
    await expectRows(page, COLLAPSED);
    expect(await selected(page)).toEqual(['a', 'G1', '|', 'G3', 'e']);
    await expect(named(page, 'e')).toHaveAttribute('data-active', 'true');
    // The inner group is as it was.
    await page.keyboard.press('Space');
    await expectRows(page, G1_OPEN);
    // The menu does the same.
    await page.keyboard.press('Shift+F10');
    await item(page, 'Collapse selected').click();
    await expectRows(page, COLLAPSED);
    await page.keyboard.press('Shift+F10');
    await item(page, 'Expand selected').click();
    await expectRows(page, G1_OPEN);
    // The arrow is for its own row.
    await named(page, 'G3').locator('.codicon').click();
    await expect(named(page, 'd')).toHaveCount(0);
    await expect(named(page, 'b')).toBeVisible();
  });

  test('says when there is no group in the selection', async ({ page }) => {
    await open(page);
    const hint = page.locator('.wave-footer-hint');
    await named(page, 'a').click();
    await page.keyboard.press('Space');
    await expect(hint).toHaveText('No group in the selection');
    await row(page, 'Divider Rest').click();
    await expect(hint).toHaveText('');
    await page.keyboard.press('Enter');
    await expect(hint).toHaveText('No group in the selection');
    await named(page, 'G1').click();
    await page.keyboard.press('Enter');
    await expect(hint).toHaveText('');
    await expect(named(page, 'b')).toHaveCount(0);
  });

  test('acts once while it is held, as Enter does', async ({ page }) => {
    await open(page, [...ROWS, ...signals(...LONG.map((name) => `v.${name}`))]);
    for (const key of ['Space', 'Enter']) {
      await named(page, 'G1').click();
      for (let i = 0; i < 4; i++) {
        // From the second time on it is a repeat.
        await page.keyboard.down(key);
      }
      await page.keyboard.up(key);
      await expect(named(page, 'b')).toHaveCount(0);
      await page.keyboard.press(key);
      await expect(named(page, 'b')).toBeVisible();
    }
    await page.evaluate(() => new Promise((done) => setTimeout(done, 200)));
    expect(await page.locator('.wave-scroller').evaluate((each) => each.scrollTop)).toBe(0);
    // Also when it starts on a button, which leaves the focus to the waves.
    await button(page, 'Collapse all').focus();
    for (let i = 0; i < 4; i++) {
      await page.keyboard.down('Enter');
    }
    await page.keyboard.up('Enter');
    await expect(waves(page)).toBeFocused();
    await expect(named(page, 'G1')).toHaveAttribute('aria-expanded', 'false');
  });

  test('is typed into a name', async ({ page }) => {
    await open(page);
    await named(page, 'G1').click();
    await page.keyboard.press('F2');
    await page.keyboard.type('Bus one');
    await page.keyboard.press('Enter');
    await expect(named(page, 'Bus one')).toBeVisible();
    await expect(named(page, 'b')).toBeVisible();
  });

  test('adds from the tree, with Shift everything below', async ({ page }) => {
    await page.goto(harness);
    await openRun(page, 1, DESIGN);
    const node = (name: string): Locator => page.getByRole('treeitem', { name }).first();
    await node('u').click();
    await page.keyboard.press('Space');
    await expect(waves(page).locator('.wave-row')).toHaveCount(6);
    await waves(page).focus();
    await page.keyboard.press('ControlOrMeta+a');
    await page.keyboard.press('Delete');
    await node('tb').click();
    await page.keyboard.press('Shift+Space');
    await expect(waves(page)).toHaveAttribute('aria-rowcount', /^2\d\d$/);
  });

  test('is typed into the search box and adds nothing', async ({ page }) => {
    await page.goto(harness);
    await openRun(page, 1, DESIGN);
    await searchBox(page).click();
    await page.keyboard.type('u c');
    await expect(searchBox(page)).toHaveValue('u c');
    await expect(waves(page).locator('.wave-row')).toHaveCount(0);
    await page.keyboard.press('Enter');
    await expect(waves(page).locator('.wave-row')).toHaveCount(1);
  });
});
