/** The time between the cursors: the line in the ruler and the buttons of the bottom line. */

import { expect, test, type Locator, type Page } from '@playwright/test';
import {
  addSignals,
  cursorTime,
  design,
  harness,
  openRun,
  row,
  sendSignals,
  seriousViolations,
  setTheme,
  WAVE_THEMES,
  waves,
} from './waveformPage';

const DESIGN = design(['u_a', ['clk', 'data_0']]);

const pane = (page: Page): Locator => page.locator('.wave-pane');
const line = (page: Page): Locator => page.locator('.wave-span');
const text = (page: Page): Locator => page.locator('.wave-span-text');
const cursor = (page: Page, index: 1 | 2): Locator =>
  page.locator(`.wave-cursor[data-cursor="${index}"]`);
const readout = (page: Page): Locator => page.getByRole('group', { name: 'Cursors' });
const cursorButton = (page: Page, index: 1 | 2): Locator =>
  readout(page).getByRole('button', { name: `Cursor ${index}` });
const spanButton = (page: Page): Locator =>
  readout(page).getByRole('button', { name: 'Time between the cursors' });

async function open(page: Page): Promise<void> {
  await page.goto(harness);
  await openRun(page, 1, DESIGN);
  await addSignals(page, 'data_0');
  await sendSignals(page, [[1, 0, 1]]);
}

/** Client x of a time of the full range, which ends at 1000 ns. */
async function xOf(page: Page, time: number): Promise<number> {
  const { x, width } = (await pane(page).boundingBox())!;
  return x + (time / 1000) * width;
}

/** Clicks below the rows, where a cursor snaps to nothing. */
async function clickAt(page: Page, time: number, isOther = false): Promise<void> {
  const { y, height } = (await pane(page).boundingBox())!;
  if (isOther) {
    await page.keyboard.down('Shift');
  }
  await page.mouse.click(await xOf(page, time), y + height - 20);
  if (isOther) {
    await page.keyboard.up('Shift');
  }
}

async function placeBoth(page: Page, first: number, second: number): Promise<void> {
  await clickAt(page, first);
  await clickAt(page, second, true);
  await expect(cursorTime(page, 2)).toHaveText(/ns$/);
}

interface Marks {
  /** Left and right end of what shows, from the left end of the waves. */
  line: [number, number] | null;
  text: [number, number] | null;
  /** Of the numbers of both cursors. */
  badges: ([number, number] | null)[];
  arrows: string;
  width: number;
}

const marks = (page: Page): Promise<Marks> =>
  pane(page).evaluate(async (element) => {
    // The last input is on show after the next frame.
    await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    const { left, width } = element.getBoundingClientRect();
    const boxOf = (selector: string): [number, number] | null => {
      const box = element.querySelector(selector)!.getBoundingClientRect();
      // Without a height it does not show.
      return box.height === 0 ? null : [box.left - left, box.right - left];
    };
    const span = element.querySelector('.wave-span')!;
    const hasArrow = (side: string, pseudo: string): boolean =>
      span.hasAttribute(`data-${side}-arrow`) && getComputedStyle(span, pseudo).content !== 'none';
    return {
      line: boxOf('.wave-span'),
      text: boxOf('.wave-span-text'),
      badges: [1, 2].map((index) => boxOf(`.wave-cursor[data-cursor="${index}"] > span`)),
      arrows: `${hasArrow('left', '::before') ? '<' : ''}-${hasArrow('right', '::after') ? '>' : ''}`,
      width,
    };
  });

const center = ([left, right]: [number, number]): number => (left + right) / 2;

