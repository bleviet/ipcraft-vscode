import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';
import type { LayoutRow } from '../../shared/waveLayout';
import {
  addSignals,
  BYTE,
  cursorTime,
  design,
  harness,
  idOf,
  openRun,
  post,
  row,
  searchBox,
  sendBeat,
  sendFormat,
  sendSignals,
  sent,
  sentOf,
  shownRows,
  STREAM,
  value,
  waves,
} from './waveformPage';

const DUT = ['clk', 'state', 'data_0', 'data_1'];
const DESIGN = design(['u_a', STREAM], ['u_dut', DUT]);
const signal = (name: string, more = {}): LayoutRow => ({ signal: `tb.${name}`, ...more });

const LAYOUT: LayoutRow[] = [
  {
    group: 'Mine',
    rows: [
      signal('u_dut.state'),
      { divider: 'Data' },
      signal(`u_dut.data_1${BYTE}`, { radix: 'unsigned' }),
    ],
  },
  signal(`u_a.s_tdata${BYTE}`, { format: 'block', rows: [{ field: 'high' }] }),
  signal(`u_gone.data_9${BYTE}`),
];
const ROWS = [
  ...['1 Mine', '2 state', '2 Divider Data', `2 data_1${BYTE}`, `1 s_tdata${BYTE}`],
  `1 data_9${BYTE}`,
];

const saveButton = (page: Page) => page.getByRole('button', { name: 'Save the layout (Ctrl+S)' });
const loadButton = (page: Page) => page.getByRole('button', { name: 'Load a layout' });
const saved = (page: Page) => sentOf(page, 'saveLayout');

async function open(page: Page, more = {}): Promise<void> {
  await page.goto(harness);
  await expect.poll(() => sentOf(page, 'ready')).toHaveLength(1);
  await openRun(page, 1, DESIGN, more);
  await expect(page.getByRole('tree', { name: 'Signals' })).toBeVisible();
}

/** Places the cursor below the rows, where the signals of the tests have their second value. */
async function placeCursor(page: Page): Promise<void> {
  const pane = (await page.locator('.wave-pane').boundingBox())!;
  await page.mouse.click(pane.x + 0.6 * pane.width, pane.y + 400);
}

/** Listens as VS Code does, which saves the file of the editor for the keys that it hears. */
const listen = (page: Page): Promise<void> =>
  page.evaluate(() => {
    const heard: string[] = [];
    window.addEventListener('keydown', (event) => {
      if (event.ctrlKey && event.key.toLowerCase() === 's') {
        heard.push(event.key);
      }
    });
    Object.assign(window, { heard });
  });
const heard = (page: Page): Promise<string[]> =>
  page.evaluate(() => (window as unknown as { heard: string[] }).heard);

test('opens with the rows of the layout, without a frame that has none', async ({ page }) => {
  await page.addInitScript(() => {
    const seen: string[] = [];
    Object.assign(window, { seen });
    new MutationObserver(() => {
      if (document.querySelector('.wave-workbench')) {
        const rows = document.querySelectorAll('.wave-row').length;
        seen.push(`${rows} rows, ${document.querySelectorAll('.wave-hint').length} hints`);
      }
    }).observe(document, { childList: true, subtree: true });
  });
  await open(page, { layout: LAYOUT });
  expect(await shownRows(page)).toEqual(ROWS);
  const [first] = await page.evaluate(() => (window as unknown as { seen: string[] }).seen);
  expect(first).toBe(`${ROWS.length} rows, 0 hints`);

  await expect(value(page, 'data_9')).toHaveText('Not in this run');
  await expect(row(page, 'Mine')).toHaveAttribute('aria-selected', 'true');
  await expect(page.getByRole('button', { name: 'Undo (Ctrl+Z)' })).toBeDisabled();
  const signalIds = ['state', 'data_1', 's_tdata'].map((name) => idOf(DESIGN, name));
  expect(await sentOf(page, 'loadSignals')).toEqual([{ type: 'loadSignals', run: 1, signalIds }]);
  await sendSignals(page, [[idOf(DESIGN, 'data_1'), 200, 201]]);
  await placeCursor(page);
  await expect(value(page, 'data_1')).toHaveText('201');

  await sendFormat(page, 1);
  await expect.poll(() => shownRows(page)).toEqual([...ROWS.slice(0, 5), '2 high', ROWS[5]]);
  await expect(page.getByRole('button', { name: 'Undo (Ctrl+Z)' })).toBeDisabled();
  await saveButton(page).click();
  expect(await saved(page)).toEqual([
    { type: 'saveLayout', load: 0, rows: LAYOUT, asNewFile: false },
  ]);
});

