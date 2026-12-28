/** The visible time range, in time steps, and the one place that maps between time and pixels. */

export interface Viewport {
  start: number;
  end: number;
}

/** The narrowest visible range, in time steps. */
const MIN_SPAN = 10;

export function fullViewport(endTime: number): Viewport {
  return { start: 0, end: endTime };
}

/** Pixels per time step; 0 when the range is empty. */
export function pixelsPerStep(viewport: Viewport, width: number): number {
  const span = viewport.end - viewport.start;
  return span > 0 ? width / span : 0;
}

/** Time steps per pixel; 0 while the waves have no width. */
export function stepsPerPixel(viewport: Viewport, width: number): number {
  return width > 0 ? (viewport.end - viewport.start) / width : 0;
}

export function timeToX(viewport: Viewport, width: number, time: number): number {
  return (time - viewport.start) * pixelsPerStep(viewport, width);
}

/** The pixel column that holds `time`. */
export function timeToColumn(viewport: Viewport, width: number, time: number): number {
  return Math.floor(timeToX(viewport, width, time));
}

/** The whole time step nearest to `x`, inside the visible range. */
export function xToTime(viewport: Viewport, width: number, x: number): number {
  const scale = pixelsPerStep(viewport, width);
  if (scale === 0) {
    return viewport.start;
  }
  const time = Math.round(viewport.start + x / scale);
  return Math.min(Math.max(time, Math.ceil(viewport.start)), Math.floor(viewport.end));
}

/** The range of `span` steps at `start`, moved and resized to stay inside 0..`endTime`. */
export function clampViewport(start: number, span: number, endTime: number): Viewport {
  const allowed = Math.min(Math.max(span, Math.min(MIN_SPAN, endTime)), endTime);
  const first = Math.min(Math.max(start, 0), endTime - allowed);
  return { start: first, end: first + allowed };
}

/** Shows `1 / factor` of the range, keeping `anchor` at the same place on the screen. */
export function zoomViewport(
  viewport: Viewport,
  factor: number,
  anchor: number,
  endTime: number
): Viewport {
  const span = viewport.end - viewport.start;
  // The span is clamped first, so the anchor stays put when the zoom hits a limit.
  const next = clampViewport(0, span / factor, endTime);
  const position = span > 0 ? (anchor - viewport.start) / span : 0;
  return clampViewport(anchor - position * next.end, next.end, endTime);
}

export function panViewport(viewport: Viewport, steps: number, endTime: number): Viewport {
  return clampViewport(viewport.start + steps, viewport.end - viewport.start, endTime);
}

export function isVisible(viewport: Viewport, time: number): boolean {
  return time >= viewport.start && time <= viewport.end;
}

export function centerTime(viewport: Viewport): number {
  return Math.round((viewport.start + viewport.end) / 2);
}

/** Centers `time` when it is outside the visible range; otherwise the same viewport. */
export function revealTime(viewport: Viewport, time: number, endTime: number): Viewport {
  if (isVisible(viewport, time)) {
    return viewport;
  }
  const span = viewport.end - viewport.start;
  return clampViewport(time - span / 2, span, endTime);
}

/** The part of the range beside each of two times that are shown together. */
const ROOM = 0.1;

/** Shows two times with some room beside them, as far as the file has it. */
export function viewportAround(first: number, second: number, endTime: number): Viewport {
  const wanted = Math.abs(second - first) / (1 - 2 * ROOM);
  // The span is clamped first, so the times stay in the middle of the narrowest range.
  const { end: span } = clampViewport(0, wanted, endTime);
  return clampViewport((first + second - span) / 2, span, endTime);
}

/** A range as the user has chosen it, for the runs that follow: the full one has no end. */
export function chosenViewport(viewport: Viewport, endTime: number): Viewport {
  return viewport.start <= 0 && viewport.end >= endTime ? { start: 0, end: Infinity } : viewport;
}

/** The same times where they have `ratio` times as many steps. */
export function scaleViewport({ start, end }: Viewport, ratio: number): Viewport {
  return { start: start * ratio, end: end * ratio };
}

/** A chosen range as far as the file has it. */
export function fitViewport({ start, end }: Viewport, endTime: number): Viewport {
  return clampViewport(start, end - start, endTime);
}