for (const [order, first, second] of [
  ['1 before 2', 200, 700],
  ['2 before 1', 700, 200],
] as const) {
  test(`shows the time in a line between the cursors: ${order}`, async ({ page }) => {
    await open(page);
    await clickAt(page, first);
    await expect(cursor(page, 1)).toBeVisible();
    await expect(line(page)).toBeHidden();
    await expect(text(page)).toBeHidden();
    await clickAt(page, second, true);
    await expect(text(page)).toHaveText(/^\d+ ns$/);
    const shown = await marks(page);
    const [left, right] = first < second ? shown.badges : [...shown.badges].reverse();
    // From the end of one number to the start of the other.
    expect(shown.line![0]).toBeCloseTo(left![1], 0);
    expect(shown.line![1]).toBeCloseTo(right![0], 0);
    expect(shown.arrows).toBe('<->');
    expect(Math.abs(center(shown.text!) - center(shown.line!))).toBeLessThanOrEqual(1);
    // At the height of the numbers.
    const badge = (await cursor(page, 1).locator('span').boundingBox())!;
    const { y } = (await line(page).boundingBox())!;
    expect(y).toBeGreaterThan(badge.y + 3);
    expect(y).toBeLessThan(badge.y + badge.height - 3);
    // The same time as below, without a sign.
    const time = await text(page).textContent();
    await expect(spanButton(page)).toHaveAccessibleName(
      new RegExp(`^Time between the cursors: ${time}, [\\d.]+ MHz$`)
    );
  });
}

test('puts the text beside the cursors when they are close together', async ({ page }) => {
  await open(page);
  await placeBoth(page, 400, 440);
  const near = await marks(page);
  expect(near.text![0]).toBeCloseTo(near.badges[1]![1], 0);

  // Without room at the right end.
  await page.keyboard.press('1');
  await clickAt(page, 950);
  await clickAt(page, 990, true);
  const last = await marks(page);
  expect(last.text![1]).toBeCloseTo(last.badges[0]![0], 0);
});

test('has the number at the left of a cursor without room at the right', async ({ page }) => {
  await open(page);
  await clickAt(page, 999);
  await expect(cursor(page, 1)).toBeVisible();
  const one = await marks(page);
  const x = async (index: 1 | 2): Promise<number> =>
    (await cursor(page, index).boundingBox())!.x - (await pane(page).boundingBox())!.x;
  expect(one.badges[0]![1]).toBeCloseTo((await x(1)) + 1, 0);
  expect(one.badges[0]![1]).toBeLessThanOrEqual(one.width);

  // The line ends at the number, wherever that is.
  await clickAt(page, 500, true);
  await expect(text(page)).toBeVisible();
  const far = await marks(page);
  expect(far.line![0]).toBeCloseTo(far.badges[1]![1], 0);
  expect(far.line![1]).toBeCloseTo(far.badges[0]![0], 0);

  // Two at the end: neither number covers the other, and the text is beside them.
  await clickAt(page, 970, true);
  await expect.poll(() => x(2)).toBeGreaterThan(0.96 * far.width);
  const near = await marks(page);
  expect(near.badges[1]![1]).toBeLessThanOrEqual(near.badges[0]![0]);
  expect(near.text![1]).toBeCloseTo(near.badges[1]![0], 0);
  expect(near.text![0]).toBeGreaterThan(0);

  // In the middle it is at the right.
  await clickAt(page, 500);
  await expect.poll(() => x(1)).toBeLessThan(0.6 * far.width);
  const back = await marks(page);
  expect(back.badges[0]![0]).toBeCloseTo(await x(1), 0);
});

test('places no cursor with Ctrl and a click on macOS, which opens the menu', async ({ page }) => {
  await page.addInitScript(() =>
    Object.defineProperty(navigator, 'platform', { get: () => 'MacIntel' })
  );
  await open(page);
  const { y, height } = (await pane(page).boundingBox())!;
  const at = [await xOf(page, 400), y + height - 20] as const;
  await page.keyboard.down('Control');
  await page.mouse.click(...at);
  // The browser there sends this for the same press.
  await pane(page).dispatchEvent('contextmenu', { clientX: at[0], clientY: at[1], ctrlKey: true });
  await page.keyboard.up('Control');
  await expect(page.getByRole('menu', { name: 'Actions for the waves' })).toBeVisible();
  await expect(cursor(page, 1)).toBeHidden();
  await page.keyboard.press('Escape');
  await page.mouse.click(...at);
  await expect(cursor(page, 1)).toBeVisible();
});