test('saves with the keys in every focus, once while they are held', async ({ page }) => {
  await open(page);
  await listen(page);
  await page.keyboard.press('ControlOrMeta+s');
  expect(await saved(page)).toEqual([{ type: 'saveLayout', load: 0, rows: [], asNewFile: false }]);

  await addSignals(page, 'state');
  const rows = [signal('u_dut.state')];
  await page.keyboard.press('ControlOrMeta+Shift+S');
  expect(await saved(page)).toContainEqual({ type: 'saveLayout', load: 0, rows, asNewFile: true });

  await searchBox(page).fill('cl');
  await page.keyboard.press('ControlOrMeta+s');
  await expect(searchBox(page)).toBeFocused();
  await expect(searchBox(page)).toHaveValue('cl');
  await searchBox(page).fill('');
  await page.getByRole('treeitem', { name: 'u_dut' }).click();
  await page.keyboard.down('ControlOrMeta');
  await page.keyboard.down('s');
  await page.keyboard.down('s');
  await page.keyboard.up('s');
  await page.keyboard.up('ControlOrMeta');
  expect(await saved(page)).toHaveLength(4);

  // A menu stays open, and the letter alone still shows the labels of the rows.
  await row(page, 'state').click({ button: 'right' });
  await expect(page.getByRole('menu')).toBeVisible();
  await page.keyboard.press('ControlOrMeta+s');
  await expect(page.getByRole('menu')).toBeVisible();
  expect(await saved(page)).toHaveLength(5);
  expect(await heard(page)).toEqual([]);
});

test('saves a name that is being edited', async ({ page }) => {
  await open(page);
  await listen(page);
  await addSignals(page, 'state');
  await page.keyboard.press('g');
  await page.keyboard.type('First');
  await page.keyboard.press('ControlOrMeta+s');
  const group = (name: string) => [{ group: name, rows: [signal('u_dut.state')] }];
  expect(await saved(page)).toEqual([
    { type: 'saveLayout', load: 0, rows: group('First'), asNewFile: false },
  ]);
  await expect(page.getByRole('textbox')).toHaveCount(0);
  await expect(waves(page)).toBeFocused();

  await page.keyboard.press('F2');
  await page.keyboard.type('Second');
  await saveButton(page).click();
  expect((await saved(page))[1]).toMatchObject({ rows: group('Second') });
  expect(await heard(page)).toEqual([]);
});

test('loads a layout as one step', async ({ page }) => {
  await open(page);
  await addSignals(page, 'clk', 'data_0');
  await placeCursor(page);
  await page.keyboard.press('c');
  const before = await shownRows(page);
  await loadButton(page).click();
  expect(await sentOf(page, 'loadLayout')).toEqual([{ type: 'loadLayout' }]);
  expect(await shownRows(page)).toEqual(before);

  const time = await cursorTime(page, 1).textContent();
  const x = (await page.locator('.wave-cursor[data-cursor="1"]').boundingBox())!.x;
  await post(page, { type: 'layout', load: 1, rows: LAYOUT });
  await expect.poll(() => shownRows(page)).toEqual(ROWS);
  await expect(cursorTime(page, 1)).toHaveText(time!);
  expect((await page.locator('.wave-cursor[data-cursor="1"]').boundingBox())!.x).toBe(x);
  await expect(row(page, 'Mine')).toHaveAttribute('aria-selected', 'true');
  // The streams are sent once for each run: the host starts anew with them.
  expect(await sentOf(page, 'streams')).toHaveLength(1);

  await page.keyboard.press('ControlOrMeta+z');
  await expect.poll(() => shownRows(page)).toEqual(before);
  await page.keyboard.press('ControlOrMeta+y');
  await expect.poll(() => shownRows(page)).toEqual(ROWS);
});

