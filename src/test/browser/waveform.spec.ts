import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Locator, type Page } from '@playwright/test';
import path from 'path';
import type {
  WaveformToExtensionMessage,
  WaveHierarchy,
  WaveSignalData,
} from '../../shared/messages/waveform';

const harness = `file://${path.resolve(__dirname, 'waveform.html')}`;

/** 1 ns steps. The clock changes every 5 ns; `data_<n>` changes at 100 ns and 300 ns. */
const END_TIME = 1000;
const FILLERS = 60;

const hierarchy: WaveHierarchy = {
  scopes: [
    { name: 'tb', parent: -1 },
    { name: 'u_dut', parent: 0 },
  ],
  vars: [
    { name: 'clk', scope: 0, signalId: 0, width: 1 },
    { name: 'state', scope: 1, signalId: 1, width: 2, enumId: 0 },
    { name: 'high', scope: 1, signalId: 2, width: 1 },
    ...Array.from({ length: FILLERS }, (_, i) => ({
      name: `data_${i}`,
      scope: 1,
      signalId: 3,
      width: 16,
      range: '[15:0]',
    })),
  ],
  enums: [{ name: 'state_t', labels: { '00': 'IDLE', '01': 'RUN', '10': 'DONE' } }],
};

/** `aria-rowcount` with everything added: the column headers, clk, and u_dut as a group. */
const ALL_ROWS = 1 + 1 + (1 + 2 + FILLERS);

/** Runs in the page: typed arrays do not survive the trip through Playwright. */
function postSignals(endTime: number): void {
  const signals: WaveSignalData[] = [
    {
      signalId: 0,
      kind: 'binary',
      width: 1,
      times: Float64Array.from({ length: endTime / 5 + 1 }, (_, i) => i * 5),
      values: Uint8Array.from({ length: endTime / 5 + 1 }, (_, i) => i % 2),
    },
    {
      signalId: 1,
      kind: 'binary',
      width: 2,
      times: Float64Array.from([0, 200, 700]),
      values: Uint8Array.from([0, 1, 2]),
    },
    {
      signalId: 2,
      kind: 'binary',
      width: 1,
      times: Float64Array.from([0]),
      values: Uint8Array.from([1]),
    },
    {
      signalId: 3,
      kind: 'logic',
      width: 16,
      times: Float64Array.from([0, 100, 300]),
      values: Uint8Array.from('x'.repeat(16) + '1010101111001101' + 'z'.repeat(16), (bit) =>
        bit.charCodeAt(0)
      ),
    },
  ];
  window.postMessage({ type: 'signals', signals }, '*');
}

const post = (page: Page, message: unknown): Promise<void> =>
  page.evaluate((value) => window.postMessage(value, '*'), message);

const sentMessages = (page: Page): Promise<WaveformToExtensionMessage[]> =>
  page.evaluate(
    () => (window as unknown as { __vscodeMessages: WaveformToExtensionMessage[] }).__vscodeMessages
  );

async function openFile(page: Page): Promise<void> {
  await page.goto(harness);
  await expect.poll(() => sentMessages(page)).toEqual([{ type: 'ready' }]);
  await post(page, {
    type: 'opened',
    run: 1,
    fileName: 'tb.vcd',
    timescale: { factor: 1, exponent: -9 },
    endTime: END_TIME,
    hierarchy,
  });
  await expect(page.getByRole('tree', { name: 'Signals' })).toBeVisible();
}

const searchBox = (page: Page): Locator => page.getByRole('combobox', { name: 'Search signals' });
const waves = (page: Page): Locator => page.getByRole('treegrid', { name: 'Waves' });
const row = (page: Page, name: string): Locator => page.getByRole('row', { name }).first();
const value = (page: Page, name: string): Locator => row(page, name).getByRole('gridcell').nth(1);
const readout = (page: Page): Locator => page.getByRole('group', { name: 'Cursors' });
const cursorTime = (page: Page, cursor: 1 | 2): Locator =>
  readout(page).locator(`[data-cursor="${cursor}"] > span`).nth(1);

const spanButton = (page: Page): Locator =>
  readout(page).getByRole('button', { name: 'Time between the cursors' });

/** Adds signals by typing part of their path, sends the data and moves the focus to the waves. */
async function addSignals(page: Page, queries: string[]): Promise<void> {
  await searchBox(page).focus();
  for (const query of queries) {
    await searchBox(page).fill(query);
    await page.keyboard.press('Enter');
  }
  await page.evaluate(postSignals, END_TIME);
  await page.keyboard.press('Escape');
  await page.keyboard.press('Escape');
  await expect(waves(page)).toBeFocused();
}

async function paneBox(page: Page): Promise<{ x: number; y: number; width: number }> {
  return (await page.locator('.wave-pane').boundingBox())!;
}

/** Client x of a time while the full range is visible. */
async function xOfTime(page: Page, time: number): Promise<number> {
  const { x, width } = await paneBox(page);
  return x + (time / END_TIME) * width;
}

/** The line of a cursor is at client position `x`, give or take rounding to pixels. */
async function expectLineAt(line: Locator, x: number): Promise<void> {
  await expect
    // Without a box while the line is hidden.
    .poll(async () => Math.abs(((await line.boundingBox())?.x ?? Infinity) - x))
    .toBeLessThanOrEqual(1.5);
}

test('shows the progress of opening, then an error', async ({ page }) => {
  await page.goto(harness);
  await post(page, { type: 'progress', fileName: 'big.vcd', bytesRead: 25e6, totalBytes: 1e8 });
  await expect(page.getByRole('progressbar', { name: 'Opening big.vcd' })).toHaveAttribute(
    'aria-valuenow',
    '25'
  );
  await post(page, { type: 'error', message: 'Unexpected end of file' });
  await expect(page.getByRole('alert')).toContainText('Unexpected end of file');
});

test('adds signals by search and by the tree, and asks for each signal once', async ({ page }) => {
  await openFile(page);
  await expect(page.getByText('No signals shown')).toBeVisible();

  await page.keyboard.press('ControlOrMeta+f');
  await expect(searchBox(page)).toBeFocused();
  await page.keyboard.type('TB clk');
  await expect(page.getByRole('treeitem')).toHaveCount(1);
  await page.keyboard.press('Enter');
  await expect(value(page, 'clk')).toHaveText('Loading…');

  await page.keyboard.press('Escape');
  await expect(searchBox(page)).toHaveValue('');
  // tb, u_dut (collapsed), clk
  await expect(page.getByRole('treeitem')).toHaveCount(3);
  await page.getByRole('tree').focus();
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('ArrowRight');
  await expect(page.getByRole('treeitem', { name: 'u_dut' })).toHaveAttribute(
    'aria-expanded',
    'true'
  );
  await page.keyboard.press('Enter');
  await expect(waves(page)).toHaveAttribute('aria-rowcount', String(ALL_ROWS));

  await page.keyboard.press('ArrowLeft');
  await page.getByRole('treeitem', { name: 'clk' }).dblclick();
  await expect(row(page, 'clk')).toHaveAttribute('aria-selected', 'true');
  await expect(waves(page)).toHaveAttribute('aria-rowcount', String(ALL_ROWS));

  expect((await sentMessages(page)).slice(1)).toEqual([
    { type: 'loadSignals', run: 1, signalIds: [0] },
    { type: 'loadSignals', run: 1, signalIds: [1, 2, 3] },
  ]);
});

test('jumps between edges, shows the values and changes the radix', async ({ page }) => {
  await openFile(page);
  await addSignals(page, ['clk', 'dut data_7', 'state']);
  await expect(row(page, 'state')).toHaveAttribute('aria-selected', 'true');

  await page.keyboard.press('Tab');
  await expect(cursorTime(page, 1)).toHaveText('0 ns');
  await expect(value(page, 'state')).toHaveText('IDLE');
  await expect(value(page, 'data_7')).toHaveText('xxxx');
  await page.keyboard.press('Tab');
  await expect(cursorTime(page, 1)).toHaveText('200 ns');
  await expect(value(page, 'state')).toHaveText('RUN');
  await expect(value(page, 'data_7')).toHaveText('abcd');
  await page.keyboard.press('Shift+Tab');
  await expect(cursorTime(page, 1)).toHaveText('0 ns');
  await page.keyboard.press('l');
  await expect(cursorTime(page, 1)).toHaveText('200 ns');
  await page.keyboard.press('h');
  await expect(cursorTime(page, 1)).toHaveText('0 ns');

  await page.keyboard.press('k');
  await expect(row(page, 'data_7')).toHaveAttribute('aria-selected', 'true');
  await page.keyboard.press('Tab');
  await expect(cursorTime(page, 1)).toHaveText('100 ns');
  await page.getByLabel('Radix of the selected signal').selectOption('unsigned');
  await expect(value(page, 'data_7')).toHaveText('43981');

  await waves(page).focus();
  await page.keyboard.press('Delete');
  await expect(row(page, 'data_7')).toHaveCount(0);
  await expect(row(page, 'state')).toHaveAttribute('aria-selected', 'true');
});

test('jumps to the rising and falling edges of the active signal', async ({ page }) => {
  await openFile(page);
  await addSignals(page, ['dut data_7', 'clk']);
  await expect(row(page, 'clk')).toHaveAttribute('aria-selected', 'true');
  const expectTime = (time: number): Promise<void> =>
    expect(cursorTime(page, 1)).toHaveText(`${time} ns`);

  // The clock rises at 5, 15, ... and falls at 10, 20, ...; its first value at 0 is no edge.
  await page.keyboard.press('r');
  await expectTime(5);
  await page.keyboard.press('r');
  await expectTime(15);
  await page.keyboard.press('f');
  await expectTime(20);
  await page.keyboard.press('Shift+F');
  await expectTime(10);
  await page.keyboard.press('Shift+F');
  await expectTime(10);
  await page.keyboard.press('Shift+R');
  await expectTime(5);
  // Caps Lock sends capitals without Shift.
  await waves(page).dispatchEvent('keydown', { key: 'R' });
  await expectTime(15);

  await page.keyboard.press('k');
  await expect(row(page, 'data_7')).toHaveAttribute('aria-selected', 'true');
  await page.keyboard.press('r');
  await page.keyboard.press('f');
  await page.keyboard.press('Tab');
  await expectTime(100);
});

test('scrolls the cursor into view when it jumps out of a zoomed range', async ({ page }) => {
  await openFile(page);
  await addSignals(page, ['state']);
  await page.keyboard.press('Tab');
  for (let i = 0; i < 4; i++) {
    await page.keyboard.press('i');
  }
  const line = page.locator('.wave-cursor[data-cursor="1"]');
  await expect(line).toBeVisible();
  await page.keyboard.press('Tab');
  await expect(cursorTime(page, 1)).toHaveText('200 ns');
  const { x, width } = await paneBox(page);
  await expectLineAt(line, x + width / 2);
});

test('zooms around the active cursor and back to the full range', async ({ page }) => {
  await openFile(page);
  await addSignals(page, ['clk']);
  await page.mouse.click(await xOfTime(page, 250), (await paneBox(page)).y + 300);
  await expect(cursorTime(page, 1)).toHaveText('250 ns');
  const line = page.locator('.wave-cursor[data-cursor="1"]');
  const before = (await line.boundingBox())!.x;
  await page.keyboard.press('i');
  await page.keyboard.press('i');
  await expectLineAt(line, before);

  // At a quarter of the range, 40 px stand for a quarter of the time they stood for.
  const { x, y, width } = await paneBox(page);
  await page.mouse.click(before + 40, y + 300);
  const time = Math.round(250 + ((before + 40 - x - 0.25 * width) * 250) / width);
  await expect(cursorTime(page, 1)).toHaveText(`${time} ns`);

  await page.keyboard.press('ArrowLeft');
  await expectLineAt(line, before + 40 + width / 10);
  await page.keyboard.press('a');
  await expectLineAt(line, await xOfTime(page, time));
});

test('zooms in at the active cursor with C, also when it is out of view', async ({ page }) => {
  await openFile(page);
  await addSignals(page, ['clk']);
  await page.mouse.click(await xOfTime(page, 250), (await paneBox(page)).y + 300);
  await expect(cursorTime(page, 1)).toHaveText('250 ns');
  const line = page.locator('.wave-cursor[data-cursor="1"]');
  const { x, width } = await paneBox(page);
  await page.keyboard.press('c');
  await expectLineAt(line, x + width / 2);
  await page.keyboard.press('End');
  await expect(line).toBeHidden();
  await page.keyboard.press('c');
  await expectLineAt(line, x + width / 2);
});

test('places two cursors, snaps to edges and shows the time between them', async ({ page }) => {
  await openFile(page);
  await addSignals(page, ['state']);
  const { y } = await paneBox(page);
  const rowY = (await row(page, 'state').boundingBox())!.y + 5;
  await expect(readout(page)).not.toContainText('Hz');

  // 4 px beside the edge on the row of the signal; exactly there on the empty area below it.
  await page.mouse.click((await xOfTime(page, 200)) + 4, rowY);
  await expect(cursorTime(page, 1)).toHaveText('200 ns');
  await page.mouse.click((await xOfTime(page, 200)) + 4, y + 300);
  await expect(cursorTime(page, 1)).not.toHaveText('200 ns');
  await page.mouse.click((await xOfTime(page, 200)) - 4, rowY);

  await page.keyboard.down('Shift');
  await page.mouse.click((await xOfTime(page, 700)) + 3, rowY);
  await page.keyboard.up('Shift');
  await expect(cursorTime(page, 2)).toHaveText('700 ns');
  await expect(cursorTime(page, 1)).toHaveText('200 ns');
  await expect(spanButton(page)).toHaveText('500 ns2 MHz');
  await expect(value(page, 'state')).toHaveText('RUN');

  await page.keyboard.press('2');
  await expect(value(page, 'state')).toHaveText('DONE');
  await page.mouse.move(await xOfTime(page, 500), y + 300);
  await page.mouse.down();
  await page.mouse.move(await xOfTime(page, 150), y + 300, { steps: 5 });
  await expect(value(page, 'state')).toHaveText('IDLE');
  await page.mouse.up();
  await page.mouse.move(await xOfTime(page, 900), y + 300);
  await expect(value(page, 'state')).toHaveText('IDLE');
});

test('leaves the waves with Escape, so Tab is no trap', async ({ page }) => {
  await openFile(page);
  await addSignals(page, ['clk']);
  await page.keyboard.press('Tab');
  await expect(waves(page)).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('button', { name: 'Hide the signal panel (B)' })).toBeFocused();
  await page.keyboard.press('Tab');
  await expect(page.getByRole('button', { name: 'Zoom in (I)' })).toBeFocused();
  await waves(page).focus();
  await page.keyboard.press('/');
  await expect(searchBox(page)).toBeFocused();
  // Typing in the box is no command: the row stays and the cursor does not move.
  await page.keyboard.type('i2');
  await page.keyboard.press('Backspace');
  await expect(searchBox(page)).toHaveValue('i');
  await expect(row(page, 'clk')).toBeVisible();
  await expect(cursorTime(page, 2)).toHaveText('Shift+click in the waves');
});

/** Offsets from the top of the canvas at which its last pixel column has the selection color. */
function selectionBand(page: Page): Promise<{ top: number; bottom: number }> {
  return page.locator('.wave-pane canvas').evaluate((element) => {
    const canvas = element as HTMLCanvasElement;
    const { data } = canvas.getContext('2d')!.getImageData(canvas.width - 1, 0, 1, canvas.height);
    const selected: number[] = [];
    for (let y = 0; y < canvas.height; y++) {
      // --vscode-list-inactiveSelectionBackground of the harness: #37373d.
      if (data[4 * y] === 0x37 && data[4 * y + 2] === 0x3d) {
        selected.push(y);
      }
    }
    const ratio = window.devicePixelRatio;
    return { top: selected[0] / ratio, bottom: (selected[selected.length - 1] + 1) / ratio };
  });
}