test('runs to the side on which a cursor is out of view', async ({ page }) => {
  await open(page);
  await placeBoth(page, 100, 900);
  const time = (await text(page).textContent())!;
  await page.keyboard.press('i');
  await expect(cursor(page, 2)).toBeHidden();
  const right = await marks(page);
  expect(right.line![0]).toBeCloseTo(right.badges[0]![1], 0);
  expect(right.line![1]).toBeCloseTo(right.width, 0);
  expect(right.arrows).toBe('<-');
  expect(Math.abs(center(right.text!) - center(right.line!))).toBeLessThanOrEqual(1);

  await page.keyboard.press('End');
  await expect(cursor(page, 2)).toBeVisible();
  await expect(cursor(page, 1)).toBeHidden();
  const left = await marks(page);
  expect(left.line![0]).toBeCloseTo(0, 0);
  expect(left.line![1]).toBeCloseTo(left.badges[1]![0], 0);
  expect(left.arrows).toBe('->');
  await expect(text(page)).toHaveText(time);

  // Between the cursors neither is in view.
  await page.keyboard.press('a');
  await page.keyboard.press('i');
  await page.keyboard.press('Home');
  await page.keyboard.press('i');
  for (let i = 0; i < 6; i++) {
    await page.keyboard.press('ArrowRight');
  }
  await expect(cursor(page, 1)).toBeHidden();
  await expect(cursor(page, 2)).toBeHidden();
  await expect(line(page)).toBeHidden();
  await expect(text(page)).toBeHidden();
});

test('has no line between cursors at the same time', async ({ page }) => {
  await open(page);
  await placeBoth(page, 300, 600);
  await expect(line(page)).toBeVisible();
  const time = await cursorTime(page, 1).textContent();
  await clickAt(page, 300, true);
  await expect(cursorTime(page, 2)).toHaveText(time!);
  await expect(line(page)).toBeHidden();
  await expect(text(page)).toBeHidden();
  await expect(spanButton(page)).toHaveCount(0);
});

test('follows a dragged cursor and the zoom in the same frame', async ({ page }) => {
  await open(page);
  await placeBoth(page, 400, 600);
  // After each frame, how far the line is from the numbers of its cursors.
  await page.evaluate(() => {
    const log: { gap: number; time: string }[] = [];
    Object.assign(window, { __log: log });
    const boxOf = (selector: string): DOMRect =>
      document.querySelector(selector)!.getBoundingClientRect();
    const read = (): void => {
      const span = boxOf('.wave-span');
      const gaps = [
        span.left - boxOf('.wave-cursor[data-cursor="1"] > span').right,
        span.right - boxOf('.wave-cursor[data-cursor="2"] > span').left,
      ];
      log.push({
        gap: Math.max(...gaps.map(Math.abs)),
        time: document.querySelector('.wave-span-text')!.textContent,
      });
    };
    new MutationObserver(read).observe(document.querySelector('.wave-pane')!, {
      ...{ subtree: true, attributes: true, attributeFilter: ['style'] },
    });
  });
  const { y, height } = (await pane(page).boundingBox())!;
  await page.keyboard.down('Shift');
  await page.mouse.move(await xOf(page, 600), y + height - 20);
  await page.mouse.down();
  await page.mouse.move(await xOf(page, 700), y + height - 20, { steps: 12 });
  await page.mouse.up();
  await page.keyboard.up('Shift');
  await expect(text(page)).toHaveText(/^(299|300|301) ns$/);
  // Around cursor 2, so that both stay in view.
  const width = async (): Promise<number> =>
    (await page.locator('.wave-span').boundingBox())!.width;
  const before = await width();
  await page.keyboard.press('i');
  await expect.poll(width).toBeGreaterThan(1.9 * before);
  await page.keyboard.press('o');
  await expect.poll(width).toBeCloseTo(before, 0);
  const log = await page.evaluate(
    () => (window as unknown as { __log: { gap: number; time: string }[] }).__log
  );
  expect(new Set(log.map(({ time }) => time)).size).toBeGreaterThan(5);
  expect(Math.max(...log.map(({ gap }) => gap))).toBeLessThanOrEqual(1);
});