test('says with the rows to save which load they are from', async ({ page }) => {
  await open(page, { layout: [signal('u_dut.clk')] });
  const last = async () => (await saved(page)).pop();
  await page.keyboard.press('ControlOrMeta+s');
  const before = [signal('u_dut.clk')];
  expect(await last()).toMatchObject({ load: 0, rows: before });
  await post(page, { type: 'layout', load: 1, rows: LAYOUT });
  await expect.poll(() => shownRows(page)).toEqual(ROWS);
  await page.keyboard.press('ControlOrMeta+s');
  expect(await last()).toMatchObject({ load: 1, rows: LAYOUT });
  await openRun(page, 2, DESIGN);
  await page.keyboard.press('ControlOrMeta+s');
  expect(await last()).toMatchObject({ load: 1, rows: LAYOUT });
  // The number goes with the rows: those from before the load do not belong into its file.
  await page.keyboard.press('ControlOrMeta+z');
  await page.keyboard.press('ControlOrMeta+s');
  expect(await last()).toMatchObject({ load: 0, rows: before });
  await page.keyboard.press('ControlOrMeta+y');
  await page.keyboard.press('ControlOrMeta+s');
  expect(await last()).toMatchObject({ load: 1, rows: LAYOUT });
  await page.keyboard.press('ControlOrMeta+z');

  // A key right after the message, in the same task, before the page can show the rows.
  await page.evaluate((rows) => {
    const data = { type: 'layout', load: 2, rows };
    window.dispatchEvent(new MessageEvent('message', { data }));
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 's', ctrlKey: true }));
  }, LAYOUT);
  expect(await last()).toMatchObject({ load: 0, rows: before });
  await expect.poll(() => shownRows(page)).toEqual(ROWS);
  await page.keyboard.press('ControlOrMeta+s');
  expect(await last()).toMatchObject({ load: 2, rows: LAYOUT });
});

test('goes back over a load with the formats of the layout before', async ({ page }) => {
  await open(page, { layout: LAYOUT });
  await sendFormat(page, 1);
  const before = [...ROWS.slice(0, 5), '2 high', ROWS[5]];
  await expect.poll(() => shownRows(page)).toEqual(before);
  const sentLoads = async () =>
    (await sent(page))
      .filter(({ type }) => type === 'showLayout' || type === 'saveLayout')
      .map((message) => `${message.type} ${(message as { load: number }).load}`);

  const other = [signal(`u_a.s_tdata${BYTE}`)];
  await post(page, { type: 'layout', load: 1, rows: other });
  await post(page, { type: 'packetFormats', formats: [{ stream: 0 }] });
  await expect.poll(() => shownRows(page)).toEqual([`1 s_tdata${BYTE}`]);
  expect(await sentLoads()).toEqual(['showLayout 1']);

  // Saving at once: the host must know first which layout it is.
  await page.evaluate(() => {
    for (const key of ['z', 's']) {
      window.dispatchEvent(
        new KeyboardEvent('keydown', { key, ctrlKey: true, bubbles: true, cancelable: true })
      );
    }
  });
  await expect.poll(sentLoads).toEqual(['showLayout 1', 'showLayout 0', 'saveLayout 0']);
  expect((await saved(page))[0]).toMatchObject({ rows: LAYOUT });
  await sendFormat(page, 1);
  await expect.poll(() => shownRows(page)).toEqual(before);
  await page.keyboard.press('ControlOrMeta+s');
  expect((await saved(page))[1]).toEqual({
    ...{ type: 'saveLayout', load: 0, rows: LAYOUT, asNewFile: false },
  });

  await page.keyboard.press('ControlOrMeta+y');
  await post(page, { type: 'packetFormats', formats: [{ stream: 0 }] });
  await expect.poll(() => shownRows(page)).toEqual([`1 s_tdata${BYTE}`]);
  await page.keyboard.press('ControlOrMeta+s');
  expect((await saved(page))[2]).toMatchObject({ load: 1, rows: other });
  expect((await sentLoads()).slice(4)).toEqual(['showLayout 1', 'saveLayout 1']);
});