test('keeps the names beside their waves while the rows scroll', async ({ page }) => {
  await openFile(page);
  await addSignals(page, ['high']);
  await page.getByRole('treeitem', { name: 'u_dut' }).dblclick();
  await expect(waves(page)).toHaveAttribute('aria-rowcount', String(ALL_ROWS - 1));
  await waves(page).focus();
  const { x, y } = await paneBox(page);
  const selectedRow = page.locator('.wave-row[aria-selected="true"]');
  const expectAligned = async (): Promise<void> => {
    await expect
      .poll(async () => {
        const box = (await selectedRow.boundingBox())!;
        const band = await selectionBand(page);
        return [band.top - (box.y - y), band.bottom - (box.y + box.height - y)];
      })
      .toEqual([0, 0]);
  };

  for (let i = 0; i < 9; i++) {
    await page.keyboard.press('ArrowDown');
  }
  await expectAligned();
  await page.mouse.move(x + 50, y + 200);
  // Adding the group scrolled its header, the second row, to the top.
  await page.mouse.wheel(0, 130);
  await expect
    .poll(() => page.locator('.wave-scroller').evaluate((element) => element.scrollTop))
    .toBe(24 + 130);
  await expectAligned();
  expect((await paneBox(page)).y).toBe(y);

  // The arrow keys scroll the selected row into view.
  for (let i = 0; i < 40; i++) {
    await page.keyboard.press('ArrowDown');
  }
  await expect(selectedRow).toBeInViewport({ ratio: 1 });
  await expectAligned();
});

test('zooms and pans with the wheel', async ({ page }) => {
  await openFile(page);
  await addSignals(page, ['clk']);
  const { y } = await paneBox(page);
  const line = page.locator('.wave-cursor[data-cursor="1"]');
  const x = await xOfTime(page, 400);
  await page.mouse.click(x, y + 300);
  await page.keyboard.down('Control');
  await page.mouse.wheel(0, -100);
  await page.mouse.wheel(0, -100);
  await page.keyboard.up('Control');
  await expectLineAt(line, x);
  await page.mouse.wheel(60, 0);
  await expectLineAt(line, x - 60);
});

test('keeps the waves on screen when loading more signals fails', async ({ page }) => {
  await openFile(page);
  await searchBox(page).fill('clk');
  await page.keyboard.press('Enter');
  await expect.poll(() => sentMessages(page)).toHaveLength(2);
  await post(page, { type: 'error', message: 'The reader stopped' });
  await expect(page.getByRole('alert')).toHaveText('The reader stopped');
  await expect(value(page, 'clk')).toHaveText('Not available');
  // The host session is over: nothing more is asked for, except to read the file again.
  await searchBox(page).fill('state');
  await page.keyboard.press('Enter');
  await expect(value(page, 'state')).toHaveText('Not available');
  await page.getByRole('button', { name: 'Reload', exact: true }).click();
  expect((await sentMessages(page)).slice(1)).toEqual([
    { type: 'loadSignals', run: 1, signalIds: [0] },
    { type: 'reload' },
  ]);
});

test('shows the first match while the search text changes in a scrolled list', async ({ page }) => {
  await openFile(page);
  await searchBox(page).fill('data');
  await page.getByRole('tree').evaluate((element) => element.scrollTo(0, element.scrollHeight));
  await expect(page.getByText('data_59')).toBeInViewport();
  await searchBox(page).fill('data_');
  await expect(page.getByRole('treeitem', { selected: true })).toBeInViewport();
});

test('keeps the end of a long path readable, in the rows and the search results', async ({
  page,
}) => {
  await openFile(page);
  // Each path ends with a bracket, which must stay at the end.
  const scopes = ['a_rather_long_testbench', 'u_another_long_name', 'gen_lane(0)', 'gen_lane(1)'];
  await post(page, {
    type: 'opened',
    run: 1,
    fileName: 'tb.vcd',
    timescale: { factor: 1, exponent: -9 },
    endTime: END_TIME,
    hierarchy: {
      scopes: scopes.map((name, i) => ({ name, parent: Math.min(i - 1, 1) })),
      vars: [2, 3].map((scope) => ({ name: 'clk', scope, signalId: 0, width: 1 })),
      enums: [],
    },
  });
  await searchBox(page).fill('clk');

  const results = page.getByRole('treeitem', { name: 'clk' });
  await expect(results).toHaveCount(2);
  await page.getByRole('button', { name: 'Add all results' }).click();
  const rows = page.locator('.wave-row');
  await expect(rows).toHaveCount(2);
  for (const item of [results.nth(0), results.nth(1), rows.nth(0), rows.nth(1)]) {
    const [digit, bracket, edge] = await item.getByText('gen_lane').evaluate((element) => {
      const text = element.firstChild as Text;
      const rightOf = (index: number): number => {
        const range = document.createRange();
        range.setStart(text, index);
        range.setEnd(text, index + 1);
        return range.getBoundingClientRect().right;
      };
      const cell = element.closest('[role=gridcell], [role=treeitem]')!;
      return [
        rightOf(text.length - 2),
        rightOf(text.length - 1),
        cell.getBoundingClientRect().right,
      ];
    });
    expect(digit).toBeLessThan(bracket);
    expect(bracket).toBeLessThanOrEqual(edge);
  }
});

test('leaves at least about half of a narrow editor to the waves', async ({ page }) => {
  await page.setViewportSize({ width: 720, height: 600 });
  await openFile(page);
  expect((await paneBox(page)).width).toBeGreaterThanOrEqual(340);
  // Resizing by the user still wins.
  await page.getByRole('separator', { name: 'Resize the name column' }).focus();
  await page.keyboard.press('ArrowRight');
  expect((await paneBox(page)).width).toBeLessThan(345);
});

type WaveColor = 'scalar' | 'lane' | 'unknown' | 'high-z';

/**
 * Shows one signal at `stepsPerPixel` and gives, for each of the colors, the device pixel columns
 * of its row that have it.
 */
async function colorColumns(
  page: Page,
  signal: { kind: 'logic' | 'event'; width: number; times: number[]; values?: string },
  stepsPerPixel: number
): Promise<Record<WaveColor, number[]>> {
  await page.addInitScript(() => {
    const colors = { green: '#00ff00', blue: '#0000ff', orange: '#808080', purple: '#808080' };
    document.addEventListener('DOMContentLoaded', () => {
      const { style } = document.documentElement;
      Object.entries(colors).forEach(([name, color]) =>
        style.setProperty(`--vscode-charts-${name}`, color)
      );
      style.setProperty('--vscode-editorError-foreground', '#ff0000');
      style.setProperty('--vscode-editorWarning-foreground', '#ffff00');
      style.setProperty('--vscode-editor-background', '#000000');
      style.setProperty('--vscode-foreground', '#000000');
      // Antialiased text has colored pixels.
      style.setProperty('--vscode-editor-foreground', '#000000');
      style.setProperty('--vscode-list-inactiveSelectionBackground', '#000000');
    });
  });
  await page.goto(harness);
  // The waves are as wide as they are in the viewport of the other tests.
  await post(page, {
    type: 'opened',
    run: 1,
    fileName: 'one.vcd',
    timescale: { factor: 1, exponent: -9 },
    endTime: stepsPerPixel * 680,
    hierarchy: {
      scopes: [],
      vars: [{ name: 'sig', scope: -1, signalId: 0, width: signal.width }],
      enums: [],
    },
  });
  expect((await paneBox(page)).width).toBe(680);
  await page.getByRole('treeitem', { name: 'sig' }).dblclick();
  await page.evaluate(({ kind, width, times, values }) => {
    const data = {
      signalId: 0,
      kind,
      width,
      times: Float64Array.from(times),
      values: Uint8Array.from(values ?? '', (bit) => bit.charCodeAt(0)),
    };
    window.postMessage({ type: 'signals', signals: [data] }, '*');
  }, signal);
  await expect(page.getByText('Loading…')).toHaveCount(0);
  return page.locator('.wave-pane canvas').evaluate(async (element) => {
    await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    const canvas = element as HTMLCanvasElement;
    const height = 24 * window.devicePixelRatio;
    const top = 30 * window.devicePixelRatio;
    const { data } = canvas.getContext('2d')!.getImageData(0, top, canvas.width, height);
    const columns = {
      scalar: [] as number[],
      lane: [] as number[],
      unknown: [] as number[],
      'high-z': [] as number[],
    };
    for (let x = 0; x < canvas.width; x++) {
      const found = new Set<keyof typeof columns>();
      for (let y = 0; y < height; y++) {
        const [r, g, b] = data.subarray(4 * (y * canvas.width + x));
        if (r > 60 && g > 60) {
          found.add('high-z');
        } else if (r > 60) {
          found.add('unknown');
        } else if (g > 60) {
          found.add('scalar');
        } else if (b > 60) {
          found.add('lane');
        }
      }
      found.forEach((name) => columns[name].push(x));
    }
    return columns;
  });
}

test('shows an x inside a dense block', async ({ page }) => {
  // A change every step, two per pixel; x at the steps 900 to 903.
  const times = Array.from({ length: 1361 }, (_, i) => i);
  const values = times.map((i) => (i >= 900 && i <= 903 ? 'x' : String(i % 2))).join('');
  const columns = await colorColumns(page, { kind: 'logic', width: 1, times, values }, 2);
  expect(columns.unknown).toEqual([450, 451]);
  expect(columns.scalar).toHaveLength(678);
});

test('shows an x pulse shorter than a pixel', async ({ page }) => {
  const signal = { kind: 'logic' as const, width: 1, times: [0, 900, 901], values: '0x0' };
  expect((await colorColumns(page, signal, 2)).unknown).toEqual([450]);
});

test.describe('on a high-DPI screen', () => {
  test.use({ deviceScaleFactor: 2 });

  test('shows an x beside a pulse of one device pixel', async ({ page }) => {
    const signal = { kind: 'logic' as const, width: 1, times: [0, 100, 101, 102], values: '01x0' };
    expect((await colorColumns(page, signal, 2)).unknown).toEqual([101]);
  });
});

test('shows a z inside a dense block of a vector', async ({ page }) => {
  const times = Array.from({ length: 1361 }, (_, i) => i);
  const values = times.map((i) => (i === 700 ? 'zz' : i % 2 ? '01' : '10')).join('');
  const columns = await colorColumns(page, { kind: 'logic', width: 2, times, values }, 2);
  expect(columns['high-z']).toEqual([350]);
  expect(columns.unknown).toEqual([]);
});

test('shows x and z in vector values of every width', async ({ page }) => {
  // Between known values: x for 2, 5 and 20 pixels, z for 6.
  const times = [0, 100, 102, 200, 205, 300, 320, 400, 406];
  const values = ['01', 'xx', '01', '0x', '01', 'xx', '01', 'z1', '01'].join('');
  const columns = await colorColumns(page, { kind: 'logic', width: 2, times, values }, 1);
  const range = (from: number, to: number) => Array.from({ length: to - from }, (_, i) => from + i);
  expect(columns.unknown).toEqual(expect.arrayContaining([100, 101, ...range(200, 205)]));
  expect(columns.unknown).toEqual(expect.arrayContaining(range(301, 319)));
  expect(columns.unknown.filter((x) => x < 100 || x > 321)).toEqual([]);
  expect(columns['high-z']).toEqual(range(400, 406));
});

test('marks every pixel column with an event', async ({ page }) => {
  const signal = { kind: 'event' as const, width: 0, times: [100, 105, 110, 300] };
  expect((await colorColumns(page, signal, 10)).lane).toEqual([10, 11, 30]);
});

test('renders only the visible part of a large tree', async ({ page }) => {
  await page.goto(harness);
  await page.evaluate(() => {
    const vars = Array.from({ length: 100000 }, (_, i) => ({
      name: `signal_${i}`,
      scope: 0,
      signalId: i,
      width: 1,
    }));
    window.postMessage(
      {
        type: 'opened',
        run: 1,
        fileName: 'large.vcd',
        timescale: { factor: 1, exponent: -9 },
        endTime: 100,
        hierarchy: { scopes: [{ name: 'tb', parent: -1 }], vars, enums: [] },
      },
      '*'
    );
  });
  await expect(page.getByRole('treeitem', { name: 'tb' })).toBeVisible();
  expect(await page.getByRole('treeitem').count()).toBeLessThan(60);
  await page.getByRole('tree').evaluate((element) => element.scrollTo(0, element.scrollHeight));
  await expect(page.getByText('signal_99999')).toBeInViewport();
  await searchBox(page).fill('tb signal_4242');
  await expect(page.getByRole('treeitem').first()).toContainText('signal_4242');
});

const treeItem = (page: Page, name: string): Locator =>
  page.getByRole('treeitem', { name }).first();
/** The arrow that expands and collapses a scope. */
const treeArrow = (page: Page, name: string): Locator =>
  treeItem(page, name).locator('.wave-tree-twistie');
const selectedItems = (page: Page): Locator => page.getByRole('treeitem', { selected: true });
/** The names of the rows on screen, a group with its number of signals. */
const rowTexts = (page: Page): Promise<string[]> =>
  page.locator('.wave-row').evaluateAll((rows) =>
    rows.map((element) => {
      const [name, last] = [...element.children].map((cell) => cell.textContent ?? '');
      return element.hasAttribute('aria-expanded') ? `${name}: ${last}` : name;
    })
  );
const expectRows = (page: Page, names: string[]): Promise<void> =>
  expect.poll(() => rowTexts(page)).toEqual(names);
const selectedRows = (page: Page): Locator => page.locator('.wave-row[aria-selected="true"]');
const CLICK_CTRL = { modifiers: ['ControlOrMeta'] as 'ControlOrMeta'[] };
const CLICK_SHIFT = { modifiers: ['Shift'] as 'Shift'[] };

/** Rows clk (tb), state, high, data_0 and data_1, with their data. */
async function openFiveRows(page: Page): Promise<void> {
  await openFile(page);
  await addSignals(page, ['clk', 'state', 'high', 'data_0', 'data_1']);
  await expectRows(page, FIVE);
}
const FIVE = [
  'clktb',
  'statetb.u_dut',
  'hightb.u_dut',
  'data_0[15:0]tb.u_dut',
  'data_1[15:0]tb.u_dut',
];
const [CLK, STATE, HIGH, DATA_0, DATA_1] = FIVE;

test('selects a range in the tree with Shift and adds it', async ({ page }) => {
  await openFile(page);
  await treeArrow(page, 'u_dut').click();
  await treeItem(page, 'high').click();
  await treeItem(page, 'data_1').click(CLICK_SHIFT);
  await expect(selectedItems(page)).toHaveCount(3);
  await page.getByRole('button', { name: 'Add selected' }).click();
  await expectRows(page, ['u_dut: 3 signals', 'high', 'data_0[15:0]', 'data_1[15:0]']);
  await expect(row(page, 'high')).toHaveAttribute('aria-selected', 'true');

  // By keyboard: a shorter range, after a scope was collapsed around the old one.
  await page.getByRole('tree').focus();
  await page.keyboard.press('ArrowLeft');
  await page.keyboard.press('ArrowLeft');
  await expect(selectedItems(page)).toHaveText(['u_dut']);
  await page.keyboard.press('Shift+ArrowDown');
  await expect(selectedItems(page)).toHaveText(['u_dut', 'clk']);
  await page.keyboard.press('Shift+ArrowUp');
  await page.keyboard.press('Shift+ArrowUp');
  await expect(selectedItems(page)).toHaveText(['tb', 'u_dut']);
  await page.keyboard.press('Enter');
  await expect(waves(page)).toHaveAttribute('aria-rowcount', String(ALL_ROWS));
});

