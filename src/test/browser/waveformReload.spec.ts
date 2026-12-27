import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Locator, type Page } from '@playwright/test';
import path from 'path';
import type { WaveformToExtensionMessage, WaveHierarchy } from '../../shared/messages/waveform';

const harness = `file://${path.resolve(__dirname, 'waveform.html')}`;

const NS = { factor: 1, exponent: -9 };
const BYTE = '[7:0]';

/** Modules below `tb` with their variables, which have the signal ids of their places. */
function design(...modules: [name: string, vars: string[]][]): WaveHierarchy {
  const vars = modules.flatMap(([, names], module) => names.map((name) => ({ name, module })));
  return {
    scopes: [{ name: 'tb', parent: -1 }, ...modules.map(([name]) => ({ name, parent: 0 }))],
    vars: vars.map(({ name, module }, signalId) => {
      const isByte = /data/.test(name);
      const range = isByte ? { width: 8, range: BYTE } : { width: 1 };
      return { name, scope: module + 1, signalId, ...range };
    }),
    enums: [],
  };
}

const STREAM = ['aclk', 's_tdata', 's_tvalid', 's_tready', 's_tlast'];
const FILLERS = Array.from({ length: 40 }, (_, i) => `data_${i}`);
const FIRST = design(['u_a', STREAM], ['u_dut', ['clk', 'state', 'old', ...FILLERS]]);
/** Everything in another order; `old` is gone, `fresh` and u_new are new. */
const SECOND = design(
  ['u_new', ['x']],
  ['u_dut', ['fresh', ...[...FILLERS].reverse(), 'state', 'clk']],
  ['u_a', [...STREAM].reverse()]
);

const post = (page: Page, message: unknown): Promise<void> =>
  page.evaluate((value) => window.postMessage(value, '*'), message);

const sent = (page: Page): Promise<WaveformToExtensionMessage[]> =>
  page.evaluate(
    () => (window as unknown as { __vscodeMessages: WaveformToExtensionMessage[] }).__vscodeMessages
  );
const sentOf = async (page: Page, type: string): Promise<WaveformToExtensionMessage[]> =>
  (await sent(page)).filter((message) => message.type === type);

const openRun = (page: Page, run: number, hierarchy: WaveHierarchy, more = {}): Promise<void> =>
  post(page, {
    type: 'opened',
    run,
    fileName: 'tb.vcd',
    timescale: NS,
    endTime: 1000,
    hierarchy,
    ...more,
  });

const idOf = ({ vars }: WaveHierarchy, name: string): number =>
  vars.find((variable) => variable.name === name)!.signalId;

/** Sends signals of 8 bits with one value from 0 on and another from 500 on. */
const sendSignals = (page: Page, signals: [id: number, before: number, after: number][]) =>
  page.evaluate((values) => {
    const data = values.map(([signalId, before, after]) => ({
      signalId,
      kind: 'binary',
      width: 8,
      times: Float64Array.from([0, 500]),
      values: Uint8Array.from([before, after]),
    }));
    window.postMessage({ type: 'signals', signals: data }, '*');
  }, signals);

const field = (name: string, lsb: number): object => ({
  ...{ name, path: name, lsb, width: 4, type: 'uint', description: '' },
});
const sendFormat = (page: Page, id: number): Promise<void> =>
  post(page, {
    type: 'packetFormats',
    formats: [
      {
        stream: 0,
        format: {
          id,
          file: 'a.pkt.yml',
          reason: 'chosen',
          resolved: {
            ...{ name: 'block', description: '', dataWidth: 8, busTypes: [], extends: [] },
            beats: [
              {
                ...{ name: 'all', description: '', count: 1 },
                signals: { data: [field('low', 0), field('high', 4)] },
              },
            ],
          },
        },
      },
    ],
  });
const sendBeat = (page: Page, formatId: number, word: number): Promise<void> =>
  page.evaluate(
    ([id, value]) =>
      window.postMessage(
        {
          type: 'packets',
          stream: 0,
          formatId: id,
          beats: {
            starts: Float64Array.from([100]),
            ends: Float64Array.from([900]),
            sections: Int16Array.from([0]),
            positions: Uint32Array.from([0]),
            flags: Uint8Array.from([1]),
            ports: { tdata: { kind: 'binary', width: 8, values: Uint8Array.from([value]) } },
          },
        },
        '*'
      ),
    [formatId, word]
  );

