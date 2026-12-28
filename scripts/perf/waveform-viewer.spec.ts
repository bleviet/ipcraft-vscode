import { expect, test, type Page } from '@playwright/test';
import path from 'path';

// Developer tool, not a CI gate: prints how long the animation frame callbacks of the waveform
// viewer take while zooming, panning and dragging a cursor. Target: below 16 ms.
// Build the webview in production mode first, then run
// `npx playwright test --config config/playwright.perf.ts waveform-viewer`.

const HARNESS = `file://${path.resolve(__dirname, '../../src/test/browser/waveform.html')}`;
const VIEWPORT = { width: 1920, height: 1080 };
const SIGNALS = 50;
const CHANGES = 30000;
const LONG_SIGNAL_CHANGES = 1000000;
const END_TIME = 3000000;
const STEPS = 120;

interface FrameWindow {
  __frames: number[];
  __intervals: number[];
  /** The browser's own `requestAnimationFrame`, which is not timed. */
  __request: typeof requestAnimationFrame;
}

interface Row {
  gesture: string;
  frames: number;
  medianMs: number;
  p95Ms: number;
  maxMs: number;
  /** Time from frame to frame, which adds style, layout and painting by the browser. */
  medianIntervalMs: number;
  p95IntervalMs: number;
}

test.setTimeout(180000);

/** Times every animation frame callback of the page from outside its code. */
async function instrumentFrames(page: Page): Promise<void> {
  await page.addInitScript(() => {
    const w = window as unknown as FrameWindow;
    w.__frames = [];
    w.__intervals = [];
    let last = 0;
    const request = window.requestAnimationFrame.bind(window);
    w.__request = request;
    window.requestAnimationFrame = (callback) =>
      request((time) => {
        const start = performance.now();
        callback(time);
        w.__frames.push(performance.now() - start);
        if (last > 0) {
          w.__intervals.push(time - last);
        }
        last = time;
      });
  });
}

/** 50 rows of 512-bit and 1024-bit multi-state vectors with some x and z, from four signals. */
async function openWideDesign(page: Page): Promise<void> {
  await page.evaluate(
    ({ rowCount, changes, endTime }) => {
      const signals = [512, 1024, 512, 1024].map((width, signalId) => {
        const times = Float64Array.from({ length: changes }, (_, i) => (i * endTime) / changes);
        const values = new Uint8Array(changes * width);
        let seed = signalId + 1;
        for (let i = 0; i < changes; i++) {
          const state = i % 29 === 7 ? 'x' : i % 31 === 11 ? 'z' : null;
          for (let bit = 0; bit < width; bit++) {
            seed = (seed * 48271) % 2147483647;
            // Two signals have small values, whose numbers are short enough to show.
            const digit = signalId < 2 || bit > width - 16 ? 48 + (seed & 1) : 48;
            values[i * width + bit] = state === null ? digit : state.charCodeAt(0);
          }
        }
        return { signalId, kind: 'logic', width, times, values };
      });
      const vars = Array.from({ length: rowCount }, (_, i) => {
        const { signalId, width } = signals[i % signals.length];
        return { name: `bus_${i}`, scope: 0, signalId, width, range: `[${width - 1}:0]` };
      });
      window.postMessage(
        {
          type: 'opened',
          fileName: 'wide.vcd',
          timescale: { factor: 1, exponent: -9 },
          endTime,
          hierarchy: { scopes: [{ name: 'tb', parent: -1 }], vars, enums: [] },
        },
        '*'
      );
      window.postMessage({ type: 'signals', signals }, '*');
    },
    { rowCount: SIGNALS, changes: CHANGES, endTime: END_TIME }
  );
  await page.getByRole('treeitem', { name: 'tb' }).dblclick();
  await expect(page.locator('.wave-row').first()).toBeVisible();
}