test('gives up arranged rows when the user takes their format away', async ({ page }) => {
  await open(page, { layout: LAYOUT });
  await sendFormat(page, 1);
  await post(page, { type: 'layout', load: 1, rows: [] });
  await expect.poll(() => shownRows(page)).toEqual([]);
  await page.keyboard.press('ControlOrMeta+z');
  await expect(row(page, 'high')).toBeVisible();
  await row(page, 's_tdata').click();
  await page.keyboard.press('p');
  await expect.poll(() => sentOf(page, 'pickPacketFormat')).toHaveLength(1);
  await post(page, { type: 'packetFormats', formats: [{ stream: 0 }] });
  await expect(row(page, 'high')).toHaveCount(0);
  await page.keyboard.press('ControlOrMeta+s');
  const rows = [LAYOUT[0], signal(`u_a.s_tdata${BYTE}`), LAYOUT[2]];
  expect((await saved(page))[0]).toMatchObject({ rows });
});

test('tells the host which layout is on show when that changes', async ({ page }) => {
  await open(page);
  await addSignals(page, 'clk', 'state');
  for (const load of [1, 2]) {
    await post(page, { type: 'layout', load, rows: LAYOUT });
    await expect.poll(() => shownRows(page)).toEqual(ROWS);
  }
  await openRun(page, 2, DESIGN);
  const shown = async () =>
    (await sentOf(page, 'showLayout')).map((message) => (message as { load: number }).load);
  expect(await shown()).toEqual([1, 2]);

  for (const [key, loads] of [
    ['z', [1]],
    ['z', [1, 0]],
    ['z', [1, 0]],
    ['y', [1, 0]],
    ['y', [1, 0, 1]],
    ['y', [1, 0, 1, 2]],
  ] as const) {
    await page.keyboard.press(`ControlOrMeta+${key}`);
    expect((await shown()).slice(2)).toEqual(loads);
  }
  await page.keyboard.press('ControlOrMeta+z');
  // The host was at load 3 when it got the message about load 1, so it must hear of 3 again.
  await post(page, { type: 'layout', load: 3, rows: [] });
  await expect.poll(() => shownRows(page)).toEqual([]);
  await openRun(page, 3, DESIGN);
  expect((await shown()).slice(2)).toEqual([1, 0, 1, 2, 1, 3]);
});

test('asks for beats again after a clock is given up', async ({ page }) => {
  // The clock is not found by its name.
  const names = STREAM.map((name) => (name === 'aclk' ? 'tick' : name));
  const hierarchy = design(['u_a', names]);
  await page.goto(harness);
  await openRun(page, 1, hierarchy, { layout: [signal(`u_a.s_tdata${BYTE}`)] });
  await sendFormat(page, 1);
  const pick = (clock?: string) => post(page, { type: 'clockPicked', stream: 0, clock });
  const asked = () => sentOf(page, 'loadPackets');
  await expect(value(page, 'block')).toHaveText('No clock, press P to pick it');

  await pick('tb.u_a.tick');
  await expect.poll(asked).toHaveLength(1);
  await sendBeat(page, 1, 0x5a);
  await placeCursor(page);
  await expect(value(page, 'low')).toHaveText('10');
  await pick();
  await expect(value(page, 'block')).toHaveText('No clock, press P to pick it');
  // An answer that is late.
  await sendBeat(page, 1, 0x5a);
  await page.waitForTimeout(50);
  await expect(value(page, 'block')).toHaveText('No clock, press P to pick it');

  // The same clock again, without a frame in between.
  await pick('tb.u_a.tick');
  await expect.poll(asked).toHaveLength(2);
  await page.evaluate(() => {
    for (const clock of [undefined, 'tb.u_a.tick']) {
      window.dispatchEvent(
        new MessageEvent('message', { data: { type: 'clockPicked', stream: 0, clock } })
      );
    }
  });
  await expect(value(page, 'block')).toHaveText('Loading…');
  await expect.poll(asked).toHaveLength(3);
});

test('asks for beats with the clock found by name when the picked one is given up', async ({
  page,
}) => {
  await open(page, { layout: [signal(`u_a.s_tdata${BYTE}`)] });
  await sendFormat(page, 1);
  const asked = () => sentOf(page, 'loadPackets');
  await expect.poll(asked).toHaveLength(1);
  await post(page, { type: 'clockPicked', stream: 0, clock: 'tb.u_dut.clk' });
  await sendBeat(page, 1, 0x5a);
  await placeCursor(page);
  await expect(value(page, 'low')).toHaveText('10');
  await post(page, { type: 'clockPicked', stream: 0 });
  await expect.poll(asked).toHaveLength(2);
  const [first, second] = await asked();
  expect(second).toEqual(first);
  await sendBeat(page, 1, 0x5b);
  await expect(value(page, 'low')).toHaveText('11');
});