test('selects single results with Ctrl, and clears them with the search text', async ({ page }) => {
  await openFile(page);
  await searchBox(page).fill('dut data_1');
  await treeItem(page, 'data_10').click();
  await treeItem(page, 'data_12').click(CLICK_CTRL);
  await treeItem(page, 'data_14').click(CLICK_CTRL);
  await treeItem(page, 'data_12').click(CLICK_CTRL);
  await expect(selectedItems(page)).toHaveCount(2);
  await searchBox(page).press('Enter');
  await expectRows(page, ['u_dut: 2 signals', 'data_10[15:0]', 'data_14[15:0]']);
  await searchBox(page).press('Shift+ArrowDown');
  await expect(selectedItems(page)).toHaveCount(2);
  await searchBox(page).fill('dut data_');
  await expect(selectedItems(page)).toHaveCount(1);
  await expect(selectedItems(page)).toContainText('data_0');
});

test('selects all entries with Ctrl+A, not the text of the page', async ({ page }) => {
  await openFile(page);
  await page.getByRole('tree').focus();
  await page.keyboard.press('ControlOrMeta+a');
  await expect(selectedItems(page)).toHaveCount(3);
  await page.keyboard.press('Enter');
  await waves(page).focus();
  await page.keyboard.press('ControlOrMeta+a');
  await expect(selectedRows(page)).toHaveCount(await page.locator('.wave-row').count());
  // VS Code runs this command after Ctrl+A in a webview.
  const selectAllText = () =>
    page.evaluate(() => {
      document.execCommand('selectAll');
      return getSelection()!.toString();
    });
  expect(await selectAllText()).toBe('');
  await searchBox(page).fill('clk');
  await page.keyboard.press('ControlOrMeta+a');
  await page.keyboard.type('x');
  await expect(searchBox(page)).toHaveValue('x');
});

test('listens to the keys of the waves after a button added signals', async ({ page }) => {
  await openFile(page);
  await page.getByRole('button', { name: 'Add all signals' }).click();
  await expect(waves(page)).toBeFocused();
});

test('adds all signals and loads only those in view', async ({ page }) => {
  await openFile(page);
  await searchBox(page).fill('clk');
  await page.keyboard.press('Enter');
  await expect(value(page, 'clk')).toHaveText('Loading…');
  await searchBox(page).fill('');
  await page.getByRole('button', { name: 'Add all signals' }).click();
  await expect(waves(page)).toHaveAttribute('aria-rowcount', String(ALL_ROWS));
  await expect(selectedRows(page)).toHaveCount(1);
  await expect(row(page, 'state')).toHaveAttribute('aria-selected', 'true');
  await expect(row(page, 'state')).toBeInViewport();
  // The box had the focus, so typing can go on.
  await expect(searchBox(page)).toBeFocused();
  expect((await sentMessages(page)).slice(1)).toEqual([
    { type: 'loadSignals', run: 1, signalIds: [0] },
    { type: 'loadSignals', run: 1, signalIds: [1, 2, 3] },
  ]);
});

test('loads signals when their rows scroll into view', async ({ page }) => {
  const COUNT = 1000;
  await openFile(page);
  await post(page, {
    type: 'opened',
    run: 1,
    fileName: 'many.vcd',
    timescale: { factor: 1, exponent: -9 },
    endTime: END_TIME,
    hierarchy: {
      scopes: [],
      vars: Array.from({ length: COUNT }, (_, i) => ({
        name: `s${i}`,
        scope: -1,
        signalId: i,
        width: 1,
      })),
      enums: [],
    },
  });
  const loaded = async (): Promise<number[]> =>
    (await sentMessages(page)).flatMap((message) =>
      message.type === 'loadSignals' ? message.signalIds : []
    );
  await page.getByRole('button', { name: 'Add all signals' }).click();
  await expect.poll(async () => (await loaded()).length).toBeGreaterThan(10);
  expect((await loaded()).length).toBeLessThan(50);
  expect(await loaded()).toContain(0);

  await page.locator('.wave-scroller').evaluate((element) => element.scrollTo(0, 500 * 24));
  await expect.poll(loaded).toContain(510);
  await page.locator('.wave-scroller').evaluate((element) => element.scrollTo(0, 0));
  await expect(row(page, 's0')).toBeInViewport();
  const all = await loaded();
  expect(all.length).toBeLessThan(100);
  expect(new Set(all).size).toBe(all.length);

  // A row removed before its data arrives, and one that is still there.
  await row(page, 's0').click();
  await page.keyboard.press('Delete');
  await page.evaluate(postSignals, END_TIME);
  await expect(value(page, 's1')).not.toHaveText('Loading…');
  await expect(waves(page)).toHaveAttribute('aria-rowcount', String(COUNT));
});

test('shows a signal that joins the end of a group taller than the view', async ({ page }) => {
  await openFile(page);
  await searchBox(page).fill('data_');
  await page.getByRole('button', { name: 'Add all results' }).click();
  await searchBox(page).fill('high');
  await page.keyboard.press('Enter');
  await expect(row(page, 'high')).toHaveAttribute('data-active', 'true');
  await expect(row(page, 'high')).toBeInViewport({ ratio: 1 });
});

test('adds all results of a search', async ({ page }) => {
  await openFile(page);
  await searchBox(page).fill('data_5');
  await page.getByRole('button', { name: 'Add all results' }).focus();
  await page.keyboard.press('Enter');
  // The group with data_5 and data_50 to data_59
  await expect(waves(page)).toHaveAttribute('aria-rowcount', '13');
  await expect(row(page, 'data_5')).toHaveAttribute('aria-selected', 'true');
});

/** 64 instances alike from a generate loop, each with a module inside, and a scope beside them. */
async function openInstances(page: Page): Promise<void> {
  await openFile(page);
  const scopes = [{ name: 'tb', parent: -1 }];
  const vars = [{ name: 'clk', scope: 0, signalId: 0, width: 1 }];
  const add = (name: string, parent: number, signals: string[]): number => {
    const scope = scopes.push({ name, parent }) - 1;
    vars.push(...signals.map((signal) => ({ name: signal, scope, signalId: 0, width: 1 })));
    return scope;
  };
  for (let i = 0; i < 64; i++) {
    const channel = add('u_channel', add(`g_channel(${i})`, 0, []), ['busy', 'level']);
    add('u_fifo', channel, ['full', 'empty']);
  }
  add('u_regs', 0, ['enable', 'mode']);
  await post(page, {
    ...{ type: 'opened', run: 1, fileName: 'instances.ghw', endTime: END_TIME },
    timescale: { factor: 1, exponent: -9 },
    hierarchy: { scopes, vars, enums: [] },
  });
  await expect(treeItem(page, 'g_channel(0)')).toBeVisible();
}
const channelRows = (index: number): string[] => [
  `g_channel(${index}).u_channel: 2 signals`,
  'busy',
  'level',
];
const fifoRows = (index: number): string[] => [
  `g_channel(${index}).u_channel.u_fifo: 2 signals`,
  'full',
  'empty',
];

test('adds several instances of a generate loop without expanding them', async ({ page }) => {
  await openInstances(page);
  const items = page.getByRole('treeitem');
  const shown = await items.allTextContents();
  await treeItem(page, 'g_channel(1)').click();
  await expect(selectedItems(page)).toHaveText(['g_channel(1)']);
  await treeItem(page, 'g_channel(3)').click(CLICK_SHIFT);
  await expect(selectedItems(page)).toHaveCount(3);
  expect(await items.allTextContents()).toEqual(shown);
  await page.keyboard.press('Enter');
  await expectRows(page, [1, 2, 3].flatMap(channelRows));
});

test('adds an instance with a double-click, which does not expand it', async ({ page }) => {
  await openInstances(page);
  const item = treeItem(page, 'g_channel(2)');
  await item.dblclick();
  await expectRows(page, channelRows(2));
  await expect(item).toHaveAttribute('aria-expanded', 'false');
  await treeArrow(page, 'g_channel(2)').click();
  await item.dblclick();
  await expect(item).toHaveAttribute('aria-expanded', 'true');
});

test('adds the instance of a double-click with Ctrl too', async ({ page }) => {
  await openInstances(page);
  await treeItem(page, 'g_channel(1)').click();
  await treeItem(page, 'g_channel(3)').dblclick({ modifiers: ['ControlOrMeta'] });
  await expect(selectedItems(page)).toHaveText(['g_channel(1)', 'g_channel(3)']);
  await expectRows(page, [1, 3].flatMap(channelRows));
});

test('expands a scope with its arrow, which selects and adds nothing', async ({ page }) => {
  await openInstances(page);
  const item = treeItem(page, 'g_channel(0)');
  const arrow = treeArrow(page, 'g_channel(0)');
  const { width, height } = (await arrow.boundingBox())!;
  expect(width).toBeGreaterThanOrEqual(20);
  expect(height).toBe((await item.boundingBox())!.height);

  await treeItem(page, 'g_channel(5)').click();
  await arrow.click();
  await expect(item).toHaveAttribute('aria-expanded', 'true');
  await expect(selectedItems(page)).toHaveText(['g_channel(5)']);
  // The corner of the target.
  await arrow.click({ position: { x: width - 1, y: height - 1 } });
  await expect(item).toHaveAttribute('aria-expanded', 'false');
  await arrow.dblclick();
  await expect(item).toHaveAttribute('aria-expanded', 'false');
  await expect(selectedItems(page)).toHaveText(['g_channel(5)']);
  await expect(page.getByText('No signals shown')).toBeVisible();

  // Collapsing around the selection leaves the scope selected.
  await arrow.click();
  await treeItem(page, 'u_channel').click();
  await arrow.click();
  await expect(selectedItems(page)).toHaveText(['g_channel(0)']);
});

test('does not scroll to the active entry when an arrow is clicked', async ({ page }) => {
  await openInstances(page);
  await treeItem(page, 'g_channel(0)').click();
  const tree = page.getByRole('tree');
  await tree.evaluate((element) => element.scrollTo(0, element.scrollHeight));
  await expect(treeItem(page, 'g_channel(0)')).toHaveCount(0);
  const top = await tree.evaluate((element) => element.scrollTop);
  await treeArrow(page, 'g_channel(60)').click();
  await expect(treeItem(page, 'g_channel(60)')).toHaveAttribute('aria-expanded', 'true');
  expect(await tree.evaluate((element) => element.scrollTop)).toBe(top);

  // A key acts on the active entry, so that comes into view.
  await tree.focus();
  await page.keyboard.press('ArrowRight');
  await expect(treeItem(page, 'g_channel(0)')).toBeInViewport();
});

test('adds everything below the selected scopes with Shift+Enter', async ({ page }) => {
  await openInstances(page);
  await treeItem(page, 'g_channel(1)').click();
  await treeItem(page, 'g_channel(2)').click(CLICK_SHIFT);
  await page.keyboard.press('Shift+Enter');
  await expectRows(
    page,
    [1, 2].flatMap((index) => [...fifoRows(index), ...channelRows(index)])
  );
});

test('acts on the whole selection from the context menu', async ({ page }) => {
  await openInstances(page);
  await treeItem(page, 'g_channel(1)').click();
  await treeItem(page, 'g_channel(3)').click(CLICK_CTRL);
  await treeItem(page, 'g_channel(1)').click({ button: 'right' });
  await expect(selectedItems(page)).toHaveText(['g_channel(1)', 'g_channel(3)']);
  const items = page.getByRole('menu').getByRole('menuitem');
  await expect(items).toHaveText([
    /^Add selectedEnter$/,
    /^Add selected and everything belowShift\+Enter$/,
  ]);
  await items.nth(0).click();
  await expectRows(page, [1, 3].flatMap(channelRows));

  // A right click outside the selection selects that entry alone.
  await treeItem(page, 'g_channel(2)').click({ button: 'right' });
  await expect(selectedItems(page)).toHaveText(['g_channel(2)']);
  await items.nth(1).click();
  await expectRows(page, [...[1, 3].flatMap(channelRows), ...fifoRows(2), ...channelRows(2)]);
});

test('adds a scope alone or with those below from its context menu', async ({ page }) => {
  await openFile(page);
  await treeItem(page, 'tb').click({ button: 'right' });
  const menu = page.getByRole('menu');
  // The right click selects the scope without collapsing it.
  await expect(treeItem(page, 'tb')).toHaveAttribute('aria-expanded', 'true');
  await menu.getByRole('menuitem').first().click();
  await expect(menu).toHaveCount(0);
  await expectRows(page, [CLK]);

  await page.getByRole('tree').focus();
  await page.keyboard.press('Shift+F10');
  await expect(menu).toBeFocused();
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Enter');
  await expect(waves(page)).toHaveAttribute('aria-rowcount', String(ALL_ROWS));
  await expect(page.getByRole('tree')).toBeFocused();
});

test('keeps the menu item of the keys while the pointer rests', async ({ page }) => {
  await openFile(page);
  await treeItem(page, 'tb').click({ button: 'right' });
  const items = page.getByRole('menu').getByRole('menuitem');
  const active = page.locator('.wave-menu-item-active');
  await items.nth(0).hover();
  await page.keyboard.press('ArrowDown');
  await expect(active).toContainText('Add selected and everything below');
  // What the browser sends, at any time, when an element appears under a resting pointer.
  await items.nth(0).dispatchEvent('mouseover', { bubbles: true });
  await items.nth(0).dispatchEvent('mousemove', { bubbles: true, movementX: 0, movementY: 0 });
  await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(resolve)));
  await expect(active).toContainText('Add selected and everything below');

  const { x, y } = (await items.nth(0).boundingBox())!;
  await page.mouse.move(x + 20, y + 8);
  await expect(active).toHaveText('Add selectedEnter');
});

test('adds the selection from the context menu of a signal', async ({ page }) => {
  await openFile(page);
  await treeArrow(page, 'u_dut').click();
  await treeItem(page, 'state').click();
  await treeItem(page, 'data_0').click(CLICK_CTRL);
  await page.keyboard.press('ContextMenu');
  await page.keyboard.press('Escape');
  await expect(page.getByRole('menu')).toHaveCount(0);
  await treeItem(page, 'state').click({ button: 'right' });
  // Without a scope in the selection there is nothing below it.
  await expect(page.getByRole('menuitem')).toHaveText(['Add selectedEnter']);
  await page.getByRole('menuitem').click();
  await expectRows(page, ['u_dut: 2 signals', 'state', 'data_0[15:0]']);
});

test('groups rows, names the group, and collapses and expands it', async ({ page }) => {
  await openEdges(page);
  await row(page, 'sig2').click();
  await row(page, 'sig5').click(CLICK_CTRL);
  await page.getByRole('button', { name: 'Group the selected signals (G)' }).click();
  const name = page.getByRole('textbox', { name: 'Name of the group' });
  await expect(name).toBeFocused();
  await expect(name).toHaveValue('Group 1');
  await page.keyboard.type('Bus g');
  await page.keyboard.press('Enter');
  await expect(waves(page)).toBeFocused();
  await expectRows(page, ['sig1', 'Bus g: 2 signals', 'sig2', 'sig5', 'sig3', 'sig4']);

  const { y } = await paneBox(page);
  const expectBandAt = async (name: string): Promise<void> => {
    await row(page, name).click();
    await expect
      .poll(async () => {
        const box = (await row(page, name).boundingBox())!;
        const band = await selectionBand(page);
        return [band.top - (box.y - y), band.bottom - (box.y + box.height - y)];
      })
      .toEqual([0, 0]);
  };
  await expectBandAt('sig3');
  await expectWavesBeside(page, ['sig1', 'sig2', 'sig5', 'sig3', 'sig4'], 'Bus g');

  await row(page, 'Bus g').locator('.codicon').click();
  await expectRows(page, ['sig1', 'Bus g: 2 signals', 'sig3', 'sig4']);
  await expect(row(page, 'Bus g')).toHaveAttribute('aria-expanded', 'false');
  await expectBandAt('Bus g');
  await expectBandAt('sig3');
  await expectWavesBeside(page, ['sig1', 'sig3', 'sig4'], 'Bus g');

  await row(page, 'Bus g').getByText('Bus g').dblclick();
  await name.fill('other');
  await page.keyboard.press('Escape');
  await expect(row(page, 'Bus g')).toBeVisible();
  await page.keyboard.press('F2');
  await name.fill('');
  await page.keyboard.press('Enter');
  await expect(row(page, 'Bus g')).toBeVisible();
  await page.keyboard.press('F2');
  await name.fill('Named by a click');
  await row(page, 'sig1').click();
  await expect(row(page, 'Named by a click')).toBeVisible();
  await expect(row(page, 'sig1')).toHaveAttribute('aria-selected', 'true');
});