/** 50 signals, half scalars and half 32-bit vectors, and one long clock as the second row. */
async function openDesign(page: Page): Promise<void> {
  await page.evaluate(
    ({ signalCount, changes, longChanges, endTime }) => {
      let seed = 1;
      const random = (): number => {
        seed = (seed * 48271) % 2147483647;
        return seed / 2147483647;
      };
      const vars = [];
      const signals = [];
      for (let signalId = 0; signalId <= signalCount; signalId++) {
        const count = signalId === 1 ? longChanges : changes;
        const width = signalId % 2 === 1 ? 1 : 32;
        const bytes = Math.ceil(width / 8);
        const times = new Float64Array(count);
        const step = endTime / count;
        const values = new Uint8Array(count * bytes);
        for (let i = 0; i < count; i++) {
          // Uneven, so that the density varies along the time axis.
          times[i] = Math.floor((i + random() * 0.9) * step);
          for (let b = 0; b < bytes; b++) {
            values[i * bytes + b] = width === 1 ? i % 2 : Math.floor(random() * 256);
          }
        }
        const range = width === 1 ? {} : { range: `[${width - 1}:0]` };
        vars.push({ name: `signal_${signalId}`, scope: 0, signalId, width, ...range });
        signals.push({ signalId, kind: 'binary', width, times, values });
      }
      window.postMessage(
        {
          type: 'opened',
          fileName: 'perf.vcd',
          timescale: { factor: 1, exponent: -9 },
          endTime,
          hierarchy: { scopes: [{ name: 'tb', parent: -1 }], vars, enums: [] },
        },
        '*'
      );
      window.postMessage({ type: 'signals', signals }, '*');
    },
    {
      signalCount: SIGNALS,
      changes: CHANGES,
      longChanges: LONG_SIGNAL_CHANGES,
      endTime: END_TIME,
    }
  );
  await page.getByRole('treeitem', { name: 'tb' }).dblclick();
  await expect(page.locator('.wave-row').first()).toBeVisible();
}

function percentile(values: number[], part: number): number {
  const sorted = [...values].sort((a, b) => a - b);
  return Number((sorted[Math.floor((sorted.length - 1) * part)] ?? 0).toFixed(2));
}

type Gesture = 'zoom' | 'pan' | 'thumb' | 'grab' | 'cursor';

const GESTURE_NAMES: Record<Gesture, string> = {
  zoom: 'zoom from',
  pan: 'pan at',
  thumb: 'thumb drag at',
  grab: 'middle drag at',
  cursor: 'cursor drag at',
};

/** What the pointer events of a drag look like. */
const DRAGS = {
  thumb: { selector: '.wave-slider', button: 0, buttons: 1 },
  grab: { selector: '.wave-pane', button: 1, buttons: 4 },
  cursor: { selector: '.wave-pane', button: 0, buttons: 1 },
};

/** Opens the page, measures the gestures at the zoom levels and prints the times. */
async function measureGestures(
  page: Page,
  open: (page: Page) => Promise<void>,
  levels: number[],
  gestures: Gesture[] = ['zoom', 'pan', 'cursor']
): Promise<void> {
  await page.setViewportSize(VIEWPORT);
  await instrumentFrames(page);
  await page.goto(HARNESS);
  await open(page);
  const rows: Row[] = [];

  /** Sends one event per frame, as a pointer or wheel does, and collects the frames. */
  const measure = async (gesture: string, input: Gesture): Promise<void> => {
    const { frames, intervals } = await page.evaluate(
      async ({ kind, steps, drags }) => {
        const w = window as unknown as FrameWindow;
        const pane = document.querySelector<HTMLElement>('.wave-pane')!;
        const box = pane.getBoundingClientRect();
        const at = (x: number) => ({
          clientX: box.left + x,
          clientY: box.top + 200,
          bubbles: true,
          cancelable: true,
        });
        const wheel = (init: WheelEventInit): void => {
          pane.dispatchEvent(new WheelEvent('wheel', { ...at(box.width / 3), ...init }));
        };
        const nextFrame = (): Promise<void> =>
          new Promise((resolve) => w.__request(() => resolve()));
        await nextFrame();
        w.__frames = [];
        w.__intervals = [];
        const drag = kind === 'zoom' || kind === 'pan' ? null : drags[kind];
        const target = drag && document.querySelector<HTMLElement>(drag.selector)!;
        const send = (type: string, x: number): void => {
          target!.dispatchEvent(new PointerEvent(type, { ...at(x), ...drag }));
        };
        const thumb = document.querySelector('.wave-slider-thumb')!.getBoundingClientRect();
        /** Pointer position in the pane at a step. */
        const xAt = (i: number): number => {
          if (kind === 'grab') {
            return box.width / 2 - 24 * Math.min(i, steps - i);
          }
          // Across the whole width; the thumb is grabbed in its middle, wherever that is.
          return i < 0 && kind === 'thumb'
            ? thumb.left + thumb.width / 2 - box.left
            : 10 + (Math.max(i, 0) * (box.width - 20)) / steps;
        };
        if (target) {
          // Synthetic events have no active pointer to capture.
          target.setPointerCapture = () => undefined;
          send('pointerdown', xAt(kind === 'grab' ? 0 : -1));
        }
        for (let i = 0; i < steps; i++) {
          if (kind === 'zoom') {
            wheel({ ctrlKey: true, deltaY: i < steps / 2 ? -10 : 10 });
          } else if (kind === 'pan') {
            wheel({ deltaX: i < steps / 2 ? 24 : -24 });
          } else {
            send('pointermove', xAt(i));
          }
          await nextFrame();
        }
        if (target) {
          send('lostpointercapture', 0);
        }
        return { frames: w.__frames, intervals: w.__intervals };
      },
      { kind: input, steps: STEPS, drags: DRAGS }
    );
    rows.push({
      gesture,
      frames: frames.length,
      medianMs: percentile(frames, 0.5),
      p95Ms: percentile(frames, 0.95),
      maxMs: percentile(frames, 1),
      medianIntervalMs: percentile(intervals, 0.5),
      p95IntervalMs: percentile(intervals, 0.95),
    });
  };

  const grid = page.getByRole('treegrid', { name: 'Waves' });
  const zoomIn = async (times: number): Promise<void> => {
    await grid.focus();
    await page.keyboard.press('a');
    for (let i = 0; i < times; i++) {
      await page.keyboard.press('i');
    }
    await page.waitForTimeout(100);
  };

  for (const level of levels) {
    for (const gesture of gestures) {
      await zoomIn(level);
      await measure(`${GESTURE_NAMES[gesture]} level ${level}`, gesture);
    }
  }
  console.table(rows);
}