test('shows a layout also when a new run follows at once', async ({ page }) => {
  await open(page);
  await page.evaluate(
    ([rows, hierarchy]) => {
      const timescale = { factor: 1, exponent: -9 };
      const run = { run: 2, fileName: 'tb.vcd', timescale, endTime: 1000, hierarchy };
      // In one task, so that the page cannot render in between.
      for (const data of [
        { type: 'layout', load: 1, rows },
        { type: 'opened', ...run },
      ]) {
        window.dispatchEvent(new MessageEvent('message', { data }));
      }
    },
    [LAYOUT, DESIGN] as const
  );
  await expect.poll(() => shownRows(page)).toEqual(ROWS);
});

test('shows a signal of the layout as soon as a run has it', async ({ page }) => {
  await open(page, { layout: LAYOUT });
  await searchBox(page).fill('data_9');
  await expect(page.getByRole('treeitem')).toHaveCount(0);
  await searchBox(page).fill('');
  const next = design(['u_gone', ['data_9']], ['u_dut', DUT]);
  await openRun(page, 2, next);
  await expect(value(page, 'data_9')).not.toHaveText('Not in this run');
  await sendSignals(page, [[idOf(next, 'data_9'), 0x5a, 0x5b]]);
  await placeCursor(page);
  await expect(value(page, 'data_9')).toHaveText('5b');
  expect(await shownRows(page)).toEqual(ROWS);
  await page.keyboard.press('ControlOrMeta+s');
  expect((await saved(page))[0]).toMatchObject({ rows: LAYOUT });
});

test('saves and asks for a layout after the run has ended', async ({ page }) => {
  await open(page, { layout: [signal('u_dut.clk')] });
  await post(page, { type: 'error', message: 'stopped' });
  await expect(page.getByText('stopped')).toBeVisible();
  await page.keyboard.press('ControlOrMeta+s');
  await loadButton(page).click();
  expect(await saved(page)).toHaveLength(1);
  expect(await sentOf(page, 'loadLayout')).toHaveLength(1);
});

test('scrolls to the top of a long layout', async ({ page }) => {
  const names = Array.from({ length: 200 }, (_, i) => `s_${i}`);
  await page.goto(harness);
  await openRun(page, 1, design(['u', names]));
  await page.getByRole('button', { name: 'Add all signals' }).click();
  await waves(page).focus();
  await row(page, 's_2').click();
  await page.mouse.wheel(0, 3000);
  await expect(row(page, 's_120')).toBeVisible();
  const rows = names.map((name) => signal(`u.${name}`)).reverse();
  await post(page, { type: 'layout', load: 1, rows });
  await expect(row(page, 's_199')).toBeInViewport({ ratio: 1 });
});

const ASSUMED = { timescale: { factor: 1, exponent: -15 }, isTimescaleAssumed: true };
const timeStep = (page: Page) => page.getByRole('combobox', { name: /time step$/i });

