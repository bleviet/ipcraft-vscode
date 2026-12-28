/** Waves with the colors of their clocks: the switch, the clock bar, and choosing another clock. */

import { expect, test, type Locator, type Page } from '@playwright/test';
import type { WaveHierarchy } from '../../shared/messages/waveform';
import type { LayoutRow } from '../../shared/waveLayout';
import { named, selected } from './waveformDragPage';
import { inkOf, openTheme } from './waveformInk';
import {
  design,
  harness,
  openRun,
  post,
  sendFormat,
  sent,
  sentOf,
  seriousViolations,
  STREAM,
  WAVE_THEMES,
  waves,
} from './waveformPage';

/** What the host finds: the variables of the clocks, and what it says by signal. */
interface Host {
  clocks: number[];
  domains: Record<number, object>;
  isIncomplete?: true;
}
const sure = (clock: number): object => ({
  ...{ kind: 'sure', clock, edge: 'rising', hits: 98, changes: 100 },
});

/** Answers the page as the host does, from now on with this. */
const serve = (page: Page, host: Host & { isOn?: boolean }): Promise<void> =>
  page.evaluate((next) => {
    const w = window as unknown as { __host?: typeof next };
    const isServed = w.__host !== undefined;
    w.__host = next;
    if (isServed) {
      return;
    }
    let isOn = next.isOn === true;
    window.addEventListener('vscode-post-message', (event) => {
      const { type, signalIds } = (event as CustomEvent).detail as {
        type: string;
        signalIds: number[];
      };
      if (type === 'toggleClockDomains') {
        isOn = !isOn;
        window.postMessage({ type: 'clockDomainsShown', isOn }, '*');
      } else if (type === 'loadClockDomains') {
        const { clocks, domains, isIncomplete } = w.__host!;
        const answer = {
          type: 'clockDomains',
          clocks: clocks.map((varIndex) => ({ varIndex, period: 8 })),
          domains: signalIds.map((signalId) => ({ signalId, kind: 'none', ...domains[signalId] })),
          isIncomplete,
        };
        window.postMessage(answer, '*');
      }
    });
  }, host);

const DESIGN = design(
  ['a', ['aclk', 'data_x', 'en']],
  ['b', ['bclk', 'data_y', 'rdy']],
  ['c', ['odd', 'still', 'maybe']]
);
const HOST: Host = {
  clocks: [0, 3],
  domains: {
    ...{ 0: { kind: 'clock', clock: 0 }, 1: sure(0), 2: sure(0) },
    ...{ 3: { kind: 'clock', clock: 1 }, 4: sure(1), 5: sure(1) },
    ...{ 6: { kind: 'mixed' }, 7: { kind: 'constant' } },
    8: { kind: 'unsure', clock: 1, edge: 'rising', hits: 1, changes: 1 },
  },
};
const ROWS: LayoutRow[] = [
  ...['tb.a.aclk', 'tb.a.data_x[7:0]', 'tb.b.data_y[7:0]', 'tb.b.rdy', 'tb.c.odd'],
  ...['tb.c.still', 'tb.c.maybe', 'tb.a.en'],
].map((signal) => ({ signal }));

/** Every signal has a known value at first, x from 300 to 500, z up to 700, and is known again. */
const sendWaves = ({ vars }: WaveHierarchy, page: Page): Promise<void> =>
  page.evaluate(
    (widths) => {
      const signals = widths.map((width, signalId) => ({
        ...{ signalId, kind: 'logic', width, times: Float64Array.of(0, 300, 500, 700) },
        values: Uint8Array.from(
          ['1', 'x', 'z', '0'].flatMap((bit) => Array<number>(width).fill(bit.charCodeAt(0)))
        ),
      }));
      window.postMessage({ type: 'signals', signals }, '*');
    },
    vars.map(({ width }) => width)
  );

interface Opening {
  layout?: LayoutRow[];
  host?: Host;
  hierarchy?: WaveHierarchy;
  theme?: string;
  /** The host remembers that the colors were on. */
  isOn?: boolean;
}