// Every key press halves the range: at 1 every pixel column has many changes, at 5 to 7 a change
// comes every few pixels, which costs most, and at 9 the values are readable.

test('50 signals and a long one', async ({ page }) => {
  await measureGestures(
    page,
    openDesign,
    [1, 5, 6, 7, 9],
    ['zoom', 'pan', 'thumb', 'grab', 'cursor']
  );
});

test('50 wide multi-state vectors, hexadecimal', async ({ page }) => {
  await measureGestures(page, openWideDesign, [1, 6, 7, 8, 9, 11]);
});

test('50 wide multi-state vectors, unsigned', async ({ page }) => {
  await measureGestures(
    page,
    async (opened) => {
      await openWideDesign(opened);
      const radix = opened.getByLabel('Radix of the selected signal');
      for (let row = 0; row < SIGNALS; row++) {
        await radix.selectOption('unsigned');
        await opened.getByRole('treegrid', { name: 'Waves' }).press('ArrowDown');
      }
      await opened.locator('.wave-scroller').evaluate((element) => element.scrollTo(0, 0));
    },
    [1, 6, 7, 8, 9, 11]
  );
});

const MANY = 100000;
const MODULES = 1000;

/** A design with 100 000 variables. A signal is sent when it is asked for, as the host does. */
async function openManySignals(page: Page): Promise<void> {
  await page.evaluate(
    ({ count, modules, changes, endTime }) => {
      const messages = (window as unknown as { __vscodeMessages: unknown[] }).__vscodeMessages;
      const times = Float64Array.from({ length: changes }, (_, i) => (i * endTime) / changes);
      messages.push = (...sent: unknown[]) => {
        for (const message of sent as { type: string; signalIds: number[] }[]) {
          const signals = message.signalIds?.map((signalId) => {
            const width = signalId % 2 === 1 ? 1 : 32;
            const values = Uint8Array.from(
              { length: (changes * width) / (width === 1 ? 1 : 8) },
              (_, i) => (width === 1 ? i % 2 : (i * 31 + signalId) % 256)
            );
            return { signalId, kind: 'binary', width, times, values };
          });
          window.postMessage({ type: 'signals', signals }, '*');
        }
        return Array.prototype.push.apply(messages, sent);
      };
      const vars = Array.from({ length: count }, (_, signalId) => ({
        name: `signal_${signalId}`,
        scope: signalId % modules,
        signalId,
        width: signalId % 2 === 1 ? 1 : 32,
      }));
      const scopes = Array.from({ length: modules }, (_, i) => ({
        name: `u_${i}`,
        parent: i === 0 ? -1 : 0,
      }));
      window.postMessage(
        {
          type: 'opened',
          fileName: 'many.vcd',
          timescale: { factor: 1, exponent: -9 },
          endTime,
          hierarchy: { scopes, vars, enums: [] },
        },
        '*'
      );
    },
    { count: MANY, modules: MODULES, changes: 1000, endTime: END_TIME }
  );
  await expect(page.getByRole('tree', { name: 'Signals' })).toBeVisible();
}

