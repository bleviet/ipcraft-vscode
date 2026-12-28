/** The slider below the waves: where its thumb lies for a visible range, and the way back. */

import { clampViewport, type Viewport } from './viewport';

/** The narrowest thumb, in pixels. It is wider than its range then, but still reaches both ends. */
export const MIN_THUMB_WIDTH = 24;

export interface Thumb {
  left: number;
  width: number;
}

/** The thumb on a track of `width` pixels; it fills the track when the whole file is visible. */
export function thumbOf(viewport: Viewport, endTime: number, width: number): Thumb {
  const span = viewport.end - viewport.start;
  const hidden = endTime - span;
  if (hidden <= 0) {
    return { left: 0, width };
  }
  const thumbWidth = Math.min(Math.max((span / endTime) * width, MIN_THUMB_WIDTH), width);
  // Rounding near 2^52 must not push the thumb out of the track.
  const position = Math.min(viewport.start / hidden, 1);
  return { left: position * (width - thumbWidth), width: thumbWidth };
}

/** The time steps by which the range moves when the thumb moves by one pixel. */
export function thumbStepsPerPixel(viewport: Viewport, endTime: number, width: number): number {
  const free = width - thumbOf(viewport, endTime, width).width;
  return free > 0 ? (endTime - (viewport.end - viewport.start)) / free : 0;
}

/** The range with its thumb centered at `x`, as far as the ends of the track allow. */
export function viewportAtThumbCenter(
  viewport: Viewport,
  endTime: number,
  width: number,
  x: number
): Viewport {
  const left = x - thumbOf(viewport, endTime, width).width / 2;
  const start = left * thumbStepsPerPixel(viewport, endTime, width);
  return clampViewport(start, viewport.end - viewport.start, endTime);
}

/** How far the range is through the file, in percent, for assistive technology. */
export function scrolledPercent(viewport: Viewport, endTime: number): number {
  const hidden = endTime - (viewport.end - viewport.start);
  return hidden > 0 ? Math.round((100 * viewport.start) / hidden) : 0;
}