async function open(page: Page, opening: Opening = {}): Promise<void> {
  const { layout = ROWS, host = HOST, hierarchy = DESIGN, theme = 'dark', isOn } = opening;
  await page.goto(harness);
  await serve(page, { ...host, isOn });
  await openRun(page, 1, hierarchy, { layout, ...(isOn && { clockDomainsShown: true }) });
  await openTheme(page, theme);
  await sendWaves(hierarchy, page);
  await expect(page.getByText('Loading')).toHaveCount(0);
  await waves(page).focus();
}

const toggle = (page: Page): Locator =>
  page.getByRole('button', { name: 'Colors by clock domain (Shift+C)' });
const clockBar = (page: Page): Locator => page.getByRole('group', { name: 'Clocks' });
const clock = (page: Page, name: string): Locator =>
  clockBar(page).getByRole('button', { name: `${name} 125 MHz`, exact: true });
const more = (page: Page): Locator => clockBar(page).getByRole('button', { name: /more$/ });
/** The clocks in the bar with their colors. */
const legend = (page: Page): Promise<string[]> =>
  clockBar(page)
    .locator('.wave-clock:not(.wave-clock-more)')
    .evaluateAll((buttons) =>
      buttons.map((each) => {
        const name = each.querySelector('.wave-clock-name')!.textContent;
        return `${name} ${each.querySelector('.wave-swatch')!.getAttribute('data-color')}`;
      })
    );
const item = (page: Page, name: string): Locator => page.getByRole('menuitem', { name });
const choice = (page: Page, name: string): Locator =>
  page.getByRole('menuitemradio', { name: `${name} 125 MHz`, exact: true });
const automatic = (page: Page): Locator => page.getByRole('menuitemradio', { name: 'Automatic' });
const activeInMenu = (page: Page): Promise<string | null | undefined> =>
  page
    .getByRole('menu')
    .evaluate(
      (menu) =>
        document
          .getElementById(menu.getAttribute('aria-activedescendant')!)
          ?.querySelector('.wave-menu-label')?.textContent
    );
const canvasImage = (page: Page): Promise<string> =>
  page.locator('.wave-pane canvas').evaluate((each) => (each as HTMLCanvasElement).toDataURL());
const INKS = ['scalar', 'lane', 'color-blue', 'color-orange', 'color-gray', 'unknown', 'high-z'];
const expectInk = (page: Page, name: string, ...inks: string[]): Promise<void> =>
  expect
    .poll(() => inkOf(page, name, ...INKS).then((found) => found.sort()))
    .toEqual([...inks, 'unknown', 'high-z'].sort());

test('switches on by the button and off by Shift+C, back to the same picture', async ({ page }) => {
  await open(page);
  await expectInk(page, 'en', 'scalar');
  await expectInk(page, 'data_x[7:0]', 'lane');
  const before = await canvasImage(page);
  const title = named(page, 'en').locator('.wave-name-cell');
  await expect(title).toHaveAttribute('title', 'tb.a.en');
  await expect(toggle(page)).toHaveAttribute('aria-pressed', 'false');
  await expect(clockBar(page)).toHaveCount(0);
  expect(await sentOf(page, 'loadClockDomains')).toEqual([]);

  await toggle(page).click();
  await expect(toggle(page)).toHaveAttribute('aria-pressed', 'true');
  await expect(waves(page)).toBeFocused();
  // X and Z stay as they are.
  await expectInk(page, 'aclk', 'color-blue');
  await expectInk(page, 'data_x[7:0]', 'color-blue');
  await expectInk(page, 'en', 'color-blue');
  await expectInk(page, 'data_y[7:0]', 'color-orange');
  for (const name of ['odd', 'still', 'maybe']) {
    await expectInk(page, name, 'color-gray');
  }
  expect(await legend(page)).toEqual(['aclk blue', 'bclk orange']);
  await expect(title).toHaveAttribute(
    'title',
    'tb.a.en\nClock: aclk, 125 MHz, 98% of changes on its rising edges'
  );

  await page.keyboard.press('Shift+C');
  await expect(clockBar(page)).toHaveCount(0);
  await expectInk(page, 'en', 'scalar');
  await expect.poll(() => canvasImage(page)).toBe(before);
  await expect(title).toHaveAttribute('title', 'tb.a.en');
  await page.keyboard.press('Shift+C');
  await expect(clockBar(page)).toBeVisible();
  // The answers are still there.
  expect(await sentOf(page, 'loadClockDomains')).toHaveLength(1);
  expect(await sentOf(page, 'toggleClockDomains')).toHaveLength(3);

  // C still zooms, also with Caps Lock.
  await expect.poll(() => canvasImage(page)).not.toBe(before);
  const colored = await canvasImage(page);
  await page.keyboard.press('C');
  await expect(clockBar(page)).toBeVisible();
  await expect.poll(() => canvasImage(page)).not.toBe(colored);
});