test('lets a press through to the waves', async ({ page }) => {
  await open(page);
  await placeBoth(page, 200, 800);
  const { text: shown, width } = await marks(page);
  const box = (await text(page).boundingBox())!;
  await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
  const pressed = (center(shown!) / width) * 1000;
  await expect
    .poll(async () => {
      const time = parseInt((await cursorTime(page, 1).textContent())!, 10);
      return Math.abs(time - pressed);
    })
    .toBeLessThanOrEqual(2);
});

test('shows a cursor from the bottom line, and both', async ({ page }) => {
  await open(page);
  await expect(cursorButton(page, 1)).toHaveText('1click in the waves');
  await expect(cursorButton(page, 2)).toHaveText('2Shift+click in the waves');
  await expect(cursorButton(page, 1)).toHaveAttribute('aria-pressed', 'true');
  await placeBoth(page, 100, 700);
  for (let i = 0; i < 3; i++) {
    await page.keyboard.press('i');
  }
  await expect(cursor(page, 2)).toBeHidden();
  const thumb = page.locator('.wave-slider-thumb');
  const zoom = (await thumb.boundingBox())!.width;

  await expect(cursorButton(page, 2)).toHaveAttribute(
    'title',
    'Use cursor 2 and bring it into view'
  );
  await cursorButton(page, 2).click();
  await expect(cursor(page, 2)).toBeVisible();
  await expect(cursorButton(page, 2)).toHaveAttribute('aria-pressed', 'true');
  await expect(cursorButton(page, 1)).toHaveAttribute('aria-pressed', 'false');
  expect((await thumb.boundingBox())!.width).toBeCloseTo(zoom, 0);
  // The keys go on in the waves.
  await expect(waves(page)).toBeFocused();

  await expect(cursor(page, 1)).toBeHidden();
  await expect(spanButton(page)).toHaveAttribute('title', 'Show both cursors');
  await spanButton(page).click();
  await expect(cursor(page, 1)).toBeVisible();
  const { badges, width } = await marks(page);
  expect(badges[0]![0] / width).toBeCloseTo(0.1, 1);
  expect(badges[1]![0] / width).toBeCloseTo(0.9, 1);
  await expect(waves(page)).toBeFocused();
});

test('places a cursor from the bottom line like its key', async ({ page }) => {
  await open(page);
  await cursorButton(page, 2).click();
  await expect(cursorTime(page, 2)).toHaveText('500 ns');
  await expect(cursorButton(page, 2)).toHaveAttribute('aria-pressed', 'true');
  await expect(cursorButton(page, 1)).toHaveText('1Shift+click in the waves');
});

test('accepts a name that is being edited when a cursor is chosen', async ({ page }) => {
  await open(page);
  await page.keyboard.press('g');
  await page.keyboard.type('Mine');
  await cursorButton(page, 2).click();
  await expect(row(page, 'Mine')).toBeVisible();
  await expect(page.getByRole('textbox', { name: 'Name of the group' })).toHaveCount(0);
});

/** Left ends of the parts of the bottom line. */
const partsAt = (page: Page): Promise<number[]> =>
  readout(page)
    .locator('button, .wave-readout-span > span')
    .evaluateAll((parts) => parts.map((each) => each.getBoundingClientRect().left));