test('finds similar signals when nothing matches exactly', async ({ page }) => {
  await openFile(page);
  const note = page.getByText('These are similar');
  // `state` comes first in the file, but has only the `t` in its name.
  await searchBox(page).fill('dt');
  await expect(note).toBeVisible();
  await expect(page.locator('.wave-side [role="status"]')).toContainText('No exact match');
  await expect(selectedItems(page)).toHaveCount(1);
  await expect(selectedItems(page)).toContainText('data_0');
  await expect(page.getByRole('treeitem').first()).toHaveAttribute('aria-selected', 'true');
  await page.keyboard.press('Enter');
  await expectRows(page, [DATA_0]);
  // Adding all goes by the tree.
  await page.getByRole('button', { name: 'Add all results' }).click();
  await expect
    .poll(async () => (await rowTexts(page)).slice(1, 4))
    .toEqual(['u_dut: 61 signals', 'state', 'high']);

  // Enter goes to the row of a signal that has one.
  await searchBox(page).fill('dut stt');
  await expect(page.getByRole('treeitem')).toHaveCount(1);
  await page.keyboard.press('Enter');
  await expect(selectedRows(page)).toHaveCount(1);
  await expect(selectedRows(page)).toContainText('state');

  await searchBox(page).fill('state');
  await expect(note).toHaveCount(0);
  await searchBox(page).fill('qqq');
  await expect(note).toHaveCount(0);
  await expect(page.getByText('No signals match.')).toBeVisible();
});

const labels = (page: Page): Locator => page.locator('.wave-label');
const labelStatus = (page: Page): Locator => page.locator('.wave-area [role="status"]');

test('goes to the row whose label is typed', async ({ page }) => {
  await openFiveRows(page);
  await page.keyboard.press('g');
  await page.keyboard.press('Enter');
  await page.keyboard.press('d');
  await page.keyboard.press('Enter');
  const name = row(page, 'high').locator('.wave-signal-name');
  const before = await name.boundingBox();
  await expect(labelStatus(page)).toHaveText('');

  await page.keyboard.press('s');
  // Signals, the divider and the header of the group.
  await expect(labels(page)).toHaveText(['a', 's', 'd', 'f', 'g', 'h', 'j']);
  await expect(labelStatus(page)).toContainText('Type the letter');
  expect(await name.boundingBox()).toEqual(before);

  await page.keyboard.press('s');
  await expect(labels(page)).toHaveCount(0);
  await expect(selectedRows(page)).toHaveCount(1);
  await expect(selectedRows(page)).toContainText('state');
  await expect(row(page, 'state')).toHaveAttribute('data-active', 'true');

  // With Shift, and with Caps Lock on.
  await page.keyboard.press('Shift+S');
  await page.keyboard.press('Shift+A');
  await expect(selectedRows(page)).toContainText('clk');
  await waves(page).dispatchEvent('keydown', { key: 'CapsLock' });
  await waves(page).dispatchEvent('keydown', { key: 'S' });
  await waves(page).dispatchEvent('keydown', { key: 'CapsLock' });
  await waves(page).dispatchEvent('keydown', { key: 'D' });
  await expect(selectedRows(page)).toContainText('high');
});

test('ends the labels without a change', async ({ page }) => {
  await openFiveRows(page);
  await page.keyboard.press('Home');
  const expectUnchanged = async (): Promise<void> => {
    await expect(labels(page)).toHaveCount(0);
    await expectRows(page, FIVE);
    await expect(selectedRows(page)).toHaveCount(1);
    await expect(row(page, 'data_1')).toHaveAttribute('aria-selected', 'true');
    await expect(readout(page)).not.toContainText('ns');
  };
  await expectUnchanged();
  // None of them fits one of the labels a, s, d, f and g; alone they would act on the waves.
  for (const key of ['Escape', 'Delete', 'k', 'Tab', 'ArrowUp', '1', '/']) {
    await page.keyboard.press('s');
    await expect(labels(page)).toHaveCount(5);
    // Held down, it must not act after the labels are gone.
    await page.keyboard.down(key);
    await page.keyboard.down(key);
    await page.keyboard.up(key);
    await expect(waves(page)).toBeFocused();
    await expectUnchanged();
  }

  await page.keyboard.press('s');
  await expect(labels(page)).toHaveCount(5);
  await page.keyboard.press('ControlOrMeta+a');
  await expectUnchanged();
  await page.keyboard.press('s');
  await expect(labels(page)).toHaveCount(5);
  await page.getByRole('columnheader', { name: 'Name' }).click();
  await expectUnchanged();
  await waves(page).focus();
  await page.keyboard.press('s');
  await expect(labels(page)).toHaveCount(5);
  await searchBox(page).focus();
  await expectUnchanged();

  // Elsewhere it is a letter.
  await page.keyboard.type('s');
  await expect(searchBox(page)).toHaveValue('s');
  await expect(labels(page)).toHaveCount(0);
});

test('labels many rows with two letters, and does not scroll', async ({ page }) => {
  await page.setViewportSize({ width: 1200, height: 1100 });
  await openFile(page);
  await page.getByRole('button', { name: 'Add all signals' }).click();
  await waves(page).focus();
  const scroller = page.locator('.wave-scroller');
  const scrollTop = (): Promise<number> => scroller.evaluate((element) => element.scrollTop);
  await scroller.evaluate((element) => element.scrollTo(0, 250));
  await expect(row(page, 'data_30')).toBeInViewport();

  await page.keyboard.press('s');
  const texts = await labels(page).allTextContents();
  const count = await scroller.evaluate((element) => Math.round((element.clientHeight - 30) / 24));
  expect(Math.abs(texts.length - count)).toBeLessThanOrEqual(1);
  const last = texts[texts.length - 1];
  expect(last).toHaveLength(2);
  const partners = texts.filter((text) => text.startsWith(last[0]));
  await page.keyboard.press(last[0]);
  await expect(labels(page)).toHaveText(partners);
  await expect(labelStatus(page)).toContainText('second letter');
  // Inside a group there is room beside the names.
  const { x, y, width } = (await labels(page).last().boundingBox())!;
  const nameBoxes = await page
    .locator('.wave-signal-name')
    .evaluateAll((names) => names.map((name) => name.getBoundingClientRect().x));
  expect(x + width).toBeLessThanOrEqual(Math.max(...nameBoxes));
  await page.keyboard.press(last[1]);
  await expect(labels(page)).toHaveCount(0);
  await expect(selectedRows(page)).toHaveCount(1);
  expect(Math.abs((await selectedRows(page).boundingBox())!.y - y)).toBeLessThan(8);
  expect(await scrollTop()).toBe(250);

  // Scrolling ends them, also after the first of two letters.
  await page.keyboard.press('s');
  await page.keyboard.press(last[0]);
  await expect(labels(page)).toHaveText(partners);
  await scroller.evaluate((element) => element.scrollTo(0, 300));
  await expect(labels(page)).toHaveCount(0);
  await page.keyboard.press('s');
  await expect(labels(page)).not.toHaveCount(0);
});

test('types an s into the name of a group', async ({ page }) => {
  await openFiveRows(page);
  await page.keyboard.press('g');
  const name = page.getByRole('textbox', { name: 'Name of the group' });
  await name.fill('');
  await page.keyboard.type('sas');
  await expect(name).toHaveValue('sas');
  await expect(labels(page)).toHaveCount(0);
});

const EDGES: Record<string, number> = { sig1: 150, sig2: 350, sig3: 450, sig4: 650, sig5: 850 };

/** Rows sig1 to sig5: signals that go from 0 to 1, each at its own time. */
async function openEdges(page: Page): Promise<void> {
  await openFile(page);
  await post(page, {
    type: 'opened',
    run: 1,
    fileName: 'edges.vcd',
    timescale: { factor: 1, exponent: -9 },
    endTime: END_TIME,
    hierarchy: {
      scopes: [],
      vars: Object.keys(EDGES).map((name, signalId) => ({ name, scope: -1, signalId, width: 1 })),
      enums: [],
    },
  });
  await page.getByRole('button', { name: 'Add all signals' }).click();
  await page.evaluate((times) => {
    const signals = times.map((time, signalId) => ({
      signalId,
      kind: 'binary',
      width: 1,
      times: Float64Array.of(0, time),
      values: Uint8Array.of(0, 1),
    }));
    window.postMessage({ type: 'signals', signals }, '*');
  }, Object.values(EDGES));
  await expect(page.getByText('Loading…')).toHaveCount(0);
}

/** Checks that each signal has its own edge beside its name, and a group header no wave. */
async function expectWavesBeside(page: Page, signals: string[], header: string): Promise<void> {
  const { y, width } = await paneBox(page);
  /** The columns with a vertical line in the color of a signal. */
  const edgesBeside = async (name: string): Promise<number[]> => {
    const box = (await row(page, name).boundingBox())!;
    return page.locator('.wave-pane canvas').evaluate(
      (element, { top, height }) => {
        const canvas = element as HTMLCanvasElement;
        const image = canvas.getContext('2d')!.getImageData(0, top, canvas.width, height);
        const isColored = (x: number, line: number): boolean => {
          const [r, g, b] = image.data.subarray(4 * (line * image.width + x));
          // The background, the selection and the grid are close to gray.
          return Math.max(r, g, b) - Math.min(r, g, b) > 40;
        };
        const lines = [...Array(image.height).keys()];
        return [...Array(image.width).keys()].filter(
          (x) => lines.filter((line) => isColored(x, line)).length > height / 2
        );
      },
      { top: Math.round(box.y - y), height: box.height }
    );
  };
  for (const name of signals) {
    const column = Math.round((EDGES[name] / END_TIME) * width);
    await expect.poll(() => edgesBeside(name), `edge of ${name}`).toEqual([column]);
  }
  await expect.poll(() => edgesBeside(header), `no wave of ${header}`).toEqual([]);
}

test('groups, collapses, ungroups and deletes by keyboard alone', async ({ page }) => {
  await openFiveRows(page);
  await page.keyboard.press('ArrowUp');
  await page.keyboard.press('Shift+ArrowUp');
  await expect(selectedRows(page)).toHaveCount(2);
  await page.keyboard.press('g');
  await page.keyboard.press('Enter');
  await expectRows(page, [CLK, STATE, 'Group 1: 2 signals', HIGH, DATA_0, DATA_1]);

  await page.keyboard.press('ArrowLeft');
  await expectRows(page, [CLK, STATE, 'Group 1: 2 signals', DATA_1]);
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('Enter');
  await expectRows(page, [CLK, STATE, 'Group 1: 2 signals', DATA_1]);
  await page.keyboard.press('Enter');
  await page.keyboard.press('Shift+g');
  await expectRows(page, FIVE);
  await expect(selectedRows(page)).toHaveCount(2);

  // The same by the menu.
  await page.keyboard.press('Shift+F10');
  const menu = page.getByRole('menu', { name: 'Actions for the selected rows' });
  await expect(menu).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page.getByRole('textbox', { name: 'Name of the group' })).toBeFocused();
  await page.keyboard.type('From the menu');
  await page.keyboard.press('Enter');
  await expectRows(page, [CLK, STATE, 'From the menu: 2 signals', HIGH, DATA_0, DATA_1]);
  await page.keyboard.press('ContextMenu');
  await page.keyboard.press('End');
  await page.keyboard.press('Enter');
  await expectRows(page, [CLK, STATE, DATA_1]);
  await expect(waves(page)).toBeFocused();
  await expect(row(page, 'data_1')).toHaveAttribute('aria-selected', 'true');
  await page.keyboard.press('ControlOrMeta+a');
  await page.keyboard.press('Delete');
  await expect(page.getByText('No signals shown')).toBeVisible();
});

test('shows the signals of a selected header as selected, in the names and the waves', async ({
  page,
}) => {
  await openFiveRows(page);
  await row(page, 'state').click();
  await row(page, 'data_0').click(CLICK_SHIFT);
  await page.keyboard.press('g');
  await page.keyboard.press('Enter');
  // The range ends at the first signal of the group; its header covers the other two.
  await row(page, 'clk').click();
  await row(page, 'state').click(CLICK_SHIFT);
  await expect(selectedRows(page)).toHaveCount(5);
  const { y } = await paneBox(page);
  const top = (await row(page, 'clk').boundingBox())!.y - y;
  await expect.poll(() => selectionBand(page)).toEqual({ top, bottom: top + 5 * 24 });
  await row(page, 'high').click(CLICK_CTRL);
  await expect(selectedRows(page)).toHaveCount(3);
  await page.keyboard.press('Delete');
  await expectRows(page, ['Group 1: 1 signal', HIGH, DATA_1]);
});

const scrollRowsTo = (page: Page, end: 'top' | 'bottom'): Promise<void> =>
  page
    .locator('.wave-scroller')
    .evaluate((element, to) => element.scrollTo(0, to === 'top' ? 0 : element.scrollHeight), end);

test('deletes nothing out of view, and once while the key is held', async ({ page }) => {
  await openFile(page);
  await page.getByRole('button', { name: 'Add all signals' }).click();
  const expectRowCount = (count: number): Promise<void> =>
    expect(waves(page)).toHaveAttribute('aria-rowcount', String(count));
  await expectRowCount(ALL_ROWS);
  await waves(page).focus();
  await scrollRowsTo(page, 'bottom');
  await expect(row(page, 'state')).toHaveCount(0);
  await page.keyboard.press('Delete');
  await expect(row(page, 'state')).toBeInViewport();
  await expectRowCount(ALL_ROWS);
  // A second `down` without `up` is an automatic repeat.
  await page.keyboard.down('Delete');
  await page.keyboard.down('Delete');
  await page.keyboard.down('Delete');
  await page.keyboard.up('Delete');
  await expect(row(page, 'state')).toHaveCount(0);
  await expectRowCount(ALL_ROWS - 1);

  // The menu opened by a key belongs to the active row, so it shows that row first.
  await scrollRowsTo(page, 'bottom');
  await expect(row(page, 'high')).toHaveCount(0);
  await page.keyboard.press('Shift+F10');
  await expect(row(page, 'high')).toBeInViewport();
  const box = (await row(page, 'high').boundingBox())!;
  expect((await page.getByRole('menu').boundingBox())!.y).toBeCloseTo(box.y + box.height, 0);
  await page.keyboard.press('End');
  await page.keyboard.press('Enter');
  await expectRowCount(ALL_ROWS - 2);
});

test('stays in place when Ctrl+click takes rows out of a selection', async ({ page }) => {
  await openFile(page);
  await page.getByRole('button', { name: 'Add all signals' }).click();
  await waves(page).focus();
  await page.keyboard.press('ControlOrMeta+a');
  await scrollRowsTo(page, 'bottom');
  await expect(row(page, `data_${FILLERS - 1}`)).toBeVisible();
  for (const offset of [2, 4]) {
    const name = (await rowTexts(page)).at(-offset)!;
    const clicked = page.locator('.wave-row').filter({ hasText: name });
    await clicked.click(CLICK_CTRL);
    await expect(clicked).toHaveAttribute('aria-selected', 'false');
    await expect(clicked).toBeInViewport();
  }
});