test('is on from the start when the host says so', async ({ page }) => {
  await open(page, { isOn: true });
  await expect(toggle(page)).toHaveAttribute('aria-pressed', 'true');
  await expectInk(page, 'rdy', 'color-orange');
});

test('asks for the waves in view before their clocks', async ({ page }) => {
  await open(page, { isOn: true });
  await expect(clockBar(page)).toBeVisible();
  await openRun(page, 2, DESIGN, { clockDomainsShown: true });
  await expect.poll(() => sentOf(page, 'loadClockDomains')).toHaveLength(2);
  const requests = (await sent(page)).filter(({ type }) => /^load/.test(type));
  expect(requests.map((request) => [request.type, 'run' in request && request.run])).toEqual([
    ...[1, 2].flatMap((run) => [
      ['loadSignals', run],
      ['loadClockDomains', run],
    ]),
  ]);
});

test('is off again after two presses before the host answers', async ({ page }) => {
  await open(page);
  await page.evaluate(() => {
    for (let press = 0; press < 2; press++) {
      const init = { key: 'C', shiftKey: true, bubbles: true, cancelable: true };
      document.activeElement!.dispatchEvent(new KeyboardEvent('keydown', init));
    }
  });
  await expect.poll(() => sentOf(page, 'toggleClockDomains')).toHaveLength(2);
  await expect(toggle(page)).toHaveAttribute('aria-pressed', 'false');
  await toggle(page).click();
  await expect(toggle(page)).toHaveAttribute('aria-pressed', 'true');
});

test('leaves the colors that the user has given', async ({ page }) => {
  await open(page, { layout: [{ signal: 'tb.a.en', color: 'orange' }, ...ROWS.slice(0, 7)] });
  await toggle(page).click();
  await expectInk(page, 'aclk', 'color-blue');
  await expectInk(page, 'en', 'color-orange');
  // Without its own color it has that of its clock.
  await named(page, 'en').click({ button: 'right' });
  await item(page, 'Clear color').click();
  await expectInk(page, 'en', 'color-blue');
});

test('selects the rows of a clock, and says what the active row has', async ({ page }) => {
  await open(page, { isOn: true });
  const text = clockBar(page).locator('.wave-clock-active');
  await expect(text).toHaveText('Clock: aclk, 125 MHz, this signal');
  await expect(clock(page, 'aclk')).toHaveAttribute('aria-current', 'true');
  await clock(page, 'bclk').click();
  expect(await selected(page)).toEqual(['data_y[7:0]', 'rdy']);
  await expect(named(page, 'data_y[7:0]')).toHaveAttribute('data-active', 'true');
  await expect(waves(page)).toBeFocused();
  await expect(clock(page, 'bclk')).toHaveAttribute('aria-current', 'true');
  await expect(clock(page, 'aclk')).not.toHaveAttribute('aria-current');
  await clock(page, 'aclk').click();
  expect(await selected(page)).toEqual(['aclk', 'data_x[7:0]', 'en']);
  await named(page, 'maybe').click();
  await expect(text).toHaveText('Clock: unclear, only 1 change to judge by');
  await expect(clockBar(page).locator('[aria-current]')).toHaveCount(0);
  await expect(page.getByRole('button', { name: /^Undo/ })).toBeDisabled();
});