const searchBox = (page: Page): Locator => page.getByRole('combobox', { name: 'Search signals' });
const waves = (page: Page): Locator => page.getByRole('treegrid', { name: 'Waves' });
const row = (page: Page, name: string): Locator => page.getByRole('row', { name }).first();
const value = (page: Page, name: string): Locator => row(page, name).getByRole('gridcell').nth(1);
const bar = (page: Page): Locator => page.locator('.wave-file-bar');
const reloadButton = (page: Page): Locator =>
  bar(page).getByRole('button', { name: 'Reload', exact: true });
const cursorTime = (page: Page, cursor: 1 | 2): Locator =>
  page.locator(`.wave-readout [data-cursor="${cursor}"] > span`).nth(1);
/** The rows as "level name", without the path of a signal. */
const shownRows = (page: Page): Promise<string[]> =>
  page.locator('.wave-row').evaluateAll((rows) =>
    rows
      .map((each) => ({ each, index: Number(each.getAttribute('aria-rowindex')) }))
      .sort((a, b) => a.index - b.index)
      .map(({ each }) => {
        const name = each.querySelector('.wave-signal-name, .wave-group-name')!.textContent;
        return `${each.getAttribute('aria-level')} ${name}`;
      })
  );
const treeRows = (page: Page): Promise<string[]> =>
  page.locator('.wave-tree-name').evaluateAll((rows) => rows.map((each) => each.textContent));

async function openFirst(page: Page): Promise<void> {
  await page.goto(harness);
  await expect.poll(() => sent(page)).toEqual([{ type: 'ready' }]);
  await openRun(page, 1, FIRST);
  await expect(page.getByRole('tree', { name: 'Signals' })).toBeVisible();
}

async function addSignals(page: Page, ...queries: string[]): Promise<void> {
  for (const query of queries) {
    await searchBox(page).fill(query);
    await searchBox(page).press('Enter');
  }
  await searchBox(page).fill('');
  await waves(page).focus();
}