type ManyStep =
  | { type: 'click'; selector: string }
  | { type: 'key'; key: string; shiftKey?: boolean; ctrlKey?: boolean }
  | { type: 'scroll'; pixels: number }
  | { type: 'zoom'; delta: number }
  | { type: 'radix'; value: string }
  | { type: 'pointer'; event: string; drag: (typeof DRAGS)[keyof typeof DRAGS]; x: number };

test('100 000 variables: add all, scroll, zoom, select, group and collapse', async ({ page }) => {
  await page.setViewportSize(VIEWPORT);
  await instrumentFrames(page);
  await page.goto(HARNESS);
  await openManySignals(page);

  const drawn = await page.evaluate(async () => {
    const w = window as unknown as FrameWindow;
    const canvas = document.querySelector<HTMLCanvasElement>('.wave-pane canvas')!;
    const nextFrame = (): Promise<number> => new Promise((resolve) => w.__request(resolve));
    const button = [...document.querySelectorAll('button')].find(
      ({ textContent }) => textContent === 'Add all signals'
    )!;
    await nextFrame();
    const start = performance.now();
    button.click();
    // React renders in a microtask after the event.
    await null;
    const handler = performance.now() - start;
    for (;;) {
      await nextFrame();
      if (
        document.querySelector('.wave-row') &&
        !document.querySelector('.wave-value[data-state="note"]')
      ) {
        // The canvas is painted in the frame after the data arrived; wait for its presentation.
        await nextFrame();
        await nextFrame();
        return { handler, total: performance.now() - start, width: canvas.width };
      }
    }
  });
  console.log(
    `Add all: handler ${drawn.handler.toFixed(1)} ms, first waves after ${drawn.total.toFixed(1)} ms`
  );

  const rows: {
    gesture: string;
    medianMs: number;
    p95Ms: number;
    maxMs: number;
    maxIntervalMs: number;
  }[] = [];
  /**
   * Sends one step per frame. The time of a step is its event handler with the rendering by React,
   * plus the animation frame callbacks after it.
   */
  const measure = async (gesture: string, steps: ManyStep[]): Promise<void> => {
    const { work, intervals } = await page.evaluate(async (inputs) => {
      const w = window as unknown as FrameWindow;
      const nextFrame = (): Promise<number> => new Promise((resolve) => w.__request(resolve));
      const grid = document.querySelector<HTMLElement>('.wave-table')!;
      const scroller = document.querySelector<HTMLElement>('.wave-scroller')!;
      const pane = document.querySelector<HTMLElement>('.wave-pane')!;
      const run = (step: ManyStep): void => {
        if (step.type === 'click') {
          document
            .querySelector(step.selector)!
            .dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, button: 0 }));
        } else if (step.type === 'key') {
          grid.dispatchEvent(new KeyboardEvent('keydown', { ...step, bubbles: true }));
        } else if (step.type === 'scroll') {
          scroller.scrollTop += step.pixels;
          // The browser would send it inside the next frame, where it is not timed.
          scroller.dispatchEvent(new Event('scroll'));
        } else if (step.type === 'zoom') {
          const at = { clientX: pane.getBoundingClientRect().left + 400, bubbles: true };
          pane.dispatchEvent(
            new WheelEvent('wheel', { ...at, cancelable: true, ctrlKey: true, deltaY: step.delta })
          );
        } else if (step.type === 'pointer') {
          const target = document.querySelector<HTMLElement>(step.drag.selector)!;
          target.setPointerCapture = () => undefined;
          const clientX = target.getBoundingClientRect().left + step.x;
          target.dispatchEvent(
            new PointerEvent(step.event, { ...step.drag, clientX, bubbles: true, cancelable: true })
          );
        } else {
          const select = document.querySelector<HTMLSelectElement>('.wave-select')!;
          select.value = step.value;
          select.dispatchEvent(new Event('change', { bubbles: true }));
        }
      };
      const results: number[] = [];
      const gaps: number[] = [];
      let last = await nextFrame();
      for (const step of inputs) {
        w.__frames = [];
        const start = performance.now();
        run(step);
        // React renders in a microtask after the event.
        await null;
        const handler = performance.now() - start;
        const time = await nextFrame();
        gaps.push(time - last);
        last = time;
        // The callbacks of this frame, and of the one that shows data which arrived meanwhile.
        const next = await nextFrame();
        gaps.push(next - last);
        last = next;
        results.push(handler + w.__frames.reduce((sum, value) => sum + value, 0));
      }
      return { work: results, intervals: gaps };
    }, steps);
    rows.push({
      gesture,
      medianMs: percentile(work, 0.5),
      p95Ms: percentile(work, 0.95),
      maxMs: percentile(work, 1),
      maxIntervalMs: percentile(intervals, 1),
    });
  };
  const repeat = (count: number, step: (i: number) => ManyStep): ManyStep[] =>
    Array.from({ length: count }, (_, i) => step(i));

  await measure(
    'scroll by 200 px',
    repeat(100, () => ({ type: 'scroll', pixels: 200 }))
  );
  await measure(
    'scroll by 1000 rows',
    repeat(60, () => ({ type: 'scroll', pixels: 24000 }))
  );
  await measure(
    'zoom',
    repeat(60, (i) => ({ type: 'zoom', delta: i < 30 ? -10 : 10 }))
  );
  /** An eighth of the file in the center: the thumb then moves the waves by 8 pixels per pixel. */
  const dragSteps = (drag: keyof typeof DRAGS, pixels: number): ManyStep[] => {
    const center = pane.width / 2;
    const at = (event: string, x: number): ManyStep => ({
      type: 'pointer',
      event,
      drag: DRAGS[drag],
      x,
    });
    const moves = repeat(60, (i) => at('pointermove', center + pixels * Math.min(i, 60 - i)));
    return [at('pointerdown', center), ...moves, at('lostpointercapture', center)];
  };
  const pane = (await page.locator('.wave-pane').boundingBox())!;
  const waves = page.getByRole('treegrid', { name: 'Waves' });
  for (const key of ['a', 'i', 'i', 'i']) {
    await waves.press(key);
  }
  await measure('thumb drag', dragSteps('thumb', 10));
  await measure('middle drag', dragSteps('grab', 24));
  await waves.press('a');
  await measure(
    'select one row',
    repeat(30, (i) => ({ type: 'click', selector: `.wave-row:nth-child(${10 + (i % 20)})` }))
  );
  await measure(
    'extend by one row',
    repeat(30, () => ({ type: 'key', key: 'ArrowDown', shiftKey: true }))
  );
  await measure(
    'select all rows',
    repeat(5, () => ({ type: 'key', key: 'a', ctrlKey: true }))
  );
  await measure(
    'scroll with all selected',
    repeat(60, (i) => ({ type: 'scroll', pixels: i < 30 ? 200 : -200 }))
  );
  await measure(
    'radix of all rows',
    repeat(6, (i) => ({ type: 'radix', value: ['binary', 'unsigned', 'hex'][i % 3] }))
  );
  await measure('group all rows', [{ type: 'key', key: 'g' }]);
  await page.keyboard.press('Enter');
  const grid = page.getByRole('treegrid', { name: 'Waves' });
  // The column headers, and the new group around those of the modules.
  const allRows = String(1 + 1 + MODULES + MANY);
  await expect(grid).toHaveAttribute('aria-rowcount', allRows);
  await measure(
    'collapse and expand',
    repeat(10, () => ({ type: 'key', key: 'Enter' }))
  );
  await expect(grid).toHaveAttribute('aria-rowcount', allRows);
  await measure(
    'scroll in the group',
    repeat(60, () => ({ type: 'scroll', pixels: 200 }))
  );
  await measure('insert a divider', [{ type: 'key', key: 'd' }]);
  await expect(page.getByRole('textbox', { name: 'Name of the divider' })).toBeFocused();
  console.table(rows);
});