test('brings the first row of a clock into view', async ({ page }) => {
  await page.setViewportSize({ width: 1100, height: 260 });
  await open(page, { isOn: true });
  await named(page, 'aclk').click();
  await page.locator('.wave-scroller').evaluate((each) => each.scrollTo(0, 9999));
  await clock(page, 'aclk').click();
  await expect(named(page, 'aclk')).toBeInViewport();
});

test('takes another clock from the user by mouse, saves it and undoes it', async ({ page }) => {
  await open(page, { isOn: true });
  await named(page, 'maybe').click();
  await named(page, 'odd').click({ modifiers: ['ControlOrMeta'] });
  await named(page, 'odd').click({ button: 'right' });
  await item(page, 'Clock domain...').click();
  const menu = page.getByRole('menu', { name: 'Clock of the selected signals' });
  await expect(menu).toBeVisible();
  await expect(automatic(page)).toHaveAttribute('aria-checked', 'true');
  await expect(choice(page, 'bclk')).toHaveAttribute('aria-checked', 'false');
  await expect(choice(page, 'bclk').locator('.wave-swatch')).toHaveAttribute(
    'data-color',
    'orange'
  );
  await choice(page, 'bclk').click();
  await expect(menu).toHaveCount(0);
  await expect(waves(page)).toBeFocused();
  await expectInk(page, 'odd', 'color-orange');
  await expectInk(page, 'maybe', 'color-orange');
  await expect(named(page, 'odd').locator('.wave-name-cell')).toHaveAttribute(
    'title',
    'tb.c.odd\nClock: bclk, 125 MHz, chosen by you'
  );
  await clock(page, 'bclk').click();
  expect(await selected(page)).toEqual(['data_y[7:0]', 'rdy', 'odd', 'maybe']);
  await page.keyboard.press('ControlOrMeta+s');
  await expect
    .poll(() => sentOf(page, 'saveLayout'))
    .toMatchObject([
      {
        rows: ROWS.map((each) =>
          /odd|maybe/.test(JSON.stringify(each)) ? { ...each, clock: 'tb.b.bclk' } : each
        ),
      },
    ]);
  await page.keyboard.press('ControlOrMeta+z');
  await expectInk(page, 'odd', 'color-gray');
  await expectInk(page, 'maybe', 'color-gray');
  await expect(page.getByRole('button', { name: /^Undo/ })).toBeDisabled();
});

test('takes another clock by keyboard, found by its first letters', async ({ page }) => {
  await open(page, { isOn: true, layout: [{ signal: 'tb.a.en', clock: 'tb.gone' }, ...ROWS] });
  await expectInk(page, 'en', 'color-blue');
  await page.keyboard.press('Shift+F10');
  // A space can belong to the name, else it selects.
  await page.keyboard.type('clock dom ');
  expect(await activeInMenu(page)).toBe('Automatic');
  await page.keyboard.type('bc');
  expect(await activeInMenu(page)).toBe('bclk');
  await page.keyboard.press('Space');
  await expect(waves(page)).toBeFocused();
  await expectInk(page, 'en', 'color-orange');

  await page.keyboard.press('Shift+F10');
  await item(page, 'Clock domain...').click();
  await expect(choice(page, 'bclk')).toHaveAttribute('aria-checked', 'true');
  expect(await activeInMenu(page)).toBe('bclk');
  // Another key between two letters starts a new word.
  await page.keyboard.press('b');
  await page.keyboard.press('Home');
  await page.keyboard.press('a');
  expect(await activeInMenu(page)).toBe('aclk');
  await page.keyboard.press('Home');
  await page.keyboard.press('Enter');
  await expectInk(page, 'en', 'color-blue');
  await page.keyboard.press('ControlOrMeta+s');
  await expect
    .poll(() => sentOf(page, 'saveLayout'))
    .toMatchObject([{ rows: [{ signal: 'tb.a.en' }, ...ROWS.slice(0, 7)] }]);
  const [{ rows }] = (await sentOf(page, 'saveLayout')) as unknown as { rows: object[] }[];
  expect(rows[0]).not.toHaveProperty('clock');

  await page.keyboard.press('Shift+F10');
  await item(page, 'Clock domain...').click();
  await page.keyboard.press('Escape');
  await expect(waves(page)).toBeFocused();
});

