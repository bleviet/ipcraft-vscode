import { expect, test, type Frame, type Page } from '@playwright/test';
import { design, harness, openRun, post, waves } from './waveformPage';

const NAMES = Array.from({ length: 60 }, (_, i) => `s_${i}`);

/**
 * Opens the page in a frame with `count` rows. An input outside stands for a list or dialog of
 * VS Code: when it takes the focus, no element in the frame has it any more, also afterwards.
 */
async function openInFrame(page: Page, count = 3): Promise<Frame> {
  await page.goto(harness);
  await page.evaluate(() => {
    document.body.innerHTML =
      '<input id="outside"><iframe style="width: 1000px; height: 500px"></iframe>';
    document.querySelector('iframe')!.src = window.location.href;
  });
  await expect.poll(() => page.frames().length).toBe(2);
  const frame = page.frames()[1];
  await frame.waitForFunction(
    // It listens before it says that it is ready.
    () => (window as unknown as { __vscodeMessages?: unknown[] }).__vscodeMessages?.length === 1
  );
  const layout = NAMES.slice(0, count).map((name) => ({ signal: `tb.u.${name}` }));
  await openRun(frame, 1, design(['u', NAMES]), { layout });
  await expect(frame.locator('.wave-row').first()).toBeVisible();
  return frame;
}

const leave = async (page: Page, frame: Frame): Promise<void> => {
  await page.locator('#outside').focus();
  await expect.poll(() => frame.evaluate(() => document.activeElement?.tagName)).toBe('BODY');
};
/** As VS Code does when its list closes. */
const comeBack = (page: Page): Promise<void> =>
  page.evaluate(() => document.querySelector('iframe')!.contentWindow!.focus());
const grid = (frame: Frame) => frame.getByRole('treegrid', { name: 'Waves' });

test('gives the focus back to the waves, without scrolling', async ({ page }) => {
  const frame = await openInFrame(page, 60);
  await frame.getByRole('row', { name: 's_2' }).first().click();
  await grid(frame).focus();
  const scroller = frame.locator('.wave-scroller');
  await scroller.evaluate((element) => (element.scrollTop = 500));
  await leave(page, frame);
  await comeBack(page);
  await expect(grid(frame)).toBeFocused();
  expect(await scroller.evaluate((element) => element.scrollTop)).toBe(500);
  await page.keyboard.press('d');
  await expect(frame.getByRole('textbox', { name: 'Name of the divider' })).toBeFocused();
  // Its name is accepted when the focus goes, and then the input is gone.
  await page.keyboard.type('Out');
  await leave(page, frame);
  await comeBack(page);
  await expect(grid(frame)).toBeFocused();
  await expect(frame.getByRole('row', { name: 'Divider Out' })).toBeVisible();
});

test('gives the focus back to a text input with its selection', async ({ page }) => {
  const frame = await openInFrame(page);
  const search = frame.getByRole('combobox', { name: 'Search signals' });
  await search.fill('abcdef');
  await search.evaluate((input: HTMLInputElement) => input.setSelectionRange(1, 3));
  await leave(page, frame);
  await comeBack(page);
  await expect(search).toBeFocused();
  expect(
    await search.evaluate((input: HTMLInputElement) => [input.selectionStart, input.selectionEnd])
  ).toEqual([1, 3]);
});

test('leaves the focus to a click that comes back', async ({ page }) => {
  const frame = await openInFrame(page);
  const search = frame.getByRole('combobox', { name: 'Search signals' });
  await frame.evaluate(() => {
    const focused: string[] = [];
    Object.assign(window, { focused });
    document.addEventListener('focusin', ({ target }) =>
      focused.push((target as Element).getAttribute('aria-label') ?? '')
    );
  });
  await grid(frame).focus();
  await leave(page, frame);
  await search.click();
  await expect(search).toBeFocused();
  expect(await frame.evaluate(() => (window as unknown as { focused: string[] }).focused)).toEqual([
    ...['Waves', 'Search signals'],
  ]);
  // A button keeps the focus where it was, so the keys of the waves work after it.
  await grid(frame).focus();
  await leave(page, frame);
  await frame.getByRole('button', { name: 'Zoom in (I)' }).click();
  await comeBack(page);
  await expect(grid(frame)).toBeFocused();
});

test('takes no focus that nothing had, and none from an element', async ({ page }) => {
  await page.goto(harness);
  await openRun(page, 1, design(['u', NAMES]));
  await expect(waves(page)).toBeVisible();
  const focusWindow = (): Promise<boolean> =>
    page.evaluate(() => window.dispatchEvent(new Event('focus')));
  const active = (): Promise<string | undefined> =>
    page.evaluate(() => document.activeElement?.tagName);
  await focusWindow();
  expect(await active()).toBe('BODY');
  await waves(page).focus();
  await page.getByRole('combobox', { name: 'Search signals' }).focus();
  await focusWindow();
  expect(await active()).toBe('INPUT');
  await post(page, { type: 'error', message: 'stopped' });
  await focusWindow();
  expect(await active()).toBe('INPUT');
});

test('does not lose the focus in a signal panel that gets hidden', async ({ page }) => {
  const frame = await openInFrame(page);
  await frame.getByRole('combobox', { name: 'Search signals' }).focus();
  await leave(page, frame);
  await frame.getByRole('button', { name: 'Hide the signal panel (B)' }).click();
  await expect(grid(frame)).toBeFocused();
  await leave(page, frame);
  await comeBack(page);
  await expect(grid(frame)).toBeFocused();
});

test('ends a drag of rows when VS Code takes the focus', async ({ page }) => {
  const frame = await openInFrame(page);
  const [from, to] = [
    (await frame.locator('.wave-row').nth(2).boundingBox())!,
    (await frame.locator('.wave-row').nth(0).boundingBox())!,
  ];
  await page.mouse.move(from.x + 60, from.y + 12);
  await page.mouse.down();
  await page.mouse.move(to.x + 60, to.y + 4, { steps: 3 });
  await expect(frame.locator('.wave-drop-line')).toBeVisible();
  await leave(page, frame);
  await expect(frame.locator('.wave-drop-line')).toHaveCount(0);
  await page.mouse.up();
  await expect(frame.locator('.wave-row').nth(2)).toContainText('s_2');
  await comeBack(page);
  await expect(grid(frame)).toBeFocused();
});
