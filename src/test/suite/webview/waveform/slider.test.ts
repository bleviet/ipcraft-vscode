import {
  MIN_THUMB_WIDTH,
  scrolledPercent,
  thumbOf,
  thumbStepsPerPixel,
  viewportAtThumbCenter,
} from '../../../../webview/waveform/logic/slider';
import { panViewport, type Viewport } from '../../../../webview/waveform/logic/viewport';

const WIDTH = 500;

/** The range after the thumb was dragged by some pixels. */
const dragged = (viewport: Viewport, endTime: number, pixels: number): Viewport =>
  panViewport(viewport, pixels * thumbStepsPerPixel(viewport, endTime, WIDTH), endTime);

describe('slider', () => {
  it('shows the range at its place in the file', () => {
    expect(thumbOf({ start: 200, end: 400 }, 1000, WIDTH)).toEqual({ left: 100, width: 100 });
    expect(thumbOf({ start: 800, end: 1000 }, 1000, WIDTH)).toEqual({ left: 400, width: 100 });
    expect(scrolledPercent({ start: 0, end: 200 }, 1000)).toBe(0);
    expect(scrolledPercent({ start: 400, end: 600 }, 1000)).toBe(50);
    expect(scrolledPercent({ start: 800, end: 1000 }, 1000)).toBe(100);
  });

  it('fills the track with the whole file, which cannot be dragged', () => {
    const full = { start: 0, end: 1000 };
    expect(thumbOf(full, 1000, WIDTH)).toEqual({ left: 0, width: WIDTH });
    expect(dragged(full, 1000, 80)).toEqual(full);
    expect(viewportAtThumbCenter(full, 1000, WIDTH, 10)).toEqual(full);
  });

  it.each([
    ['a file that ends at 0', { start: 0, end: 0 }, 0],
    ['a file of a few steps', { start: 0, end: 4 }, 4],
  ])('has no division by zero in %s', (_, viewport, endTime) => {
    expect(thumbOf(viewport, endTime, WIDTH)).toEqual({ left: 0, width: WIDTH });
    expect(dragged(viewport, endTime, 80)).toEqual(viewport);
    expect(viewportAtThumbCenter(viewport, endTime, WIDTH, 80)).toEqual(viewport);
    expect(scrolledPercent(viewport, endTime)).toBe(0);
  });

  it('stays inside a track narrower than the narrowest thumb', () => {
    const viewport = { start: 100, end: 200 };
    expect(thumbOf(viewport, 1000, 10)).toEqual({ left: 0, width: 10 });
    expect(thumbStepsPerPixel(viewport, 1000, 10)).toBe(0);
    expect(thumbStepsPerPixel(viewport, 1000, 0)).toBe(0);
  });

  it.each([1000, 1e9, 2 ** 52])('reaches both ends of a file of %d steps', (endTime) => {
    const span = 10;
    const atStart = { start: 0, end: span };
    expect(thumbOf(atStart, endTime, WIDTH)).toEqual({ left: 0, width: MIN_THUMB_WIDTH });
    const free = WIDTH - MIN_THUMB_WIDTH;
    // The thumb at the end of the track is the end of the file, give or take rounding.
    expect(thumbOf(dragged(atStart, endTime, free), endTime, WIDTH).left).toBeCloseTo(free, 9);
    const atEnd = dragged(atStart, endTime, free + 1);
    expect(atEnd).toEqual({ start: endTime - span, end: endTime });
    expect(thumbOf(atEnd, endTime, WIDTH).left).toBe(free);
    expect(dragged(atEnd, endTime, -free - 1)).toEqual(atStart);
    // One pixel before the end the range is not there yet.
    expect(dragged(atStart, endTime, free - 1).end).toBeLessThan(endTime);
  });

  it.each([1000, 1e9, 2 ** 52])('moves the thumb with the pointer in %d steps', (endTime) => {
    const viewport = panViewport({ start: 0, end: endTime / 5 }, endTime / 3, endTime);
    const { left } = thumbOf(viewport, endTime, WIDTH);
    expect(thumbOf(dragged(viewport, endTime, 70), endTime, WIDTH).left).toBeCloseTo(left + 70, 6);
    expect(thumbOf(dragged(viewport, endTime, -70), endTime, WIDTH).left).toBeCloseTo(left - 70, 6);
  });

  it('centers the thumb, as far as the ends allow', () => {
    const viewport = { start: 0, end: 200 };
    expect(viewportAtThumbCenter(viewport, 1000, WIDTH, 250)).toEqual({ start: 400, end: 600 });
    expect(viewportAtThumbCenter(viewport, 1000, WIDTH, 20)).toEqual(viewport);
    expect(viewportAtThumbCenter(viewport, 1000, WIDTH, 499)).toEqual({ start: 800, end: 1000 });
    const narrow = viewportAtThumbCenter({ start: 0, end: 10 }, 1e9, WIDTH, 250);
    const { left, width } = thumbOf(narrow, 1e9, WIDTH);
    expect(left + width / 2).toBeCloseTo(250, 6);
  });
});