test('offers no clocks while it is off, without any, or for a divider', async ({ page }) => {
  await open(page, { layout: [{ divider: 'D' }, ...ROWS] });
  const entry = item(page, 'Clock domain...');
  await named(page, 'en').click({ button: 'right' });
  await expect(page.getByRole('menu')).toBeVisible();
  await expect(entry).toHaveCount(0);
  await page.keyboard.press('Escape');
  await toggle(page).click();
  await expect(clockBar(page)).toBeVisible();
  await page.getByRole('row', { name: 'Divider D' }).click({ button: 'right' });
  await expect(entry).toHaveAttribute('aria-disabled', 'true');
  await page.keyboard.press('Escape');

  await open(page, { host: { clocks: [], domains: {} }, isOn: true });
  await expect(clockBar(page).getByRole('status')).toHaveText('No clock found');
  await expect(clockBar(page)).toHaveText('No clock found');
  await expectInk(page, 'en', 'scalar');
  await expect(named(page, 'en').locator('.wave-name-cell')).toHaveAttribute('title', 'tb.a.en');
  await named(page, 'en').click({ button: 'right' });
  await expect(page.getByRole('menu')).toBeVisible();
  await expect(entry).toHaveCount(0);
});

test('colors the rows of a packet format as the data of the stream', async ({ page }) => {
  const hierarchy = design(['s', STREAM], ['b', ['bclk']]);
  await open(page, {
    ...{ hierarchy, isOn: true },
    host: { clocks: [0, 5], domains: { 1: sure(0) } },
    layout: [{ signal: 'tb.s.s_tdata[7:0]' }],
  });
  await sendFormat(page, 1);
  await expect(named(page, 'low')).toHaveAttribute('data-color', 'blue');
  await expect(named(page, 'block')).toHaveAttribute('data-color', 'blue');
  await clock(page, 'aclk').click();
  expect(await selected(page)).toEqual(['s_tdata[7:0]', 'block', 'low', 'high']);
  await named(page, 's_tdata[7:0]').click({ button: 'right' });
  await item(page, 'Clock domain...').click();
  await choice(page, 'bclk').click();
  await expect(named(page, 'low').locator('.wave-name-cell')).toHaveAttribute(
    'title',
    /Clock: bclk, 125 MHz, chosen by you$/
  );
  expect(await legend(page)).toEqual(['bclk orange']);
});

test('asks again after a reload, and keeps the colors', async ({ page }) => {
  await open(page, { isOn: true });
  await expect.poll(() => legend(page)).toEqual(['aclk blue', 'bclk orange']);
  // The rows of the first clock go, so only the second one needs a color in the next run.
  for (const name of ['aclk', 'data_x[7:0]', 'en']) {
    await named(page, name).click();
    await page.keyboard.press('Delete');
  }
  await expect.poll(() => legend(page)).toEqual(['bclk orange']);
  const next = design(['new', ['n']], ['b', ['bclk', 'data_y', 'rdy']]);
  await serve(page, { clocks: [1], domains: { 2: sure(0), 3: sure(0) } });
  await openRun(page, 2, next, { clockDomainsShown: true });
  await expect.poll(() => legend(page)).toEqual(['bclk orange']);
  expect(await sentOf(page, 'loadClockDomains')).toMatchObject([{ run: 1 }, { run: 2 }]);
  await expect(named(page, 'rdy')).toHaveAttribute('data-color', 'orange');
});