test('accepts the name of a group before a button acts', async ({ page }) => {
  await openFiveRows(page);
  const type = async (name: string): Promise<void> => {
    await page.getByRole('textbox', { name: 'Name of the group' }).fill(name);
  };
  await page.keyboard.press('g');
  await type('Zoomed');
  await page.getByRole('button', { name: 'Zoom in (I)' }).click();
  await expect(row(page, 'Zoomed')).toBeVisible();
  await expect(waves(page)).toBeFocused();
  await page.keyboard.press('F2');
  await type('Added');
  await page.getByRole('button', { name: 'Add all signals' }).click();
  await expect(row(page, 'Added')).toBeVisible();
  await row(page, 'Added').click();
  await page.keyboard.press('F2');
  await type('Kept');
  await row(page, 'clk').click(CLICK_CTRL);
  await expect(row(page, 'Kept')).toBeVisible();
  await row(page, 'high').click();
  await page.keyboard.press('g');
  await type('First');
  await page.getByRole('button', { name: 'Ungroup the selected groups (Shift+G)' }).click();
  await expect(row(page, 'First')).toHaveCount(0);
  await expect(row(page, 'Kept')).toBeVisible();
  await row(page, 'high').click();
  await page.keyboard.press('g');
  await type('Again');
  await page.getByRole('button', { name: 'Group the selected signals (G)' }).click();
  await expect(page.getByRole('textbox', { name: 'Name of the group' })).toHaveValue('Again');
  await type('Second');
  await page.keyboard.press('ControlOrMeta+f');
  await expect(searchBox(page)).toBeFocused();
  await expect(row(page, 'Second')).toBeVisible();
});

test('scrolls to the group that F2 renames', async ({ page }) => {
  await openFile(page);
  await page.getByRole('button', { name: 'Add all signals' }).click();
  await waves(page).focus();
  await page.keyboard.press('ControlOrMeta+a');
  await page.keyboard.press('g');
  await page.keyboard.press('Enter');
  await scrollRowsTo(page, 'bottom');
  await expect(row(page, 'Group 1')).toHaveCount(0);
  await page.keyboard.press('F2');
  const name = page.getByRole('textbox', { name: 'Name of the group' });
  await expect(name).toBeInViewport();
  await expect(name).toBeFocused();
});

test('scrolls back to a row that is added again', async ({ page }) => {
  await openFile(page);
  await page.getByRole('button', { name: 'Add all signals' }).click();
  await expect(row(page, 'state')).toHaveAttribute('aria-selected', 'true');
  const scroller = page.locator('.wave-scroller');
  await scroller.evaluate((element) => element.scrollTo(0, element.scrollHeight));
  await expect(row(page, 'state')).toHaveCount(0);
  // Selecting all rows is no reason to scroll.
  await waves(page).focus();
  await page.keyboard.press('ControlOrMeta+a');
  await expect(value(page, 'data_59')).toBeInViewport();
  await expect(row(page, 'state')).toHaveCount(0);
  await searchBox(page).fill('state');
  await page.keyboard.press('Enter');
  await expect(row(page, 'state')).toBeInViewport();
  await scroller.evaluate((element) => element.scrollTo(0, element.scrollHeight));
  await expect(row(page, 'state')).toHaveCount(0);
  await page.keyboard.press('Enter');
  await expect(row(page, 'state')).toBeInViewport();
});

test('keeps editing the name of a group that scrolls out of view', async ({ page }) => {
  await openFile(page);
  await page.getByRole('button', { name: 'Add all signals' }).click();
  await waves(page).focus();
  await page.keyboard.press('ControlOrMeta+a');
  await page.keyboard.press('g');
  await page.keyboard.type('Long');
  const { x, y } = await paneBox(page);
  await page.mouse.move(x + 50, y + 200);
  await page.mouse.wheel(0, 1000);
  await expect(row(page, 'high')).toHaveCount(0);
  await page.keyboard.type(' name');
  await page.keyboard.press('Enter');
  await page.keyboard.press('Enter');
  await page.locator('.wave-scroller').evaluate((element) => element.scrollTo(0, 0));
  await expect(row(page, 'Long name')).toHaveAttribute('aria-expanded', 'false');
});

/** Three modules with the same scope names inside, and a scope with one variable. */
async function openModules(page: Page): Promise<void> {
  await openFile(page);
  const signals = ['tvalid', 'tready', 'tdata'];
  await post(page, {
    type: 'opened',
    run: 1,
    fileName: 'modules.vcd',
    timescale: { factor: 1, exponent: -9 },
    endTime: END_TIME,
    hierarchy: {
      scopes: [
        { name: 'tb', parent: -1 },
        { name: 'u_video', parent: 0 },
        { name: 'u_axis', parent: 1 },
        { name: 'u_audio', parent: 0 },
        { name: 'u_axis', parent: 3 },
        { name: 'u_regs', parent: 0 },
      ],
      vars: [
        { name: 'clk', scope: 0, signalId: 0, width: 1 },
        ...[2, 4, 5].flatMap((scope) =>
          signals.map((name) => ({ name, scope, signalId: 0, width: 1 }))
        ),
      ],
      enums: [],
    },
  });
  await expect(treeItem(page, 'u_video')).toBeVisible();
}

test('groups added signals by their module, under a name that is unique', async ({ page }) => {
  await openModules(page);
  await searchBox(page).fill('tvalid');
  await page.getByRole('button', { name: 'Add all results' }).click();
  // One signal of each scope: no groups.
  await expectRows(page, ['tvalidtb.u_video.u_axis', 'tvalidtb.u_audio.u_axis', 'tvalidtb.u_regs']);
  await waves(page).focus();
  await page.keyboard.press('ControlOrMeta+a');
  await page.keyboard.press('Delete');

  await searchBox(page).fill('');
  await page.getByRole('button', { name: 'Add all signals' }).click();
  const signals = ['tvalid', 'tready', 'tdata'];
  await expectRows(page, [
    'u_video.u_axis: 3 signals',
    ...signals,
    'u_audio.u_axis: 3 signals',
    ...signals,
    'u_regs: 3 signals',
    ...signals,
    'clktb',
  ]);
  await expect(page.getByRole('textbox', { name: 'Name of the group' })).toHaveCount(0);
  await expect(selectedRows(page)).toHaveText([/^tvalid/]);
  await expect(page.getByTitle('tb.u_video.u_axis', { exact: true })).toHaveText('u_video.u_axis');
  await expect(page.getByTitle('tb.u_audio.u_axis.tdata')).toHaveText('tdata');

  // Outside the group of its module a row shows the path again.
  const rest = (await rowTexts(page)).slice(4);
  await row(page, 'tready').click();
  await page.keyboard.press('g');
  await page.keyboard.press('Enter');
  const inside = ['tvalid', 'Group 1: 1 signal', 'tready', 'tdata'];
  await expectRows(page, ['u_video.u_axis: 3 signals', ...inside, ...rest]);
  await row(page, 'u_video.u_axis').click();
  await page.keyboard.press('Shift+g');
  const path = 'tb.u_video.u_axis';
  await expectRows(page, [
    `tvalid${path}`,
    'Group 1: 1 signal',
    `tready${path}`,
    `tdata${path}`,
    ...rest,
  ]);
});

test('shows the channels of a bus interface as groups inside the module', async ({ page }) => {
  await openFile(page);
  const names = ['aclk', 'm_axi_awaddr', 'm_axi_awvalid', 'm_axi_awready'];
  names.push('m_axi_wdata', 'm_axi_wvalid', 'm_axi_wready', 'done');
  await post(page, {
    type: 'opened',
    run: 1,
    fileName: 'axi.vcd',
    timescale: { factor: 1, exponent: -9 },
    endTime: END_TIME,
    hierarchy: {
      scopes: [{ name: 'u_axi4', parent: -1 }],
      vars: names.map((name) => ({ name, scope: 0, signalId: 0, width: 1 })),
      enums: [],
    },
  });
  await treeItem(page, 'u_axi4').dblclick();
  const address = ['m_axi_awaddr', 'm_axi_awvalid', 'm_axi_awready'];
  const data = ['m_axi_wdata', 'm_axi_wvalid', 'm_axi_wready'];
  const all = [
    'u_axi4: 8 signals',
    ...['aclk', 'done'],
    ...['Write address: 3 signals', ...address],
    ...['Write data: 3 signals', ...data],
  ];
  await expectRows(page, all);
  await expect(row(page, 'aclk')).toHaveAttribute('aria-selected', 'true');
  await expect(row(page, 'Write address')).toHaveAttribute('aria-level', '2');
  await expect(row(page, 'm_axi_awaddr')).toHaveAttribute('aria-level', '3');
  /** Left ends of the names, from the left end of the table. */
  const left = async (text: string): Promise<number> =>
    (await waves(page).getByText(text, { exact: true }).boundingBox())!.x -
    (await waves(page).boundingBox())!.x;
  expect(await left('u_axi4')).toBe(24);
  expect(await left('aclk')).toBe(24);
  expect(await left('Write address')).toBe(40);
  expect(await left('m_axi_awaddr')).toBe(40);

  await row(page, 'Write address').click();
  await expect(selectedRows(page)).toHaveCount(4);
  await page.keyboard.press('ArrowLeft');
  await expectRows(page, [...all.slice(0, 4), ...all.slice(7)]);
  await row(page, 'u_axi4').click();
  await expect(selectedRows(page)).toHaveCount(8);
  await page.keyboard.press('Enter');
  await expectRows(page, all.slice(0, 1));
  await page.keyboard.press('Enter');
  await expectRows(page, [...all.slice(0, 4), ...all.slice(7)]);
  await page.keyboard.press('Shift+g');
  await expect(row(page, 'Write address')).toHaveAttribute('aria-level', '1');
  await expect(row(page, 'm_axi_wdata')).toContainText('u_axi4');
});

/** Adds the first match of a search and goes back to the tree. */
async function addSearched(page: Page, query: string): Promise<void> {
  await searchBox(page).fill(query);
  await searchBox(page).press('Enter');
  await searchBox(page).fill('');
}

test('adds to the group of the module while it exists', async ({ page }) => {
  await openFile(page);
  await treeArrow(page, 'u_dut').click();
  await treeItem(page, 'state').click();
  await treeItem(page, 'high').click(CLICK_CTRL);
  await page.keyboard.press('Enter');
  await addSearched(page, 'clk');
  await row(page, 'u_dut').getByText('u_dut').dblclick();
  await page.keyboard.type('Mine');
  await page.keyboard.press('Enter');
  await page.keyboard.press('Enter');
  await expectRows(page, ['Mine: 2 signals', CLK]);
  await treeItem(page, 'data_1').dblclick();
  await expectRows(page, ['Mine: 3 signals', 'state', 'high', 'data_1[15:0]', CLK]);
  await expect(selectedRows(page)).toHaveText([/^data_1/]);
});

test('shows the header and the new rows when signals are added below the others', async ({
  page,
}) => {
  await openFile(page);
  await page.setViewportSize({ width: 1280, height: 400 });
  await addSearched(page, 'clk');
  for (let i = 0; i < 12; i++) {
    await waves(page).press('d');
    await page.keyboard.press('Enter');
  }
  await searchBox(page).fill('data_');
  await page.getByRole('button', { name: 'Add all results' }).click();
  await expect(row(page, 'data_0')).toHaveAttribute('aria-selected', 'true');
  const area = (await page.locator('.wave-scroller').boundingBox())!;
  const header = (await row(page, 'u_dut').boundingBox())!;
  // The header is directly below the column headers; the rows after it fill the rest.
  expect(header.y).toBe(area.y + 30);
});

/** Rows of the canvas, from the top of the pane, with one color from the left to the right. */
const linesInWaves = (page: Page): Promise<number[]> =>
  page.locator('.wave-pane canvas').evaluate((element) => {
    const canvas = element as HTMLCanvasElement;
    const image = canvas.getContext('2d')!.getImageData(0, 0, canvas.width, canvas.height);
    const pixels = new Uint32Array(image.data.buffer);
    const background = pixels[pixels.length - 1];
    const lines: number[] = [];
    // Below the ruler.
    for (let y = 30; y < image.height; y++) {
      const line = pixels.subarray(y * image.width, (y + 1) * image.width);
      if (line[0] !== background && line.every((color) => color === line[0])) {
        lines.push(y);
      }
    }
    return lines;
  });

test('inserts dividers between rows and inside a group', async ({ page }) => {
  await openFile(page);
  await treeArrow(page, 'u_dut').click();
  await treeItem(page, 'state').click();
  await treeItem(page, 'data_0').click(CLICK_SHIFT);
  await page.keyboard.press('Enter');
  await addSearched(page, 'clk');
  await page.evaluate(postSignals, END_TIME);
  const name = page.getByRole('textbox', { name: 'Name of the divider' });

  // Unnamed, above a signal outside the group.
  await row(page, 'clk').click();
  await page.keyboard.press('d');
  await expect(name).toBeFocused();
  await expect(name).toHaveValue('');
  await page.keyboard.press('Enter');
  await expect(waves(page)).toBeFocused();
  const rows = (first: string, inside: string[]): string[] => [
    ...(first ? [first] : []),
    'u_dut: 3 signals',
    ...inside,
    '',
    CLK,
  ];
  await expectRows(page, rows('', ['state', 'high', 'data_0[15:0]']));

  // The letters of the keys are typed into the name.
  await row(page, 'high').click();
  await page.getByRole('button', { name: 'Insert a divider above the active row (D)' }).click();
  await page.keyboard.type('read d and g');
  await page.keyboard.press('Enter');
  await expectRows(page, rows('', ['state', 'read d and g', 'high', 'data_0[15:0]']));
  const divider = page.getByRole('row', { name: 'Divider read d and g' });
  await expect(divider).toHaveAttribute('aria-level', '2');

  // Above the header it stands outside; this time from the menu.
  await row(page, 'u_dut').click({ button: 'right' });
  await page.getByRole('menuitem', { name: 'Insert divider' }).click();
  await page.keyboard.type('top');
  await page.keyboard.press('Enter');
  await expectRows(page, rows('top', ['state', 'read d and g', 'high', 'data_0[15:0]']));
  await expect(page.getByRole('row', { name: 'Divider top' })).toHaveAttribute('aria-level', '1');

  // The line goes on in the waves at the same height. The active row would have another color.
  await row(page, 'state').click();
  const { y } = await paneBox(page);
  const middles = await page
    .locator('.wave-divider-line')
    .evaluateAll((lines) => lines.map((line) => line.getBoundingClientRect().top));
  expect(middles).toHaveLength(3);
  // Rows with a change or a constant level in one color are not lines of dividers.
  await expect
    .poll(async () => {
      const lines = await linesInWaves(page);
      return middles.filter((middle) => !lines.includes(middle - y));
    })
    .toEqual([]);

  // Rename by a double-click, then by the menu; an empty name is accepted.
  await divider.dblclick();
  await name.fill('other');
  await page.keyboard.press('Escape');
  await expect(divider).toBeVisible();
  await divider.click({ button: 'right' });
  await page.getByRole('menuitem', { name: 'Rename' }).click();
  await name.fill('');
  await page.keyboard.press('Enter');
  await expectRows(page, rows('top', ['state', '', 'high', 'data_0[15:0]']));

  // The keys of an active divider: no jump, no value, and the arrows pan.
  await page.keyboard.press('1');
  await expect(cursorTime(page, 1)).toHaveText('500 ns');
  await page.keyboard.press('Tab');
  await expect(cursorTime(page, 1)).toHaveText('500 ns');
  await page.keyboard.press('i');
  const before = await thumbBox(page);
  await page.keyboard.press('ArrowRight');
  await expect.poll(async () => (await thumbBox(page)).left).toBeGreaterThan(before.left + 10);
  await expect(page.getByRole('button', { name: 'Group the selected signals (G)' })).toBeDisabled();
  await expect(page.getByLabel('Radix of the selected signals')).toBeDisabled();

  await page.keyboard.press('Delete');
  await expectRows(page, rows('top', ['state', 'high', 'data_0[15:0]']));
  await row(page, 'u_dut').click();
  await expect(selectedRows(page)).toHaveCount(4);
  await page.keyboard.press('Delete');
  await expectRows(page, ['top', '', CLK]);
});