/** Sends inputs one per frame and times each with the rendering by React and the frame after it. */
async function measureInputs(
  page: Page,
  inputs: { kind: 'search'; query: string }[] | { kind: 'key'; key: string }[]
): Promise<number[]> {
  return page.evaluate(async (steps) => {
    const w = window as unknown as FrameWindow;
    const nextFrame = (): Promise<number> => new Promise((resolve) => w.__request(resolve));
    const grid = document.querySelector<HTMLElement>('.wave-table')!;
    const search = document.querySelector<HTMLInputElement>('.wave-search input')!;
    const setValue = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
    const results: number[] = [];
    await nextFrame();
    for (const step of steps) {
      w.__frames = [];
      const start = performance.now();
      if (step.kind === 'search') {
        // React ignores an input event whose value it set itself.
        setValue.call(search, step.query);
        search.dispatchEvent(new Event('input', { bubbles: true }));
      } else {
        const init = { key: step.key, repeat: true, bubbles: true, cancelable: true };
        grid.dispatchEvent(new KeyboardEvent('keydown', init));
      }
      await null;
      const handler = performance.now() - start;
      await nextFrame();
      results.push(handler + w.__frames.reduce((sum, value) => sum + value, 0));
    }
    return results;
  }, inputs);
}

const summary = (times: number[]): Record<string, number> => ({
  medianMs: percentile(times, 0.5),
  p95Ms: percentile(times, 0.95),
  maxMs: percentile(times, 1),
});