test('gives the focus back to the waves when the bar goes', async ({ page }) => {
  await open(page, { isOn: true });
  await clock(page, 'bclk').focus();
  await page.keyboard.press('Enter');
  expect(await selected(page)).toEqual(['data_y[7:0]', 'rdy']);
  await expect(clock(page, 'bclk')).toBeFocused();
  await post(page, { type: 'clockDomainsShown', isOn: false });
  await expect(clockBar(page)).toHaveCount(0);
  await expect(waves(page)).toBeFocused();
});

test('gives the focus back when a menu of the bar goes with its button', async ({ page }) => {
  const names = ['aclk', 'bclk', 'cclk', 'dclk', 'eclk', 'fclk'];
  const hierarchy = design(['m', names]);
  const domains = Object.fromEntries(names.map((_, at) => [at, { kind: 'clock', clock: at }]));
  await open(page, {
    ...{ hierarchy, isOn: true, host: { clocks: [...names.keys()], domains } },
    layout: names.map((name) => ({ signal: `tb.m.${name}` })),
  });
  await more(page).focus();
  await page.keyboard.press('Enter');
  await expect(page.getByRole('menu', { name: 'Other clocks' })).toBeFocused();
  await serve(page, { clocks: [0], domains: {} });
  await openRun(page, 2, hierarchy, { clockDomainsShown: true });
  await expect(page.getByRole('menu')).toHaveCount(0);
  await expect(more(page)).toHaveCount(0);
  await expect(waves(page)).toBeFocused();
});

test('says what it cannot show', async ({ page }) => {
  await open(page, { isOn: true, host: { ...HOST, isIncomplete: true } });
  const notice = clockBar(page).getByRole('status');
  await expect(notice).toHaveText('Not all possible clocks were compared');
  await open(page);
  await post(page, { type: 'fileChanged', canLoad: false });
  await toggle(page).click();
  await expect(notice).toHaveText('Reload to see the clocks');
  await expectInk(page, 'en', 'scalar');
  expect(await sentOf(page, 'loadClockDomains')).toEqual([]);
});