test('keeps all that is set up when the file is read again', async ({ page }) => {
  await openFirst(page);
  await sendFormat(page, 1);
  await addSignals(page, 'u_a s_tdata', 'data_7', 'state', 'old', 'data_9');
  await sendBeat(page, 1, 0x21);
  await sendSignals(page, [
    [idOf(FIRST, 'data_7'), 10, 11],
    [idOf(FIRST, 'data_9'), 12, 13],
    [idOf(FIRST, 'old'), 1, 0],
  ]);

  // The packet row goes, two signals become a group, and one gets another radix.
  await row(page, 'block').click();
  await page.keyboard.press('Delete');
  await row(page, 'data_7').click();
  await page.getByLabel('Radix of the selected signals').selectOption('unsigned');
  await row(page, 'state').click({ modifiers: ['Control'] });
  await waves(page).focus();
  await page.keyboard.press('g');
  await page.keyboard.type('Mine');
  await page.keyboard.press('Enter');
  const rows = [
    ...[`1 s_tdata${BYTE}`, '2 low', '2 high', '1 Mine', `2 data_7${BYTE}`, '2 state', '1 old'],
    `1 data_9${BYTE}`,
  ];
  expect(await shownRows(page)).toEqual(rows);

  // The tree has u_dut open, and the range is zoomed around a cursor at 600 ns.
  await page.getByRole('treeitem', { name: 'u_dut' }).locator('.wave-tree-twistie').click();
  const pane = (await page.locator('.wave-pane').boundingBox())!;
  await page.mouse.click(pane.x + 0.6 * pane.width, pane.y + 400);
  await expect(cursorTime(page, 1)).toHaveText('600 ns');
  await page.keyboard.press('c');
  await page.keyboard.press('c');
  const line = page.locator('.wave-cursor[data-cursor="1"]');
  await expect(line).toBeVisible();
  const lineX = (await line.boundingBox())!.x;
  await expect(value(page, 'data_7')).toHaveText('11');
  await expect(value(page, 'low')).toHaveText('1');

  await post(page, { type: 'fileChanged', canLoad: true });
  await expect(bar(page).getByRole('status')).toHaveText('The file has changed.');
  await expect(waves(page)).toBeFocused();
  await page.keyboard.press('Control+Shift+R');
  await page.keyboard.press('Control+Shift+R');
  await expect(bar(page).getByRole('status')).toHaveText('Reading the file again');
  await expect(reloadButton(page)).toHaveCount(0);
  await post(page, { type: 'progress', fileName: 'tb.vcd', bytesRead: 5e6, totalBytes: 1e7 });
  await expect(bar(page).getByRole('progressbar')).toHaveAttribute('aria-valuenow', '50');
  expect(await sentOf(page, 'reload')).toEqual([{ type: 'reload' }]);
  await expect(value(page, 'data_7')).toHaveText('11');

  await openRun(page, 2, SECOND);
  await expect(bar(page)).toHaveText('');
  expect(await shownRows(page)).toEqual(rows);
  await expect(value(page, 'data_7')).toHaveText('Loading…');
  await expect(value(page, 'old')).toHaveText('Not in this run');
  await expect(value(page, 'low')).toHaveText('Loading…');
  const wanted = ['s_tdata', 'data_7', 'state', 'data_9'].map((name) => idOf(SECOND, name));
  await expect
    .poll(async () => (await sentOf(page, 'loadSignals')).at(-1))
    .toEqual({ type: 'loadSignals', run: 2, signalIds: wanted });
  // The streams first: what comes after them names one of them.
  const later = (await sent(page)).filter((message) => 'run' in message && message.run === 2);
  expect(later.map(({ type }) => type)).toEqual(['streams', 'loadSignals', 'loadPackets']);
  expect(later[2]).toMatchObject({
    stream: 0,
    signals: { clock: idOf(SECOND, 'aclk'), valid: idOf(SECOND, 's_tvalid') },
  });

  await sendFormat(page, 1);
  await sendBeat(page, 1, 0x43);
  await sendSignals(page, [
    [idOf(SECOND, 'data_7'), 20, 21],
    [idOf(SECOND, 'data_9'), 22, 23],
  ]);
  await expect(value(page, 'data_7')).toHaveText('21');
  await expect(value(page, 'data_9')).toHaveText('17');
  await expect(value(page, 'low')).toHaveText('3');
  await expect(value(page, 'high')).toHaveText('4');
  expect(await shownRows(page)).toEqual(rows);
  await expect(cursorTime(page, 1)).toHaveText('600 ns');
  expect((await line.boundingBox())!.x).toBe(lineX);
  await expect(waves(page)).toBeFocused();

  // The tree has the order of the file, u_dut still open.
  const inTree = await treeRows(page);
  expect(inTree.slice(0, 5)).toEqual(['tb', 'u_new', 'u_dut', 'fresh', `data_39${BYTE}`]);
  expect(inTree).not.toContain('old');

  // Undo goes back through the steps of both runs.
  await addSignals(page, 'fresh');
  expect(await shownRows(page)).toEqual([...rows, '1 fresh']);
  await page.keyboard.press('Control+z');
  await page.keyboard.press('Control+z');
  await page.keyboard.press('Control+z');
  await page.keyboard.press('Control+z');
  expect(await shownRows(page)).toEqual([
    ...[`1 s_tdata${BYTE}`, '2 block', '2 low', '2 high', `1 data_7${BYTE}`, '1 state', '1 old'],
    `1 data_9${BYTE}`,
  ]);
  await expect(value(page, 'data_7')).toHaveText('15');

  // A run that has the signal again shows it in its row.
  await openRun(page, 3, FIRST);
  await sendSignals(page, [[idOf(FIRST, 'old'), 1, 0]]);
  await expect(value(page, 'old')).toHaveText('00');
});