test('100 000 variables: search', async ({ page }) => {
  await page.setViewportSize(VIEWPORT);
  await instrumentFrames(page);
  await page.goto(HARNESS);
  await openManySignals(page);
  const rows: Record<string, unknown>[] = [];
  const queries = {
    'exact, all': 'signal',
    'exact, a few': '4242',
    'fuzzy, all': 'sgnl',
    'fuzzy, all, long': 'usgnal',
    'fuzzy, some': 'sgl77',
    'fuzzy, one': 'sgl99999',
    none: 'qqzz',
  };
  for (const [kind, query] of Object.entries(queries)) {
    // An empty box between them, so that each one is a new search.
    const inputs = Array.from({ length: 20 }, (_, i) => ({
      kind: 'search' as const,
      query: i % 2 === 0 ? query : '',
    }));
    const times = (await measureInputs(page, inputs)).filter((_, i) => i % 2 === 0);
    rows.push({ search: `${kind}: ${query}`, ...summary(times) });
  }
  console.table(rows);
});

test('jumps from edge to edge of a clock with a million changes', async ({ page }) => {
  await page.setViewportSize(VIEWPORT);
  await instrumentFrames(page);
  await page.goto(HARNESS);
  await openDesign(page);
  await page.getByRole('row', { name: 'signal_1' }).first().click();
  const grid = page.getByRole('treegrid', { name: 'Waves' });
  const rows: Record<string, unknown>[] = [];
  for (const level of [0, 9, 15]) {
    await grid.press('a');
    for (let i = 0; i < level; i++) {
      await grid.press('i');
    }
    for (const key of ['r', 'f']) {
      const times = await measureInputs(
        page,
        Array.from({ length: STEPS }, () => ({ kind: 'key' as const, key }))
      );
      rows.push({ held: `${key} at level ${level}`, ...summary(times) });
    }
  }
  console.table(rows);
  await expect(page.locator('.wave-readout [data-cursor="1"] > span').nth(1)).not.toHaveText(
    'click in the waves'
  );
});

const BEATS = 1000000;

/**
 * A stream with a million beats of 64 bits, some with unknown bits, and the rows of its packet
 * format with all array elements. Every 16th beat is a header, and gaps follow some beats.
 */