test.describe('with 300 clocks', () => {
  const COUNT = 300;
  /** m0, m1, ... each with a clock of its own and a signal. */
  const hierarchy = design(
    ...Array.from({ length: COUNT }, (_, at): [string, string[]] => [
      `m${at}`,
      [`clk${at}`, `sig${at}`],
    ])
  );
  const host: Host = {
    clocks: Array.from({ length: COUNT }, (_, at) => 2 * at),
    domains: Object.fromEntries(
      Array.from({ length: COUNT }, (_, at) => [2 * at + 1, sure(at)] as const)
    ),
  };
  const signal = (at: number): LayoutRow => ({ signal: `tb.m${at}.sig${at}` });
  const layout = Array.from({ length: COUNT }, (_, at) => signal(at));
  const FIRST = ['clk0 blue', 'clk1 orange', 'clk2 green', 'clk3 magenta', 'clk4 cyan'];

  /** The parts of the bar that show, in order, do not overlap and are inside it. */
  async function expectInOneLine(page: Page): Promise<void> {
    const boxes = await clockBar(page).evaluate((bar) => {
      const { right, bottom } = bar.getBoundingClientRect();
      const parts = [...bar.children]
        .map((each) => each.getBoundingClientRect())
        .filter(({ width }) => width > 0);
      return { right, bottom, parts: parts.map((each) => [each.left, each.right, each.bottom]) };
    });
    boxes.parts.forEach(([left, right, bottom], at) => {
      expect(left).toBeGreaterThanOrEqual(at === 0 ? 0 : boxes.parts[at - 1][1]);
      expect(right).toBeLessThanOrEqual(boxes.right);
      expect(bottom).toBeLessThanOrEqual(boxes.bottom);
    });
  }

  test('gives five of them a color, in one line at 720 px', async ({ page }) => {
    await page.setViewportSize({ width: 720, height: 600 });
    await open(page, { hierarchy, host, layout, isOn: true });
    await expect.poll(() => legend(page)).toEqual(FIRST);
    await expect(more(page)).toHaveText('295 more');
    await expectInOneLine(page);
    // Every clock can be told by its name.
    for (const name of ['clk0', 'clk4']) {
      const cut = await clock(page, name).evaluate((button) =>
        [button, ...button.querySelectorAll('span')].some(
          (each) => each.scrollWidth > each.clientWidth + 1
        )
      );
      expect(cut).toBe(false);
    }
    const { width } = (await clockBar(page).locator('.wave-clock-active').boundingBox())!;
    expect(width).toBeGreaterThanOrEqual(120);
    await expect(named(page, 'sig7')).toHaveAttribute('data-color', 'gray');
    expect(await seriousViolations(page)).toEqual([]);
  });

  test('gives a clock of the menu a color, by mouse', async ({ page }) => {
    await page.setViewportSize({ width: 720, height: 600 });
    await open(page, { hierarchy, host, layout, isOn: true });
    await more(page).click();
    await expect(more(page)).toHaveAttribute('aria-expanded', 'true');
    // Again on the button closes it.
    await more(page).click();
    await expect(page.getByRole('menu')).toHaveCount(0);
    await more(page).click();
    await expect(page.getByRole('menuitem')).toHaveCount(295);
    const box = (await page.getByRole('menu').boundingBox())!;
    expect(box.y + box.height).toBeLessThanOrEqual(600);
    await item(page, 'clk250').click();
    // The one with its color the longest had blue.
    await expect.poll(() => legend(page)).toEqual(['clk250 blue', ...FIRST.slice(1)]);
    expect(await selected(page)).toEqual(['sig250']);
    await expect(named(page, 'sig250')).toBeInViewport();
    await expect(named(page, 'sig250')).toHaveAttribute('data-color', 'blue');
    await expect(waves(page)).toBeFocused();
    await expect(more(page)).toHaveText('295 more');
    await expectInOneLine(page);
  });

  test('gives a clock of the menu a color, by keyboard', async ({ page }) => {
    await open(page, { hierarchy, host, layout, isOn: true });
    await more(page).focus();
    await page.keyboard.press('Enter');
    expect(await activeInMenu(page)).toBe('clk5');
    await page.keyboard.type('clk299');
    expect(await activeInMenu(page)).toBe('clk299');
    await expect(item(page, 'clk299')).toBeInViewport();
    await page.keyboard.press('Enter');
    await expect(more(page)).toBeFocused();
    await expect.poll(() => legend(page)).toEqual(['clk299 blue', ...FIRST.slice(1)]);
    expect(await selected(page)).toEqual(['sig299']);
  });

  test('keeps the entries of the open menu while answers come', async ({ page }) => {
    await open(page, { hierarchy, host, layout, isOn: true });
    await more(page).focus();
    await page.keyboard.press('Enter');
    await page.keyboard.type('clk12');
    expect(await activeInMenu(page)).toBe('clk12');
    // Two clocks before it have no rows any more, as far as is known now.
    const domains = [6, 7].map((at) => ({ signalId: 2 * at + 1, kind: 'none' }));
    await post(page, { type: 'clockDomains', clocks: [], domains });
    await expect(more(page)).toHaveText('293 more');
    await expect(page.getByRole('menuitem')).toHaveCount(295);
    expect(await activeInMenu(page)).toBe('clk12');
    await page.keyboard.press('Enter');
    expect(await selected(page)).toEqual(['sig12']);
    await expect.poll(() => legend(page)).toEqual(['clk12 blue', ...FIRST.slice(1)]);
  });

  test('keeps the colors while rows come and go, and has none twice', async ({ page }) => {
    await open(page, { hierarchy, host, layout: layout.slice(0, 8), isOn: true });
    await expect.poll(() => legend(page)).toEqual(FIRST);
    await named(page, 'sig1').click();
    await page.keyboard.press('Delete');
    const next = ['clk0 blue', 'clk5 orange', ...FIRST.slice(2)];
    await expect.poll(() => legend(page)).toEqual(next);
    await page.keyboard.press('ControlOrMeta+z');
    await expect(named(page, 'sig1')).toHaveAttribute('data-color', 'gray');
    expect(await legend(page)).toEqual(next);
    await named(page, 'sig7').click();
    await page.keyboard.press('Alt+ArrowUp');
    expect(await legend(page)).toEqual(next);
    const colors = await page
      .locator('.wave-row[data-color]:not([data-color="gray"])')
      .evaluateAll((rows) => rows.map((each) => each.getAttribute('data-color')));
    expect(colors).toHaveLength(5);
    expect(new Set(colors).size).toBe(5);
  });

  test('lists those of the rows first when one is chosen for a signal', async ({ page }) => {
    await open(page, { hierarchy, host, layout: [signal(200), signal(7)], isOn: true });
    await expect.poll(() => legend(page)).toEqual(['clk200 blue', 'clk7 orange']);
    await named(page, 'sig7').click({ button: 'right' });
    await item(page, 'Clock domain...').click();
    const labels = page.getByRole('menu').locator('.wave-menu-label');
    expect((await labels.allTextContents()).slice(0, 4)).toEqual([
      ...['Automatic', 'clk200', 'clk7', 'clk0'],
    ]);
    await expect(labels).toHaveCount(COUNT + 1);
  });
});