test('lets the user say how long a time step is, and keeps the view', async ({ page }) => {
  await page.addInitScript(() => {
    const painted: string[] = [];
    Object.assign(window, { painted });
    const { fillText } = CanvasRenderingContext2D.prototype;
    CanvasRenderingContext2D.prototype.fillText = function (text, ...place) {
      painted.push(text);
      fillText.call(this, text, ...place);
    };
  });
  /** The units of the times painted since the last call. */
  const paintedUnits = () =>
    page.evaluate(() => {
      const { painted } = window as unknown as { painted: string[] };
      const units = painted.splice(0).map((text) => /^\d.* ([mµnpf]?s)$/.exec(text)?.[1]);
      return [...new Set(units.filter((unit) => unit))];
    });
  await open(page, { ...ASSUMED, layout: LAYOUT });
  await expect(timeStep(page)).toHaveAccessibleName('Assumed time step');
  await expect(timeStep(page)).toHaveValue('fs');
  expect(await timeStep(page).locator('option').allTextContents()).toEqual([
    '1 fs',
    '1 ps',
    '1 ns',
    '1 µs',
    '1 ms',
  ]);
  await row(page, 'state').click();
  for (const key of ['1', 'i', 'ArrowRight']) {
    await page.keyboard.press(key);
  }
  const cursor = page.locator('.wave-cursor[data-cursor="1"]');
  const slider = page.getByRole('scrollbar', { name: 'Visible time range' });
  const place = async () => ({
    x: (await cursor.boundingBox())!.x,
    now: await slider.getAttribute('aria-valuenow'),
  });
  await expect(slider).toHaveAttribute('aria-valuenow', '60');
  const before = await place();
  await expect(cursorTime(page, 1)).toHaveText('500 fs');
  expect(await paintedUnits()).toContain('fs');

  await timeStep(page).selectOption('ps');
  expect(await sentOf(page, 'chooseTimeUnit')).toEqual([{ type: 'chooseTimeUnit', unit: 'ps' }]);
  // The host decides.
  await expect(cursorTime(page, 1)).toHaveText('500 fs');
  await post(page, { type: 'timeUnit', unit: 'ps' });
  await expect(cursorTime(page, 1)).toHaveText('500 ps');
  await expect.poll(paintedUnits).toEqual(['ps']);
  await expect(timeStep(page)).toHaveAccessibleName('Time step');
  await expect(timeStep(page)).toHaveValue('ps');
  expect(await place()).toEqual(before);
  expect(await shownRows(page)).toEqual(ROWS);

  // Another choice and a new run, without a frame in between: the place counts, not the time.
  await page.evaluate(
    ([hierarchy, assumed]) => {
      const run = { run: 2, fileName: 'tb.ghw', endTime: 1000, hierarchy };
      for (const data of [
        { type: 'timeUnit', unit: 'ns' },
        { type: 'opened', ...run, ...assumed, timeUnit: 'ns' },
      ]) {
        window.dispatchEvent(new MessageEvent('message', { data }));
      }
    },
    [DESIGN, ASSUMED] as const
  );
  await expect(cursorTime(page, 1)).toHaveText('500 ns');
  expect(await place()).toEqual(before);

  // This one names its unit, so that the choice does not count: 500 ns stay 500 ns.
  await timeStep(page).focus();
  const { timescale } = ASSUMED;
  await openRun(page, 3, DESIGN, { timescale, endTime: 1e9, timeUnit: 'ns' });
  await expect(timeStep(page)).toHaveCount(0);
  await expect(waves(page)).toBeFocused();
  await expect(cursorTime(page, 1)).toHaveText('500 ns');
  expect(await place()).toEqual(before);
});

test('has room for the time step below narrow waves', async ({ page }) => {
  await page.setViewportSize({ width: 720, height: 600 });
  await open(page, { ...ASSUMED, endTime: 1e6, layout: LAYOUT });
  await expect(timeStep(page)).toBeVisible();
  // Both cursors with long times: the name of the list gives way.
  const waveform = (await page.locator('.wave-pane').boundingBox())!;
  await page.mouse.click(waveform.x + 0.21 * waveform.width, waveform.y + 400);
  await page.keyboard.press('2');
  await page.mouse.click(waveform.x + 0.73 * waveform.width, waveform.y + 400);
  const readout = page.getByRole('group', { name: 'Cursors' });
  await expect(readout).toContainText('Hz');
  expect(await readout.evaluate((each) => each.scrollWidth - each.clientWidth)).toBe(0);
  const box = (await timeStep(page).boundingBox())!;
  const pane = (await page.locator('.wave-footer').boundingBox())!;
  expect(box.x).toBeGreaterThanOrEqual(pane.x);
  expect(box.x + box.width).toBeLessThanOrEqual(720);
  expect(box.y).toBeGreaterThanOrEqual(pane.y);
  expect(box.y + box.height).toBeLessThanOrEqual(pane.y + pane.height);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(720);
  const { violations } = await new AxeBuilder({ page }).analyze();
  const serious = violations.filter(({ impact }) => impact === 'serious' || impact === 'critical');
  expect(serious).toEqual([]);
});

test('has no serious accessibility violations', async ({ page }) => {
  await open(page, { layout: LAYOUT });
  await sendFormat(page, 1);
  await expect(row(page, 'high')).toBeVisible();
  const { violations } = await new AxeBuilder({ page }).analyze();
  const serious = violations.filter(({ impact }) => impact === 'serious' || impact === 'critical');
  expect(serious).toEqual([]);
});