test('keeps the rows in view and the times in another timescale', async ({ page }) => {
  await page.setViewportSize({ width: 1100, height: 400 });
  await openFirst(page);
  await page.getByRole('button', { name: 'Add all signals' }).click();
  const scroller = page.locator('.wave-scroller');
  await scroller.evaluate((element) => element.scrollTo(0, 500));
  const tree = page.getByRole('tree', { name: 'Signals' });
  await page.getByRole('treeitem', { name: 'u_dut' }).locator('.wave-tree-twistie').click();
  await tree.evaluate((element) => element.scrollTo(0, 300));
  await waves(page).focus();
  await page.keyboard.press('1');
  await page.keyboard.press('i');
  await expect(cursorTime(page, 1)).toHaveText('500 ns');
  const slider = page.getByRole('scrollbar', { name: 'Visible time range' });
  await page.keyboard.press('ArrowRight');
  await expect(slider).toHaveAttribute('aria-valuenow', '60');

  await openRun(page, 2, SECOND, { timescale: { factor: 1, exponent: -12 }, endTime: 1e6 });
  await expect(value(page, 'data_20')).toHaveText('Loading…');
  await expect
    .poll(async () => (await sentOf(page, 'loadSignals')).at(-1))
    .toMatchObject({ run: 2 });
  await expect(cursorTime(page, 1)).toHaveText('500 ns');
  await expect(slider).toHaveAttribute('aria-valuenow', '60');
  expect(await scroller.evaluate((element) => element.scrollTop)).toBe(500);
  expect(await tree.evaluate((element) => element.scrollTop)).toBe(300);

  // Behind the end of a shorter run the cursor stays, and comes back with a longer one.
  await openRun(page, 3, SECOND, { endTime: 300 });
  await expect(page.locator('.wave-cursor[data-cursor="1"]')).toBeHidden();
  await expect(cursorTime(page, 1)).toHaveText('500 ns');
  await openRun(page, 4, SECOND);
  await page.keyboard.press('a');
  await expect(page.locator('.wave-cursor[data-cursor="1"]')).toBeVisible();
});