test.describe('with long names', () => {
  const NAMES = ['axi_interconnect_0_aclk', 'axi_interconnect_1_aclk', 'clk'];
  const hierarchy = design(['m', NAMES]);
  const opening: Opening = {
    ...{ hierarchy, isOn: true, layout: NAMES.map((name) => ({ signal: `tb.m.${name}` })) },
    host: { clocks: [0, 1, 2], domains: { 0: sure(0), 1: sure(1), 2: sure(2) } },
  };
  /** A part of a pixel is enough for an ellipsis, and `scrollWidth` does not show it. */
  const isCut = (part: Locator): Promise<boolean> =>
    part.evaluate((each) => {
      const { style } = each as HTMLElement;
      const { width } = each.getBoundingClientRect();
      style.flex = 'none';
      const { width: whole } = each.getBoundingClientRect();
      style.flex = '';
      return width < whole;
    });

  test('cuts the words beside the gray mark, then the frequency, then names in the middle', async ({
    page,
  }) => {
    await open(page, opening);
    const active = clockBar(page).locator('.wave-clock-active');
    const words = clockBar(page).locator('.wave-clock-none > :last-child');
    const [start, end] = ['.wave-clock-start', '.wave-clock-end'].map((part) =>
      clock(page, NAMES[1]).locator(part)
    );
    const frequency = clock(page, NAMES[1]).locator('.wave-clock-frequency');
    const isWhole = (): Promise<boolean> =>
      frequency.evaluate(
        (each) =>
          each.getBoundingClientRect().bottom <= each.parentElement!.getBoundingClientRect().bottom
      );
    // The widths at which these get cut depend on the font.
    const stages: string[] = [];
    for (let width = 1400; ; width -= 20) {
      await page.setViewportSize({ width, height: 600 });
      if (await isCut(active)) {
        break;
      }
      const cut = [
        ...((await isCut(words)) ? ['words'] : []),
        ...((await isWhole()) ? [] : ['frequency']),
        ...((await isCut(start)) ? ['name'] : []),
      ].join();
      if (stages[stages.length - 1] !== cut) {
        stages.push(cut);
      }
      expect(await isCut(end)).toBe(false);
      await expect(end).toBeInViewport({ ratio: 1 });
    }
    expect(stages).toEqual(['', 'words', 'words,frequency', 'words,frequency,name']);
  });
});

for (const theme of Object.keys(WAVE_THEMES)) {
  test(`has no serious accessibility violations: ${theme}`, async ({ page }) => {
    await open(page, { theme, isOn: true });
    await expectInk(page, 'data_y[7:0]', 'color-orange');
    expect(await seriousViolations(page)).toEqual([]);
    await named(page, 'odd').click({ button: 'right' });
    await item(page, 'Clock domain...').click();
    await expect(automatic(page)).toBeVisible();
    expect(await seriousViolations(page)).toEqual([]);
  });
}