test('types a d in the search box, and inserts a divider into an empty list', async ({ page }) => {
  await openFile(page);
  await searchBox(page).focus();
  await page.keyboard.type('d');
  await expect(searchBox(page)).toHaveValue('d');
  await expect(page.locator('.wave-row')).toHaveCount(0);
  await waves(page).focus();
  await page.keyboard.press('d');
  await page.keyboard.press('Escape');
  await expectRows(page, ['']);
});

const undoButton = (page: Page): Locator => page.getByRole('button', { name: 'Undo (Ctrl+Z)' });
const redoButton = (page: Page): Locator => page.getByRole('button', { name: 'Redo (Ctrl+Y)' });

test('takes back the removal of rows and does it again', async ({ page }) => {
  await openFiveRows(page);
  await page.keyboard.press('i');
  await row(page, 'state').click();
  await row(page, 'data_0').click(CLICK_CTRL);
  // Away from the rows, which show a pointer over them.
  await page.mouse.move(5, 5);
  const waveImage = (): Promise<string> =>
    page.locator('.wave-pane canvas').evaluate(async (canvas) => {
      await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
      return (canvas as HTMLCanvasElement).toDataURL();
    });
  const before = await waveImage();
  const rest = [CLK, HIGH, DATA_1];
  await page.keyboard.press('Delete');
  await expectRows(page, rest);
  expect(await waveImage()).not.toBe(before);

  await page.keyboard.press('ControlOrMeta+z');
  await expectRows(page, FIVE);
  await expect(selectedRows(page)).toHaveCount(2);
  await expect(row(page, 'state')).toHaveAttribute('aria-selected', 'true');
  await expect(row(page, 'data_0')).toHaveAttribute('data-active', 'true');
  expect(await waveImage()).toBe(before);

  await page.keyboard.press('ControlOrMeta+y');
  await expectRows(page, rest);
  await page.keyboard.press('ControlOrMeta+z');
  await expectRows(page, FIVE);
  await page.keyboard.press('ControlOrMeta+Shift+Z');
  await expectRows(page, rest);
  await expect(waves(page)).toBeFocused();
});

test('scrolls to a row that comes back out of view', async ({ page }) => {
  await openFile(page);
  await page.getByRole('button', { name: 'Add all signals' }).click();
  const scroller = page.locator('.wave-scroller');
  await scroller.evaluate((element) => element.scrollTo(0, element.scrollHeight));
  await row(page, 'data_55').click();
  await page.keyboard.press('Delete');
  await scroller.evaluate((element) => element.scrollTo(0, 0));
  await expect(row(page, 'data_1')).toBeInViewport();
  await page.keyboard.press('ControlOrMeta+z');
  await expect(row(page, 'data_55')).toBeInViewport();
  await expect(row(page, 'data_55')).toHaveAttribute('aria-selected', 'true');
});

test('undoes with the focus anywhere, which stays there, and again while the key is held', async ({
  page,
}) => {
  await openFiveRows(page);
  const tree = page.getByRole('tree');
  await tree.focus();
  await page.keyboard.down('ControlOrMeta');
  await page.keyboard.down('z');
  await expectRows(page, FIVE.slice(0, 4));
  await page.keyboard.down('z');
  await page.keyboard.up('z');
  await page.keyboard.up('ControlOrMeta');
  await expectRows(page, FIVE.slice(0, 3));
  await expect(tree).toBeFocused();

  const button = page.getByRole('button', { name: 'Zoom in (I)' });
  await button.focus();
  await page.keyboard.press('ControlOrMeta+y');
  await expectRows(page, FIVE.slice(0, 4));
  await expect(button).toBeFocused();
  // Without a focus.
  await button.evaluate((element) => element.blur());
  await page.keyboard.press('ControlOrMeta+y');
  await expectRows(page, FIVE);
});

/** The key of the system for text inputs. */
const REDO_TYPING = process.platform === 'darwin' ? 'Meta+Shift+Z' : 'Control+y';

test('undoes typing in a text input only there', async ({ page }) => {
  // The page that VS Code puts around a webview does this, before any script of the webview.
  await page.addInitScript(() => {
    window.addEventListener('keydown', (event) => {
      if ((event.ctrlKey || event.metaKey) && ['z', 'y'].includes(event.key.toLowerCase())) {
        event.preventDefault();
      }
    });
  });
  await openFiveRows(page);
  const search = searchBox(page);
  const name = page.getByRole('textbox', { name: 'Name of the group' });
  const pressOften = async (key: string): Promise<void> => {
    for (let i = 0; i < 5; i++) {
      await page.keyboard.press(key);
    }
  };
  await search.focus();
  await page.keyboard.type('dut');
  await pressOften('ControlOrMeta+z');
  await expect(search).toHaveValue('');
  await pressOften(REDO_TYPING);
  await expect(search).toHaveValue('dut');
  await pressOften('ControlOrMeta+z');
  await pressOften('ControlOrMeta+Shift+Z');
  await expect(search).toHaveValue('dut');
  await expectRows(page, FIVE);

  // With nothing typed in the name, the last typing of the page is that of the search.
  await row(page, 'high').click();
  await page.keyboard.press('g');
  const expectNaming = async (text: string): Promise<void> => {
    await expect(name).toHaveValue(text);
    await expect(name).toBeFocused();
    await expect(search).toHaveValue('dut');
  };
  await pressOften('ControlOrMeta+z');
  await expectNaming('Group 1');
  await page.keyboard.type('Bus');
  await pressOften('ControlOrMeta+z');
  await expectNaming('Group 1');
  await pressOften(REDO_TYPING);
  await expectNaming('Bus');
  await page.keyboard.press('Enter');
  const named = [CLK, STATE, 'Bus: 1 signal', HIGH, DATA_0, DATA_1];
  await expectRows(page, named);

  // The other way round: the name is gone, and the search has its own typing.
  await search.focus();
  await pressOften('ControlOrMeta+z');
  await expect(search).toHaveValue('');
  await expect(search).toBeFocused();
  await waves(page).focus();
  await page.keyboard.press('F2');
  await pressOften(REDO_TYPING);
  await expect(name).toHaveValue('Bus');
  await expect(name).toBeFocused();
  await expect(search).toHaveValue('');
  await page.keyboard.press('Escape');
  await search.focus();
  await pressOften(REDO_TYPING);
  await expect(search).toHaveValue('dut');
  await expectRows(page, named);
});

test('never changes the search text with an undo of the rows', async ({ page }) => {
  await openFiveRows(page);
  await searchBox(page).focus();
  await page.keyboard.type('dut');
  await waves(page).focus();
  // More often than there are steps.
  for (let i = 0; i < 7; i++) {
    await page.keyboard.press('ControlOrMeta+z');
  }
  await expectRows(page, []);
  await expect(searchBox(page)).toHaveValue('dut');
  for (let i = 0; i < 7; i++) {
    await page.keyboard.press('ControlOrMeta+y');
  }
  await expectRows(page, FIVE);
  await expect(searchBox(page)).toHaveValue('dut');
});

test('has buttons for undo and redo, which accept a name first', async ({ page }) => {
  await openFile(page);
  await expect(undoButton(page)).toBeDisabled();
  await expect(redoButton(page)).toBeDisabled();
  await addSignals(page, ['clk', 'state']);
  await expect(undoButton(page)).toBeEnabled();
  await undoButton(page).click();
  await expectRows(page, [CLK]);
  await expect(redoButton(page)).toBeEnabled();
  await undoButton(page).click();
  await expect(undoButton(page)).toBeDisabled();
  await redoButton(page).click();
  await redoButton(page).click();
  await expect(redoButton(page)).toBeDisabled();
  await expectRows(page, [CLK, STATE]);

  await waves(page).focus();
  await page.keyboard.press('g');
  await page.keyboard.type('Bus');
  await undoButton(page).click();
  await expect(page.getByRole('textbox', { name: 'Name of the group' })).toHaveCount(0);
  await expectRows(page, [CLK, STATE]);
  await redoButton(page).click();
  await expectRows(page, [CLK, 'Bus: 1 signal', STATE]);

  // A later name is a step of its own.
  await page.keyboard.press('F2');
  await page.keyboard.type('Late');
  await undoButton(page).click();
  await expectRows(page, [CLK, 'Bus: 1 signal', STATE]);
  await redoButton(page).click();
  await expectRows(page, [CLK, 'Late: 1 signal', STATE]);
});

test('undoes nothing while a menu is open', async ({ page }) => {
  await openFiveRows(page);
  await searchBox(page).focus();
  await page.keyboard.type('dut');
  const menu = page.getByRole('menu');
  for (const target of [row(page, 'high'), page.getByRole('treeitem').first()]) {
    await target.click({ button: 'right' });
    await expect(menu).toBeFocused();
    await page.keyboard.press('ControlOrMeta+z');
    await page.keyboard.press('ControlOrMeta+y');
    await page.keyboard.press('ControlOrMeta+z');
    await expect(menu).toBeFocused();
    await expectRows(page, FIVE);
    await expect(searchBox(page)).toHaveValue('dut');
    await page.keyboard.press('Escape');
  }
});

test('ends the labels of the rows with an undo', async ({ page }) => {
  await openFiveRows(page);
  await page.keyboard.press('s');
  await expect(labels(page)).toHaveCount(5);
  await page.keyboard.press('ControlOrMeta+z');
  await expect(labels(page)).toHaveCount(0);
  await expectRows(page, FIVE.slice(0, 4));
  await page.keyboard.press('s');
  await expect(labels(page)).toHaveCount(4);
  await redoButton(page).click();
  await expect(labels(page)).toHaveCount(0);
  await expectRows(page, FIVE);
});

test('has room for all tools in a narrow editor', async ({ page }) => {
  await page.setViewportSize({ width: 720, height: 600 });
  await openFiveRows(page);
  const radix = (await page.getByLabel('Radix of the selected signals').boundingBox())!;
  expect(radix.x + radix.width).toBeLessThanOrEqual(720 - 8);
  await expect(undoButton(page)).toBeInViewport({ ratio: 1 });
  const reload = (await page.getByRole('button', { name: 'Reload (Ctrl+Shift+R)' }).boundingBox())!;
  expect(reload.x + reload.width).toBeLessThanOrEqual(720 - 8);
});

test('sets the radix of a selection, and says when it is mixed', async ({ page }) => {
  await openFiveRows(page);
  const radix = page.getByLabel('Radix of the selected signals');
  await radix.selectOption('unsigned');
  await row(page, 'data_0').click(CLICK_SHIFT);
  await expect(radix.locator('option:checked')).toHaveText('Mixed');
  await radix.selectOption('unsigned');
  await expect(radix).toHaveValue('unsigned');
  await waves(page).focus();
  await page.keyboard.press('2');
  await expect(cursorTime(page, 2)).toHaveText('500 ns');
  await page.mouse.click(await xOfTime(page, 150), (await paneBox(page)).y + 300);
  await expect(value(page, 'data_0')).toHaveText('43981');
  await expect(value(page, 'data_1')).toHaveText('43981');
});

test('keeps the selection when a cursor is placed on one of its rows', async ({ page }) => {
  await openFiveRows(page);
  await row(page, 'state').click(CLICK_SHIFT);
  await expect(selectedRows(page)).toHaveCount(4);
  const { x, y } = await paneBox(page);
  const rowY = (await row(page, 'high').boundingBox())!.y - y;
  await page.mouse.click(x + 100, y + rowY + 5);
  await expect(selectedRows(page)).toHaveCount(4);
  await expect(row(page, 'high')).toHaveAttribute('data-active', 'true');
  await page.mouse.click(x + 100, y + 35);
  await expect(selectedRows(page)).toHaveCount(1);
});

const slider = (page: Page): Locator => page.getByRole('scrollbar', { name: 'Visible time range' });
const thumb = (page: Page): Locator => slider(page).locator('.wave-slider-thumb');
const line1 = (page: Page): Locator => page.locator('.wave-cursor[data-cursor="1"]');

/** Left end and width of the thumb, from the left end of the waves. */
async function thumbBox(page: Page): Promise<{ left: number; width: number }> {
  const { x } = await paneBox(page);
  const box = (await thumb(page).boundingBox())!;
  return { left: box.x - x, width: box.width };
}

async function expectThumb(page: Page, left: number, width: number): Promise<void> {
  await expect
    .poll(async () => {
      const box = await thumbBox(page);
      return Math.max(Math.abs(box.left - left), Math.abs(box.width - width));
    })
    .toBeLessThan(0.6);
}

/** Five rows, cursor 1 at 500 ns in the center, and the middle quarter of the file visible. */
async function openZoomed(page: Page): Promise<{ x: number; y: number; width: number }> {
  await openFiveRows(page);
  await page.keyboard.press('1');
  await expect(cursorTime(page, 1)).toHaveText('500 ns');
  await page.keyboard.press('i');
  await page.keyboard.press('i');
  const pane = await paneBox(page);
  await expectThumb(page, 0.375 * pane.width, 0.25 * pane.width);
  return pane;
}

test('drags the thumb to both ends of the file', async ({ page }) => {
  await openFiveRows(page);
  const { x, width } = await paneBox(page);
  await expectThumb(page, 0, width);
  const track = (await slider(page).boundingBox())!;
  expect([track.x, track.width]).toEqual([x, width]);
  // The whole file is visible, so there is nothing to drag.
  const y = track.y + track.height / 2;
  await page.mouse.move(x + 50, y);
  await page.mouse.down();
  await page.mouse.move(x + 200, y);
  await page.mouse.up();
  await expectThumb(page, 0, width);

  await waves(page).focus();
  await page.keyboard.press('i');
  await page.keyboard.press('i');
  await expectThumb(page, 0.375 * width, 0.25 * width);
  await page.mouse.move(x + width / 2, y);
  await page.mouse.down();
  await page.mouse.move(x + width / 2 + 100, y - 200);
  await expectThumb(page, 0.375 * width + 100, 0.25 * width);
  await page.mouse.move(x + 2 * width, y);
  await expectThumb(page, 0.75 * width, 0.25 * width);
  await expect(slider(page)).toHaveAttribute('aria-valuenow', '100');
  // Moving back pans only when the pointer is on the grabbed point again.
  await page.mouse.move(x + 0.9 * width, y);
  await expectThumb(page, 0.75 * width, 0.25 * width);
  await page.mouse.move(x + 0.8 * width, y);
  await expectThumb(page, 0.675 * width, 0.25 * width);
  await page.mouse.move(5, y);
  await expectThumb(page, 0, 0.25 * width);
  await expect(slider(page)).toHaveAttribute('aria-valuenow', '0');
  await page.mouse.up();
  await page.mouse.move(x + 0.8 * width, y);
  await expectThumb(page, 0, 0.25 * width);
  await expect(waves(page)).toBeFocused();
});

test('centers the range at a press beside the thumb and goes on as a drag', async ({ page }) => {
  const { x, width } = await openZoomed(page);
  const y = (await slider(page).boundingBox())!.y + 5;
  await page.mouse.move(x + 0.2 * width, y);
  await page.mouse.down();
  await expectThumb(page, 0.075 * width, 0.25 * width);
  await page.mouse.move(x + 0.3 * width, y);
  await expectThumb(page, 0.175 * width, 0.25 * width);
  await page.mouse.up();
  // The range starts at 175 ns, so 200 ns is a tenth into it.
  await page.keyboard.press('Shift+Tab');
  await expect(cursorTime(page, 1)).toHaveText('300 ns');
  await expectLineAt(line1(page), x + 0.5 * width);
});