async function openBeats(page: Page, kind: 'binary' | 'logic'): Promise<void> {
  await page.evaluate((endTime) => {
    const field = (name: string, lsb: number, width: number, more = {}): object => ({
      ...{ name, path: name, lsb, width, type: 'uint', description: '', ...more },
    });
    const kinds = { name: '', flags: false, description: '', values: { 1: { name: 'DATA' } } };
    const header = ['a', 'b', 'c', 'd'].map((name, i) => field(name, 16 * i, 12));
    const sample = { type: 'int', scale: 0.001, unit: 'V', array: { count: 3, stride: 16 } };
    const section = (name: string, count: unknown, data: object[]): object => ({
      ...{ name, description: '', count, signals: { data } },
    });
    const resolved = {
      ...{ name: 'block', description: '', dataWidth: 64, busTypes: [], extends: [] },
      beats: [
        section('header', 1, [...header, field('kind', 60, 4, { enum: kinds })]),
        section('body', 15, [
          field('sample', 0, 16, sample),
          field('rare', 48, 8),
          field('fixed', 56, 8),
        ]),
      ],
    };
    const ports = ['aclk', 's_tdata', 's_tvalid', 's_tready', 's_tlast'];
    const vars = ports.map((name, signalId) => ({
      ...{ name, scope: 0, signalId, width: name === 's_tdata' ? 64 : 1 },
    }));
    const hierarchy = { scopes: [{ name: 'tb', parent: -1 }], vars, enums: [] };
    const timescale = { factor: 1, exponent: -9 };
    window.postMessage({ type: 'opened', fileName: 'a.vcd', timescale, endTime, hierarchy }, '*');
    const format = { id: 1, file: 'a.pkt.yml', resolved, reason: 'chosen' };
    window.postMessage({ type: 'packetFormats', formats: [{ stream: 0, format }] }, '*');
  }, END_TIME);
  await page.getByRole('treeitem', { name: 'tb' }).dblclick();
  await page.getByRole('row', { name: 'sample' }).click();
  await page.getByRole('treegrid', { name: 'Waves' }).press('Enter');
  await expect(page.getByRole('row', { name: '[2]' })).toBeVisible();

  const total = await page.evaluate(
    async ({ count, endTime, kind }) => {
      const w = window as unknown as FrameWindow;
      const width = 64;
      // A word is 8 bytes, or 64 characters. The first byte never changes, the second rarely.
      const size = kind === 'binary' ? 8 : width;
      const values = new Uint8Array(count * size);
      let seed = 1;
      for (let i = 0; i < values.length; i++) {
        seed = (seed * 48271) % 2147483647;
        values[i] = kind === 'binary' ? seed & 255 : 48 + (seed & 1);
      }
      for (let beat = 0; beat < count; beat++) {
        const at = beat * size;
        const rare = Math.floor(beat / 1000) & 255;
        if (kind === 'binary') {
          values[at] = 1;
          values[at + 1] = rare;
        } else {
          values.fill(49, at, at + 8);
          for (let bit = 0; bit < 8; bit++) {
            values[at + 8 + bit] = 48 + ((rare >> (7 - bit)) & 1);
          }
          if (beat % 101 === 7) {
            values[at + 21] = 'x'.charCodeAt(0);
          }
        }
      }
      const step = endTime / count;
      const ends = Float64Array.from({ length: count }, (_, i) => (i + 1) * step);
      const beats = {
        starts: ends.map((end, i) => end - (i % 7 === 0 ? 1 : step)),
        ends,
        sections: Int16Array.from({ length: count }, (_, i) => (i % 16 === 0 ? 0 : 1)),
        positions: Uint32Array.from({ length: count }, (_, i) => (i % 16 === 0 ? 0 : (i % 16) - 1)),
        flags: new Uint8Array(count),
        ports: { tdata: { kind, width, values } },
      };
      const waiting = (): boolean =>
        [...document.querySelectorAll('.wave-row')].some(
          (each) => /sample|block/.test(each.textContent!) && each.textContent!.includes('Loading')
        );
      // Copying is not part of the time: the message of the host transfers the arrays.
      const start = await new Promise<number>((resolve) => {
        window.addEventListener('message', () => resolve(performance.now()), {
          once: true,
          capture: true,
        });
        window.postMessage({ type: 'packets', stream: 0, formatId: 1, beats }, '*');
      });
      do {
        await new Promise((resolve) => w.__request(resolve));
      } while (waiting());
      await new Promise((resolve) => w.__request(resolve));
      return performance.now() - start;
    },
    { count: BEATS, endTime: END_TIME, kind }
  );
  console.log(`First waves of ${BEATS} beats of ${kind} data after ${total.toFixed(1)} ms`);
}

for (const kind of ['binary', 'logic'] as const) {
  test(`a stream with a million beats of ${kind} data`, async ({ page }) => {
    await measureGestures(page, (each) => openBeats(each, kind), [1, 9, 11, 13, 15]);
    const held = [];
    for (const name of ['sample', 'rare', 'fixed']) {
      await page.getByRole('row', { name }).click();
      const keys = Array.from({ length: STEPS }, () => ({ kind: 'key' as const, key: 'l' }));
      held.push({ held: `l on ${name}`, ...summary(await measureInputs(page, keys)) });
    }
    console.table(held);
    await expect(page.getByRole('treegrid', { name: 'Waves' })).toBeFocused();
  });
}