test('keeps the parts of the bottom line in place while a cursor moves', async ({ page }) => {
  await open(page);
  await placeBoth(page, 200, 500);
  const before = await partsAt(page);
  expect(before).toHaveLength(5);
  // Two digits, then three, and as many in the time between them.
  for (const time of [30, 950]) {
    await clickAt(page, time);
    await expect(cursorTime(page, 1)).toHaveText(new RegExp(`^${String(time).slice(0, -1)}`));
    expect(await partsAt(page)).toEqual(before);
  }
  const baselines = await readout(page)
    .locator('button > span:not(.wave-cursor-badge)')
    .evaluateAll((parts) =>
      parts.map((each) => {
        const range = document.createRange();
        range.selectNode(each.lastChild!);
        const { fontFamily, fontSize } = getComputedStyle(each);
        return [range.getBoundingClientRect().bottom, fontSize, fontFamily].join();
      })
    );
  expect(new Set(baselines).size).toBe(1);
});

test('leaves out the frequency in a narrow editor, then the time', async ({ page }) => {
  await open(page);
  await placeBoth(page, 200, 500);
  const frequency = spanButton(page).locator('.wave-muted');
  /** Whether an element is inside the bottom line. */
  const shows = (part: Locator): Promise<boolean> =>
    part.evaluate((element) => {
      const { top, height, right } = element.getBoundingClientRect();
      const footer = document.querySelector('.wave-readout')!.getBoundingClientRect();
      return top + height / 2 < footer.bottom && right <= footer.right + 0.5;
    });
  const states = new Set<string>();
  for (let width = 760; width >= 480; width -= 20) {
    await page.setViewportSize({ width, height: 500 });
    await page.waitForTimeout(30);
    const time = spanButton(page).locator('.wave-readout-time');
    const state = [await shows(cursorButton(page, 2)), await shows(time), await shows(frequency)];
    states.add(state.map(Number).join(''));
  }
  expect([...states]).toEqual(['111', '110', '100']);

  // With the keyboard the button comes into view, and gives its place back.
  await cursorButton(page, 2).focus();
  await page.keyboard.press('Tab');
  await expect(spanButton(page)).toBeFocused();
  expect(await shows(spanButton(page).locator('.wave-readout-time'))).toBe(true);
  const top = (await page.locator('.wave-readout').boundingBox())!.y;
  expect((await spanButton(page).boundingBox())!.y).toBeGreaterThanOrEqual(top);
  await waves(page).focus();
  expect((await cursorButton(page, 1).boundingBox())!.y).toBeGreaterThanOrEqual(top);
});

/** Contrast of the text in the ruler, which assistive technology and its checks do not see. */
const rulerContrast = (page: Page): Promise<number> =>
  text(page).evaluate((element) => {
    const { color, backgroundColor } = getComputedStyle(element);
    const context = document.createElement('canvas').getContext('2d')!;
    const luminance = (...colors: string[]): number => {
      colors.forEach((each) => {
        context.fillStyle = each;
        context.fillRect(0, 0, 1, 1);
      });
      const [r, g, b] = [...context.getImageData(0, 0, 1, 1).data].map((value) => {
        const part = value / 255;
        return part <= 0.03928 ? part / 12.92 : ((part + 0.055) / 1.055) ** 2.4;
      });
      return 0.2126 * r + 0.7152 * g + 0.0722 * b;
    };
    const [low, high] = [luminance(backgroundColor), luminance(backgroundColor, color)].sort(
      (a, b) => a - b
    );
    return (high + 0.05) / (low + 0.05);
  });

for (const [theme, colors] of Object.entries(WAVE_THEMES)) {
  test(`has no serious accessibility violations: ${theme}`, async ({ page }) => {
    await open(page);
    await setTheme(page, colors);
    await expect(cursorButton(page, 1)).toBeVisible();
    expect(await seriousViolations(page)).toEqual([]);
    await placeBoth(page, 200, 700);
    await expect(text(page)).toBeVisible();
    expect(await seriousViolations(page)).toEqual([]);
    expect(await rulerContrast(page)).toBeGreaterThanOrEqual(4.5);
  });
}