test('moves the thumb with zoom, edge jumps, Home, End and the full range', async ({ page }) => {
  const { width } = await openZoomed(page);
  await page.keyboard.press('End');
  await expectThumb(page, 0.75 * width, 0.25 * width);
  await page.keyboard.press('Home');
  await expectThumb(page, 0, 0.25 * width);
  // data_1 changes at 300 ns, before the cursor and outside the visible range.
  await page.keyboard.press('Shift+Tab');
  await expectThumb(page, 0.175 * width, 0.25 * width);
  await page.keyboard.press('ArrowRight');
  await expectThumb(page, 0.2 * width, 0.25 * width);
  await page.keyboard.press('o');
  await expect.poll(async () => (await thumbBox(page)).width).toBeCloseTo(0.5 * width, 0);
  // Zoomed in as far as possible: 10 steps of 1000 are narrower than the narrowest thumb.
  for (let i = 0; i < 8; i++) {
    await page.keyboard.press('i');
  }
  await page.keyboard.press('End');
  await expectThumb(page, width - 24, 24);
  await page.keyboard.press('a');
  await expectThumb(page, 0, width);
  await page.setViewportSize({ width: 1000, height: 720 });
  const narrower = (await paneBox(page)).width;
  expect(narrower).toBeLessThan(width);
  await expectThumb(page, 0, narrower);
});

test('keeps the slider in place, as wide as the waves, while the rows scroll', async ({ page }) => {
  await openFile(page);
  await page.getByRole('button', { name: 'Add all signals' }).click();
  await expect(waves(page)).toHaveAttribute('aria-rowcount', String(ALL_ROWS));
  const before = (await slider(page).boundingBox())!;
  const pane = (await page.locator('.wave-pane').boundingBox())!;
  expect([before.x, before.width]).toEqual([pane.x, pane.width]);
  expect(before.y).toBe(pane.y + pane.height);
  await scrollRowsTo(page, 'bottom');
  await expect(value(page, 'data_59')).toBeInViewport({ ratio: 1 });
  expect(await slider(page).boundingBox()).toEqual(before);
  await page.getByRole('separator', { name: 'Resize the name column' }).focus();
  await page.keyboard.press('ArrowRight');
  await expect
    .poll(async () => {
      const [track, column] = [await slider(page).boundingBox(), await paneBox(page)];
      return [track!.x - column.x, track!.width - column.width, column.x - pane.x];
    })
    .toEqual([0, 0, 16]);
});

test('grabs the waves with the middle button', async ({ page }) => {
  await page.addInitScript(() => {
    const events: [string, boolean][] = [];
    Object.assign(window, { __middle: events });
    for (const type of ['mousedown', 'mouseup']) {
      window.addEventListener(type, (event) => events.push([type, event.defaultPrevented]));
    }
  });
  const { x, y, width } = await openZoomed(page);
  await searchBox(page).focus();
  const center = x + width / 2;
  await expectLineAt(line1(page), center);
  await page.mouse.move(center, y + 100);
  await page.mouse.down({ button: 'middle' });
  await expect(waves(page)).toBeFocused();
  await expect(page.locator('.wave-pane')).toHaveCSS('cursor', 'grabbing');
  // Many small moves: the time under the pointer stays there, without drift.
  await page.mouse.move(center + 83, y + 130, { steps: 40 });
  await expectLineAt(line1(page), center + 83);
  // Outside the waves, then beyond the start of the file and back.
  await page.mouse.move(center - 150, y - 60);
  await expectLineAt(line1(page), center - 150);
  await page.mouse.move(center + 5 * width, y + 100);
  await expectThumb(page, 0, 0.25 * width);
  await page.mouse.move(center + 1.6 * width, y + 100);
  await expectThumb(page, 0, 0.25 * width);
  await page.mouse.move(center - 20, y - 60);
  await expectLineAt(line1(page), center - 20);
  await page.mouse.up({ button: 'middle' });
  await expect(page.locator('.wave-pane')).not.toHaveCSS('cursor', 'grabbing');
  await page.mouse.move(center + 100, y + 100);
  await expectLineAt(line1(page), center - 20);

  // The ruler can be grabbed too.
  await page.mouse.move(center, y + 10);
  await page.mouse.down({ button: 'middle' });
  await page.mouse.move(center + 20, y + 10);
  await page.mouse.up({ button: 'middle' });
  await expectLineAt(line1(page), center);

  await expect(cursorTime(page, 1)).toHaveText('500 ns');
  await expect(cursorTime(page, 2)).toHaveText('Shift+click in the waves');
  await expect(row(page, 'data_1')).toHaveAttribute('aria-selected', 'true');
  await expect(selectedRows(page)).toHaveCount(1);
  // A prevented default starts no automatic scrolling, and no paste on Linux.
  const events = await page.evaluate(() => (window as unknown as { __middle: unknown }).__middle);
  expect(events).toEqual([
    ['mousedown', true],
    ['mouseup', true],
    ['mousedown', true],
    ['mouseup', true],
  ]);
});

test('keeps drags with two buttons apart', async ({ page }) => {
  const { x, y, width } = await openZoomed(page);
  const center = x + width / 2;
  const expectRangeUnchanged = () => expectThumb(page, 0.375 * width, 0.25 * width);
  // The middle button during a cursor drag, held longer than the primary one.
  await page.mouse.move(center, y + 300);
  await page.mouse.down();
  await page.mouse.move(center + 40, y + 300);
  await page.mouse.down({ button: 'middle' });
  await page.mouse.move(center + 60, y + 300);
  await expectLineAt(line1(page), center + 60);
  await page.mouse.up();
  await page.mouse.move(center + 90, y + 300);
  await page.mouse.up({ button: 'middle' });
  await expectRangeUnchanged();
  await expectLineAt(line1(page), center + 60);

  // The primary button during a middle drag, held longer.
  const time = await cursorTime(page, 1).textContent();
  await page.mouse.move(center, y + 300);
  await page.mouse.down({ button: 'middle' });
  await page.mouse.move(center + 20, y + 300);
  await page.mouse.down();
  await page.mouse.move(center + 40, y + 300);
  await expectLineAt(line1(page), center + 100);
  await page.mouse.up({ button: 'middle' });
  await page.mouse.move(center + 70, y + 300);
  await page.mouse.up();
  await expectLineAt(line1(page), center + 100);
  await expect(cursorTime(page, 1)).toHaveText(time!);
});

test('goes on from the new range when the wheel zooms during a middle drag', async ({ page }) => {
  const { x, y, width } = await openZoomed(page);
  const center = x + width / 2;
  await page.mouse.move(center, y + 100);
  await page.mouse.down({ button: 'middle' });
  await page.mouse.move(center + 50, y + 100);
  await page.keyboard.down('Control');
  await page.mouse.wheel(0, -100);
  await page.mouse.wheel(0, -100);
  await page.keyboard.up('Control');
  await expect.poll(async () => (await thumbBox(page)).width).toBeCloseTo(width / 8, 0);
  await expectLineAt(line1(page), center + 50);
  await page.mouse.move(center - 30, y + 100);
  await expectLineAt(line1(page), center - 30);
  await page.mouse.up({ button: 'middle' });
});

test('pans with the wheel over the ruler and the slider', async ({ page }) => {
  const { x, y, width } = await openZoomed(page);
  await page.mouse.move(x + 100, y + 10);
  await page.mouse.wheel(0, 40);
  await expectLineAt(line1(page), x + width / 2 - 40);
  await page.mouse.move(x + 100, (await slider(page).boundingBox())!.y + 5);
  await page.mouse.wheel(0, -100);
  await expectLineAt(line1(page), x + width / 2 + 60);
  // Zooming there keeps the active cursor in place, not the time above the pointer.
  await page.keyboard.down('Control');
  await page.mouse.wheel(0, -100);
  await page.keyboard.up('Control');
  await expect.poll(async () => (await thumbBox(page)).width).toBeLessThan(0.2 * width);
  await expectLineAt(line1(page), x + width / 2 + 60);
});

test('never lets VS Code open its own context menu', async ({ page }) => {
  await page.addInitScript(() => {
    const allowed: string[] = [];
    Object.assign(window, { __allowed: allowed, __menus: 0 });
    document.addEventListener('DOMContentLoaded', () => {
      // After the scripts of the page. Capturing also sees events that something stops later.
      window.addEventListener(
        'contextmenu',
        (event) => {
          (window as unknown as { __menus: number }).__menus++;
          if (!event.defaultPrevented) {
            allowed.push((event.target as Element).className);
          }
        },
        true
      );
    });
  });
  let count = 0;
  const rightClick = async (target: Locator): Promise<void> => {
    await target.click({ button: 'right' });
    count++;
    const result = await page.evaluate(() => {
      const w = window as unknown as { __allowed: string[]; __menus: number };
      return [w.__menus, w.__allowed];
    });
    expect(result).toEqual([count, []]);
  };
  await page.goto(harness);
  await rightClick(page.getByText('Opening waveform'));
  await post(page, { type: 'error', message: 'broken' });
  await rightClick(page.getByRole('alert'));

  count = 0;
  await openFiveRows(page);
  await row(page, 'high').click();
  await page.keyboard.press('g');
  await rightClick(page.getByRole('textbox', { name: 'Name of the group' }));
  await expect(page.getByRole('textbox', { name: 'Name of the group' })).toBeFocused();
  await page.keyboard.press('Enter');
  const menu = page.getByRole('menu');
  for (const target of [
    searchBox(page),
    page.getByRole('toolbar'),
    slider(page),
    readout(page),
    page.getByRole('columnheader', { name: 'Name' }),
    page.getByRole('separator').first(),
  ]) {
    await rightClick(target);
    await expect(menu).toHaveCount(0);
  }
  for (const target of [
    row(page, 'Group 1'),
    row(page, 'high'),
    page.locator('.wave-pane'),
    treeItem(page, 'tb'),
  ]) {
    await rightClick(target);
    await expect(menu).toBeVisible();
    await rightClick(menu.getByRole('menuitem').first());
    await expect(menu).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(menu).toHaveCount(0);
  }
});

test('has no serious accessibility violations', async ({ page }) => {
  const expectNone = async (): Promise<void> => {
    const { violations } = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa']).analyze();
    expect(
      violations
        .filter(({ impact }) => impact === 'serious' || impact === 'critical')
        .map(({ id, nodes }) => [id, nodes.map(({ html }) => html)])
    ).toEqual([]);
  };
  await openFiveRows(page);
  await page.keyboard.press('Tab');
  await expectNone();
  await page.keyboard.press('i');
  await expect(slider(page)).not.toHaveAttribute('data-full');
  await expectNone();
  await page.keyboard.press('Shift+ArrowUp');
  await page.keyboard.press('g');
  await expectNone();
  await page.keyboard.press('Enter');
  await row(page, 'high').click();
  await page.keyboard.press('g');
  await page.keyboard.press('Enter');
  await page.keyboard.press('Enter');
  await page.keyboard.press('d');
  await expectNone();
  await page.keyboard.press('Enter');
  await page.keyboard.press('Shift+F10');
  await expect(page.getByRole('menu')).toBeVisible();
  await expectNone();
  await page.keyboard.press('Escape');
  await waves(page).focus();
  await page.keyboard.press('s');
  await expect(labels(page)).not.toHaveCount(0);
  await expectNone();
  await searchBox(page).fill('dt5');
  await expect(page.getByText('These are similar')).toBeVisible();
  await expectNone();
  await searchBox(page).fill('');
  await treeItem(page, 'tb').click({ button: 'right' });
  await expect(page.getByRole('menu')).toBeVisible();
  await expectNone();
});