test('keeps the search and the selection of the signals that are left', async ({ page }) => {
  await openFirst(page);
  await searchBox(page).fill('u_dut');
  const result = (name: string): Locator => page.getByRole('treeitem', { name }).first();
  await result('old').click();
  await result('state').click({ modifiers: ['Control'] });
  await openRun(page, 2, SECOND);
  await expect(result('fresh')).toBeVisible();
  await expect(searchBox(page)).toHaveValue('u_dut');
  // Now at the end of the list, which does not scroll there.
  const tree = page.getByRole('tree', { name: 'Signals' });
  expect(await tree.evaluate((element) => element.scrollTop)).toBe(0);
  await tree.evaluate((element) => element.scrollTo(0, 5000));
  await expect(result('state')).toHaveAttribute('aria-selected', 'true');
  await expect(page.getByRole('treeitem', { name: 'old' })).toHaveCount(0);
  await page.getByRole('button', { name: 'Add selected' }).click();
  expect(await shownRows(page)).toEqual(['1 state']);

  // Nothing is selected when the only selected signal is gone.
  await searchBox(page).fill('');
  await page.getByRole('treeitem', { name: 'u_new' }).click();
  await expect(page.getByRole('button', { name: 'Add selected' })).toBeEnabled();
  await openRun(page, 3, FIRST);
  await expect(page.getByRole('treeitem', { name: 'u_new' })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Add selected' })).toBeDisabled();
});

test('keeps a run that goes on when the new one cannot be read', async ({ page }) => {
  await openFirst(page);
  await addSignals(page, 'data_7');
  await sendSignals(page, [[idOf(FIRST, 'data_7'), 10, 11]]);
  await post(page, { type: 'fileChanged', canLoad: true });

  // By keyboard: the focus goes to the waves when the button goes away.
  await reloadButton(page).focus();
  await page.keyboard.press('Enter');
  await expect(waves(page)).toBeFocused();
  expect(await sentOf(page, 'reload')).toHaveLength(1);
  await post(page, { type: 'reloadFailed', message: 'The file is empty.' });
  await expect(bar(page).getByRole('status')).toHaveText(
    'The file could not be read again. The file is empty.'
  );
  await page.keyboard.press('Tab');
  await expect(value(page, 'data_7')).toHaveText('0a');
  await addSignals(page, 'data_8');
  await expect(value(page, 'data_8')).toHaveText('Loading…');
  expect((await sentOf(page, 'loadSignals')).at(-1)).toMatchObject({ run: 1 });

  // With the mouse the focus stays where it is.
  await searchBox(page).focus();
  await reloadButton(page).click();
  await expect(searchBox(page)).toBeFocused();
  expect(await sentOf(page, 'reload')).toHaveLength(2);
  await openRun(page, 2, SECOND);
  await expect(bar(page)).toHaveText('');
  await expect(searchBox(page)).toBeFocused();
});

test('says which rows need the new run when the old one can load no more', async ({ page }) => {
  await openFirst(page);
  await sendFormat(page, 1);
  await addSignals(page, 'data_7', 'state');
  await sendSignals(page, [[idOf(FIRST, 'data_7'), 10, 11]]);
  await post(page, { type: 'fileChanged', canLoad: false });
  await expect(value(page, 'state')).toHaveText('Reload to show');
  await addSignals(page, 'data_8', 'u_a s_tdata');
  await expect(value(page, 'data_8')).toHaveText('Reload to show');
  await expect(value(page, 'low')).toHaveText('Reload to show');
  await row(page, 'data_7').click();
  await page.keyboard.press('Tab');
  await expect(value(page, 'data_7')).toHaveText('0a');
  await expect(page.getByRole('alert')).toHaveCount(0);
  expect(await sentOf(page, 'loadPackets')).toEqual([]);
  expect(await sentOf(page, 'loadSignals')).toHaveLength(2);

  await page.getByRole('button', { name: 'Reload (Ctrl+Shift+R)' }).click();
  await openRun(page, 2, SECOND);
  await expect(value(page, 'data_8')).toHaveText('Loading…');
  await expect.poll(() => sentOf(page, 'loadPackets')).toHaveLength(1);
});

test('still asks for formats and clocks when the run can load no more', async ({ page }) => {
  await openFirst(page);
  // Without a clock that is found by its name.
  const vars = FIRST.vars.map((each) => (each.name === 'aclk' ? { ...each, name: 'tick' } : each));
  await openRun(page, 2, { ...FIRST, vars });
  await addSignals(page, 'u_a s_tdata');
  await post(page, { type: 'fileChanged', canLoad: false });
  await expect(value(page, 's_tdata')).toHaveText('Reload to show');
  await page.keyboard.press('p');
  await expect.poll(() => sentOf(page, 'pickPacketFormat')).toMatchObject([{ run: 2, stream: 0 }]);
  await sendFormat(page, 1);
  await expect(value(page, 'block')).toHaveText('No clock, press P to pick it');
  await page.keyboard.press('p');
  await expect.poll(() => sentOf(page, 'pickClock')).toMatchObject([{ run: 2, stream: 0 }]);
  await post(page, { type: 'clockPicked', stream: 0, clock: 'tb.u_a.tick' });
  await expect(value(page, 'block')).toHaveText('Reload to show');
  await expect(value(page, 'low')).toHaveText('Reload to show');
  await page.waitForTimeout(50);
  expect(await sentOf(page, 'loadPackets')).toEqual([]);
  // The host makes its streams anew for each of these.
  expect(await sentOf(page, 'streams')).toHaveLength(2);
});

test('keeps the focus on the button of the error page', async ({ page }) => {
  await page.goto(harness);
  await post(page, { type: 'error', message: 'Empty' });
  const button = page.getByRole('button', { name: 'Reload' });
  await expect(button).not.toBeFocused();
  for (const message of ['Still empty', 'Empty again']) {
    await button.focus();
    await page.keyboard.press('Enter');
    await expect(page.getByRole('progressbar')).toBeVisible();
    await post(page, { type: 'error', message });
    await expect(page.getByRole('alert')).toContainText(message);
    await expect(button).toBeFocused();
  }
  // Not when the focus was elsewhere.
  await button.blur();
  await page.keyboard.press('Control+Shift+R');
  await expect(page.getByRole('progressbar')).toBeVisible();
  await post(page, { type: 'error', message: 'And again' });
  await expect(button).toBeVisible();
  await expect(button).not.toBeFocused();
});

test('reads the file again after a failed first opening', async ({ page }) => {
  await page.goto(harness);
  await post(page, { type: 'error', message: 'Unexpected end of file' });
  await expect(page.getByRole('alert')).toContainText('Unexpected end of file');
  await expect(page.getByRole('status')).toHaveText('');
  await post(page, { type: 'fileChanged', canLoad: false });
  await expect(page.getByRole('status')).toHaveText('The file has changed.');
  await page.getByRole('button', { name: 'Reload' }).click();
  await expect(page.getByRole('progressbar')).toBeVisible();
  await page.keyboard.press('Control+Shift+R');
  expect(await sentOf(page, 'reload')).toHaveLength(1);
  await post(page, { type: 'error', message: 'Still empty' });
  await expect(page.getByRole('status')).toHaveText('');
  await page.keyboard.press('Control+Shift+R');
  expect(await sentOf(page, 'reload')).toHaveLength(2);
  await openRun(page, 1, FIRST);
  await expect(page.getByRole('tree', { name: 'Signals' })).toBeVisible();
});

test('reads again from a text input, once while the keys are held', async ({ page }) => {
  await openFirst(page);
  await addSignals(page, 'data_7');
  await page.keyboard.press('d');
  await page.keyboard.type('Half a');
  const input = page.getByRole('textbox', { name: 'Name of the divider' });
  await page.keyboard.down('Control');
  await page.keyboard.down('Shift');
  for (let i = 0; i < 3; i++) {
    await page.keyboard.down('R');
  }
  await page.keyboard.up('R');
  await page.keyboard.up('Shift');
  await page.keyboard.up('Control');
  expect(await sentOf(page, 'reload')).toHaveLength(1);
  await post(page, { type: 'reloadFailed', message: 'Gone.' });
  await expect(reloadButton(page)).toBeVisible();
  await page.keyboard.press('Control+Shift+R');
  await openRun(page, 2, SECOND);
  await expect(bar(page)).toHaveText('');
  // The name is still being edited, and belongs to the same row.
  await expect(input).toBeFocused();
  await page.keyboard.type(' name');
  await page.keyboard.press('Enter');
  await expect(page.getByRole('row', { name: 'Divider Half a name' })).toBeVisible();
});

test('does not move the rows under a pressed pointer', async ({ page }) => {
  await openFirst(page);
  await addSignals(page, 'data_7');
  const { x, y, width } = (await page.locator('.wave-pane').boundingBox())!;
  await page.mouse.move(x + 0.2 * width, y + 200);
  await page.mouse.down();
  await post(page, { type: 'fileChanged', canLoad: true });
  await page.waitForTimeout(100);
  await expect(bar(page)).toHaveText('');
  // A run that arrives during the drag has the cursor at its own times.
  await openRun(page, 2, SECOND, { endTime: 2000 });
  await expect(value(page, 'data_7')).toHaveText('Loading…');
  await page.mouse.move(x + 0.4 * width, y + 200);
  await expect(cursorTime(page, 1)).toHaveText('800 ns');
  await post(page, { type: 'fileChanged', canLoad: true });
  await page.mouse.up();
  await expect(bar(page)).toContainText('The file has changed.');
  expect((await page.locator('.wave-pane').boundingBox())!.y).toBeGreaterThan(y);
});

test('acts on the same rows from a menu and labels that are open', async ({ page }) => {
  await openFirst(page);
  await addSignals(page, 'data_7', 'old', 'state');
  await row(page, 'old').click({ button: 'right' });
  await openRun(page, 2, SECOND);
  await expect(value(page, 'old')).toHaveText('Not in this run');
  await page.getByRole('menuitem', { name: 'Remove' }).click();
  expect(await shownRows(page)).toEqual([`1 data_7${BYTE}`, '1 state']);

  await waves(page).focus();
  await page.keyboard.press('s');
  await openRun(page, 3, FIRST);
  await expect
    .poll(async () => (await sentOf(page, 'loadSignals')).at(-1))
    .toMatchObject({ run: 3 });
  await expect(page.locator('.wave-label')).toHaveCount(2);
  await page.keyboard.press('s');
  await expect(row(page, 'state')).toHaveAttribute('aria-selected', 'true');
});

test('has no serious accessibility violations', async ({ page }) => {
  await openFirst(page);
  const check = async (): Promise<void> => {
    const { violations } = await new AxeBuilder({ page }).analyze();
    const serious = violations.filter(({ impact }) => /serious|critical/.test(impact ?? ''));
    expect(serious.map(({ id, nodes }) => [id, nodes.map(({ html }) => html)])).toEqual([]);
  };
  await post(page, { type: 'fileChanged', canLoad: true });
  await expect(reloadButton(page)).toBeVisible();
  await check();
  await reloadButton(page).click();
  await expect(bar(page).getByRole('progressbar')).toBeVisible();
  await check();
  await page.goto(harness);
  await post(page, { type: 'error', message: 'Unexpected end of file' });
  await expect(page.getByRole('alert')).toBeVisible();
  await check();
});
