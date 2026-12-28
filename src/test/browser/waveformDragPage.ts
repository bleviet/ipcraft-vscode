/** What the browser tests of dragging in the waveform viewer share. */

import { expect, type Locator, type Page } from '@playwright/test';
import { shownRows } from './waveformPage';

export const expectRows = (page: Page, rows: string[]): Promise<void> =>
  expect.poll(() => shownRows(page)).toEqual(rows);
/** The row of a signal or a group; the names here are also parts of others. */
export const named = (page: Page, name: string): Locator =>
  page.locator('.wave-row').filter({
    has: page.locator('.wave-signal-name, .wave-group-name').getByText(name, { exact: true }),
  });
export const selected = (page: Page): Promise<string[]> =>
  page
    .locator('.wave-row[aria-selected="true"]')
    .evaluateAll((rows) =>
      rows
        .sort((a, b) => Number(a.ariaRowIndex) - Number(b.ariaRowIndex))
        .map(
          (each) => each.querySelector('.wave-signal-name, .wave-group-name')?.textContent ?? '|'
        )
    );
export const line = (page: Page): Locator => page.locator('.wave-drop-line');
export const label = (page: Page): Locator => page.locator('.wave-drag-label');
export const target = (page: Page): Locator => page.locator('.wave-drop-target');
export const scroller = (page: Page): Locator => page.locator('.wave-scroller');
export const scrollTop = (page: Page): Promise<number> =>
  scroller(page).evaluate((element) => element.scrollTop);
export const boxOf = async (item: Locator) => (await item.boundingBox())!;

/** A point at a part of the height of a row; `x` from the left end of the rows. */
export async function pointIn(item: Locator, part: number, x = 60): Promise<[number, number]> {
  const box = await boxOf(item);
  return [box.x + x, box.y + box.height * part];
}
/** Presses a row and takes it to a point, but does not release it. */
export async function drag(page: Page, from: Locator, to: [number, number]): Promise<void> {
  await page.mouse.move(...(await pointIn(from, 0.5)));
  await page.mouse.down();
  await page.mouse.move(...to, { steps: 3 });
}
export const TOP = 0.2;
export const BOTTOM = 0.8;
/** The first level of names, and the one in a group. */
export const OUTSIDE = 24;
export const INSIDE = 40;