test.describe('packet formats on streams', () => {
  const PORTS: [name: string, width: number][] = [
    ['s_tdata', 16],
    ['s_tvalid', 1],
    ['s_tready', 1],
    ['s_tlast', 1],
    ['s_tuser', 1],
  ];
  const DATA = 's_tdata[15:0]';
  const BITS = { type: 'uint', description: '' };
  const fieldOf = (name: string, lsb: number, width: number, more = {}): object => ({
    ...BITS,
    name,
    path: name,
    lsb,
    width,
    ...more,
  });
  const LENGTH = fieldOf('length', 8, 8, { description: 'Beats that follow' });

  /** A header beat with a length, then beats with a signed value and a pair. */
  const formatWith = (...header: object[]): object => ({
    name: 'samples',
    description: '',
    dataWidth: 16,
    busTypes: [],
    extends: [],
    beats: [
      {
        name: 'header',
        description: '',
        count: 1,
        signals: { data: header, TUSER: [fieldOf('first', 0, 1, { type: 'bool' })] },
      },
      {
        name: 'body',
        description: '',
        count: { field: 'length', perBeat: 1, add: 0 },
        signals: {
          data: [
            fieldOf('level', 0, 8, { type: 'int', scale: 0.1, unit: 'V' }),
            fieldOf('nibble', 8, 4, { array: { count: 2, stride: 4 } }),
            fieldOf('gap', 7, 1, { type: 'reserved' }),
          ],
        },
      },
    ],
  });
  const FORMAT = formatWith(LENGTH);

  /** u_a and u_b have the same stream; u_c has two clocks. */
  async function openStreams(page: Page): Promise<void> {
    const modules = [['aclk'], ['aclk'], ['s_aclk', 'aclk']];
    const vars = modules.flatMap((clocks, module) => [
      ...clocks.map((name) => ({ name, scope: module + 1, signalId: 0, width: 1 })),
      ...PORTS.map(([name, width], port) => ({
        name,
        scope: module + 1,
        signalId: 1 + 10 * module + port,
        width,
        ...(width > 1 && { range: `[${width - 1}:0]` }),
      })),
    ]);
    // The two clocks of u_c are two signals.
    vars.filter(({ name }) => name === 's_aclk').forEach((clock) => (clock.signalId = 99));
    await page.goto(harness);
    await expect.poll(() => sentMessages(page)).toEqual([{ type: 'ready' }]);
    await post(page, {
      type: 'opened',
      run: 1,
      fileName: 'streams.vcd',
      timescale: { factor: 1, exponent: -9 },
      endTime: END_TIME,
      hierarchy: {
        scopes: [
          { name: 'tb', parent: -1 },
          ...['u_a', 'u_b', 'u_c'].map((name) => ({ name, parent: 0 })),
        ],
        vars,
        enums: [],
      },
    });
    await expect(page.getByRole('tree', { name: 'Signals' })).toBeVisible();
  }

  const sendFormat = (page: Page, id: number, resolved = FORMAT, more = {}): Promise<void> =>
    post(page, {
      type: 'packetFormats',
      formats: [
        {
          stream: 0,
          format: { id, file: 'pkt/samples.pkt.yml', resolved, reason: { ipFile: 'dut.ip.yml' } },
          ...more,
        },
      ],
    });

  type Beat = [
    start: number,
    end: number,
    section: number,
    position: number,
    flags: number,
    data: number,
  ];
  /** A frame with two values, one that ends early, and one with a beat too many. */
  const BEATS: Beat[] = [
    [100, 200, 0, 0, 0, 0x0200],
    [200, 300, 1, 0, 0, 0x2105],
    [300, 400, 1, 1, 1, 0x43fd],
    [500, 600, 0, 0, 3, 0x0100],
    [700, 750, 0, 0, 0, 0x0000],
    [750, 800, -1, 0, 1, 0x0007],
  ];
  /** Runs in the page: typed arrays do not survive the trip through Playwright. */
  const sendBeats = (page: Page, formatId: number, beats = BEATS, stream = 0): Promise<void> =>
    page.evaluate(
      ({ id, rows, index }) => {
        const column = (at: number): number[] => rows.map((each) => each[at]);
        const values = Uint8Array.from(column(5).flatMap((word) => [word >> 8, word & 255]));
        const user = Uint8Array.from(rows, (_, i) => (i === 0 ? 1 : 0));
        window.postMessage(
          {
            type: 'packets',
            stream: index,
            formatId: id,
            beats: {
              starts: Float64Array.from(column(0)),
              ends: Float64Array.from(column(1)),
              sections: Int16Array.from(column(2)),
              positions: Uint32Array.from(column(3)),
              flags: Uint8Array.from(column(4)),
              ports: {
                tdata: { kind: 'binary', width: 16, values },
                tuser: { kind: 'binary', width: 1, values: user },
              },
            },
          },
          '*'
        );
      },
      { id: formatId, rows: beats, index: stream }
    );

  /** The rows as "level name = value", without the column headers. */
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
  const packetRow = (page: Page): Locator => row(page, 'samples');
  const clickAt = async (page: Page, name: string, time: number): Promise<void> => {
    const box = (await row(page, name).boundingBox())!;
    await page.mouse.click(await xOfTime(page, time), box.y + box.height / 2);
  };

  /** Adds the data of u_a, whose format and beats are there. */
  async function showPackets(page: Page): Promise<void> {
    await openStreams(page);
    await sendFormat(page, 1);
    await searchBox(page).fill('u_a.s_tdata');
    await page.keyboard.press('Enter');
    await expect(packetRow(page)).toBeVisible();
    await sendBeats(page, 1);
    await waves(page).focus();
  }

  test('shows the fields of a stream when its data is added', async ({ page }) => {
    await openStreams(page);
    expect((await sentMessages(page)).slice(1)).toEqual([
      {
        type: 'streams',
        run: 1,
        streams: ['u_a', 'u_b', 'u_c'].map((name) => ({
          scope: `tb.${name}`,
          prefix: 's',
          bus: 'axi_stream',
          dataWidth: 16,
        })),
      },
    ]);
    await sendFormat(page, 1);
    // The beats of a stream that is not shown are not needed.
    await page.waitForTimeout(100);
    expect(await sentMessages(page)).toHaveLength(2);

    await searchBox(page).fill('u_a.s_tdata');
    await page.keyboard.press('Enter');
    await expect(packetRow(page)).toBeVisible();
    expect(await shownRows(page)).toEqual([
      `1 ${DATA}`,
      '2 samples',
      '2 length',
      '2 first',
      '2 level',
      '2 nibble',
    ]);
    await expect(value(page, 'samples')).toHaveText('Loading…');
    const loads = async () =>
      (await sentMessages(page)).filter(({ type }) => type === 'loadPackets');
    await expect.poll(loads).toEqual([
      {
        type: 'loadPackets',
        run: 1,
        stream: 0,
        signals: { clock: 0, valid: 2, ready: 3, last: 4, ports: { tdata: 1, tuser: 5 } },
      },
    ]);

    await sendBeats(page, 1);
    await clickAt(page, 'samples', 350);
    await expect(value(page, 'samples')).toHaveText('body 2');
    await expect(value(page, 'level')).toHaveText('-0.3 V');
    await expect(value(page, 'nibble')).toHaveText('3, 4');
    // A field holds its value during other sections and while no beat is offered.
    await expect(value(page, 'length')).toHaveText('2');
    await clickAt(page, 'samples', 150);
    await expect(value(page, 'length')).toHaveText('2');
    await expect(value(page, 'first')).toHaveText('true');
    await expect(value(page, 'level')).toHaveText('');
    await clickAt(page, 'samples', 450);
    await expect(value(page, 'samples')).toHaveText('');
    await expect(value(page, 'level')).toHaveText('-0.3 V');
    await clickAt(page, 'samples', 990);
    await expect(value(page, 'level')).toHaveText('-0.3 V');
    await expect(value(page, 'length')).toHaveText('0');
    expect(await loads()).toHaveLength(1);
  });

  test('marks damaged frames', async ({ page }) => {
    await showPackets(page);
    await clickAt(page, 'samples', 550);
    await expect(value(page, 'samples')).toHaveText('header (truncated)');
    await expect(value(page, 'samples')).toHaveAttribute('data-state', 'unknown');
    await clickAt(page, 'samples', 775);
    await expect(value(page, 'samples')).toHaveText('trailing');
  });

  test('draws a field without gaps, with its text in view', async ({ page }) => {
    await showPackets(page);
    /** Whether something is drawn in a row between two offsets from the left end of the waves. */
    const hasInk = async (name: string, from: number, to: number): Promise<boolean> => {
      const { y, height } = (await row(page, name).boundingBox())!;
      return page.locator('.wave-pane canvas').evaluate(
        (element, area) => {
          const canvas = element as HTMLCanvasElement;
          const top = area.middle - canvas.getBoundingClientRect().top;
          const { data } = canvas
            .getContext('2d')!
            .getImageData(area.from, top - area.half, area.to - area.from, 2 * area.half);
          // Text and outlines are brighter than the background and the fill of a box.
          return data.some((level, at) => at % 4 === 1 && level > 110);
        },
        { middle: y + height / 2, half: height / 2 - 1, from, to }
      );
    };
    const offsetOf = async (time: number): Promise<number> =>
      (await xOfTime(page, time)) - (await paneBox(page)).x;
    const [from, to] = [await offsetOf(420), await offsetOf(480)];
    await expect.poll(() => hasInk('level', from, to)).toBe(true);
    expect(await hasInk('samples', from, to)).toBe(false);
    expect(await hasInk('level', 5, await offsetOf(190))).toBe(false);

    // Around the cursor, so that the box starts left of the view: the text is all inside it.
    await clickAt(page, 'level', 600);
    for (let i = 0; i < 3; i++) {
      await page.keyboard.press('c');
    }
    const isTextAtLeft = async (): Promise<boolean> => {
      const { y, height } = (await row(page, 'level').boundingBox())!;
      return page.locator('.wave-pane canvas').evaluate(
        (element, middle) => {
          const canvas = element as HTMLCanvasElement;
          const top = middle - canvas.getBoundingClientRect().top - 3;
          const { data } = canvas.getContext('2d')!.getImageData(4, top, 40, 6);
          return data.some((level, at) => at % 4 === 1 && level > 110);
        },
        y + height / 2
      );
    };
    await expect.poll(isTextAtLeft).toBe(true);
  });

  test('jumps from beat to beat of the packets, and from change to change of a field', async ({
    page,
  }) => {
    await showPackets(page);
    const times = async (name: string, count: number): Promise<string[]> => {
      await clickAt(page, name, 20);
      const seen: string[] = [];
      for (let i = 0; i < count; i++) {
        await page.keyboard.press('l');
        await page.waitForTimeout(40);
        seen.push((await cursorTime(page, 1).textContent())!);
      }
      return seen;
    };
    // The ends of the beats at 400, 600 and 800 ns are no stops.
    expect(await times('samples', 6)).toEqual(
      [100, 200, 300, 500, 700, 750].map((time) => `${time} ns`)
    );
    expect(await times('level', 3)).toEqual(['200 ns', '300 ns', '300 ns']);
    // At 700 ns the value stays, also after the damaged frame.
    expect(await times('first', 3)).toEqual(['100 ns', '500 ns', '500 ns']);
    await clickAt(page, 'level', 20);
    await page.keyboard.press('l');
    await page.keyboard.press('l');
    await expect(cursorTime(page, 1)).toHaveText('300 ns');
    await page.keyboard.press('h');
    await expect(cursorTime(page, 1)).toHaveText('200 ns');
    // A field has no edges.
    await page.keyboard.press('r');
    await expect(cursorTime(page, 1)).toHaveText('200 ns');
  });

  test('collapses the data and expands a field', async ({ page }) => {
    await showPackets(page);
    await row(page, 'nibble').click();
    await page.keyboard.press('Enter');
    await expect(row(page, 'nibble')).toHaveAttribute('aria-expanded', 'true');
    expect((await shownRows(page)).slice(-3)).toEqual(['2 nibble', '3 [0]', '3 [1]']);
    await clickAt(page, '[1]', 250);
    await expect(value(page, '[1]')).toHaveText('2');

    await row(page, DATA).locator('.codicon-chevron-down').click();
    expect(await shownRows(page)).toEqual([`1 ${DATA}`]);
    await expect(row(page, DATA)).toHaveAttribute('aria-selected', 'true');
    await page.keyboard.press('Enter');
    expect(await shownRows(page)).toHaveLength(8);
    await page.keyboard.press('Delete');
    expect(await shownRows(page)).toEqual([]);
  });

  test('shows the bits of a field in the radix that is chosen', async ({ page }) => {
    await showPackets(page);
    const radix = page.getByLabel('Radix of the selected signals');
    await row(page, DATA).click();
    await expect(radix.getByRole('option', { name: 'Packet format' })).toHaveCount(0);
    await clickAt(page, 'level', 350);
    await expect(radix).toHaveValue('format');
    await radix.selectOption('hex');
    await expect(value(page, 'level')).toHaveText('fd');
    await radix.selectOption('format');
    await expect(value(page, 'level')).toHaveText('-0.3 V');
  });

  test('asks for a format with P and in the menus of the stream and its group', async ({
    page,
  }) => {
    await showPackets(page);
    const picks = async () =>
      (await sentMessages(page)).filter(({ type }) => type.startsWith('pick'));
    const pick = { type: 'pickPacketFormat', run: 1, stream: 0, alike: [1, 2] };
    await row(page, 'level').click();
    await page.keyboard.press('p');
    await expect.poll(picks).toEqual([pick]);

    await row(page, DATA).click({ button: 'right' });
    await page.getByRole('menuitem', { name: 'Packet format...' }).click();
    await expect.poll(picks).toHaveLength(2);

    await searchBox(page).fill('');
    await page.getByRole('treeitem', { name: 'u_b' }).dblclick();
    await row(page, 'u_b').click({ button: 'right' });
    await page.getByRole('menuitem', { name: 'Packet format...' }).click();
    await expect
      .poll(picks)
      .toEqual([pick, pick, { type: 'pickPacketFormat', run: 1, stream: 1, alike: [0, 2] }]);

    await page.locator('.wave-row').filter({ hasText: 'aclk' }).first().click();
    await page.keyboard.press('p');
    await page.keyboard.press('Shift+F10');
    await expect(page.getByRole('menuitem', { name: 'Remove' })).toBeVisible();
    await expect(page.getByRole('menuitem', { name: 'Packet format...' })).toHaveCount(0);
    expect(await picks()).toHaveLength(3);
  });

  test('lets the user pick one of several clocks', async ({ page }) => {
    await openStreams(page);
    await searchBox(page).fill('u_c.s_tdata');
    await page.keyboard.press('Enter');
    await post(page, {
      type: 'packetFormats',
      formats: [
        { stream: 2, format: { id: 5, file: 'a.pkt.yml', resolved: FORMAT, reason: 'chosen' } },
      ],
    });
    await expect(value(page, 'samples')).toHaveText('No clock, press P to pick it');
    await waves(page).focus();
    await page.keyboard.press('p');
    const last = async () => (await sentMessages(page)).at(-1);
    await expect.poll(last).toEqual({
      type: 'pickClock',
      run: 1,
      stream: 2,
      candidates: ['tb.u_c.s_aclk', 'tb.u_c.aclk'],
    });
    await post(page, { type: 'clockPicked', stream: 2, clock: 'tb.u_c.s_aclk' });
    await expect
      .poll(last)
      .toMatchObject({ type: 'loadPackets', run: 1, stream: 2, signals: { clock: 99 } });
    // Now the key is for the format again, and the menu for another clock.
    await page.keyboard.press('p');
    await expect.poll(last).toMatchObject({ type: 'pickPacketFormat', stream: 2 });
    await page.keyboard.press('Shift+F10');
    await page.getByRole('menuitem', { name: 'Clock of the stream...' }).click();
    await expect.poll(last).toMatchObject({ type: 'pickClock', run: 1, stream: 2 });
  });

  test('shows an error beside the last good state', async ({ page }) => {
    await showPackets(page);
    await expect(row(page, 'samples').getByRole('gridcell').first()).toHaveAttribute(
      'title',
      'Format samples\nFile pkt/samples.pkt.yml\nNamed by dut.ip.yml'
    );
    await clickAt(page, 'samples', 150);
    await sendFormat(page, 1, FORMAT, { error: 'BITS: line 7' });
    await expect(row(page, 'samples')).toContainText('BITS: line 7');
    await expect(value(page, 'length')).toHaveText('2');
    await sendFormat(page, 1);
    await expect(row(page, 'samples')).not.toContainText('BITS: line 7');
    await post(page, { type: 'packetFormats', formats: [{ stream: 0, error: 'No such file' }] });
    expect(await shownRows(page)).toEqual([`1 ${DATA}`, '2 Packet format']);
    await expect(value(page, 'Packet format')).toHaveText('No such file');
    await post(page, { type: 'packetFormats', formats: [{ stream: 0 }] });
    await expect.poll(() => shownRows(page)).toEqual([`1 ${DATA}`]);
  });

  test('takes over a changed format and drops an answer for the old one', async ({ page }) => {
    await showPackets(page);
    await clickAt(page, 'first', 150);
    await expect(value(page, 'length')).toHaveText('2');
    await sendFormat(page, 2, formatWith(LENGTH, fieldOf('kind', 0, 4)));
    await expect(row(page, 'kind')).toBeVisible();
    expect((await shownRows(page)).slice(1, 5)).toEqual([
      '2 samples',
      '2 length',
      '2 kind',
      '2 first',
    ]);
    await expect(row(page, 'first')).toHaveAttribute('data-active', 'true');
    await sendBeats(page, 1);
    await page.waitForTimeout(100);
    await expect(value(page, 'length')).toHaveText('Loading…');
    await sendBeats(page, 2, [[100, 200, 0, 0, 0, 0x0709]]);
    await expect(value(page, 'length')).toHaveText('7');
    await expect(value(page, 'kind')).toHaveText('9');
    await expect(value(page, 'level')).toHaveText('No beats');
  });

  test('keeps the rows in view in place, and ends the labels', async ({ page }) => {
    await page.setViewportSize({ width: 1100, height: 330 });
    await openStreams(page);
    await page.getByRole('button', { name: 'Add all signals' }).click();
    await waves(page).focus();
    const scroller = page.locator('.wave-scroller');
    await scroller.evaluate((element) => element.scrollTo(0, 24 * 7 + 6));
    await page.waitForTimeout(50);
    const inView = row(page, 'u_b');
    const { y } = (await inView.boundingBox())!;
    await page.keyboard.press('s');
    await expect(page.locator('.wave-label').first()).toBeVisible();
    await sendFormat(page, 1);
    await expect(page.locator('.wave-label')).toHaveCount(0);
    await expect(waves(page)).toHaveAttribute('aria-rowcount', '28');
    expect((await inView.boundingBox())!.y).toBe(y);
    await post(page, { type: 'packetFormats', formats: [{ stream: 0 }] });
    await expect(waves(page)).toHaveAttribute('aria-rowcount', '23');
    expect((await inView.boundingBox())!.y).toBe(y);
  });

  test('has no serious accessibility violations', async ({ page }) => {
    await showPackets(page);
    await sendFormat(page, 1, FORMAT, { error: 'BITS: line 7' });
    await clickAt(page, 'samples', 550);
    const { violations } = await new AxeBuilder({ page }).analyze();
    const serious = violations.filter(
      ({ impact }) => impact === 'serious' || impact === 'critical'
    );
    expect(serious.map(({ id, nodes }) => [id, nodes.map(({ html }) => html)])).toEqual([]);
  });
});
