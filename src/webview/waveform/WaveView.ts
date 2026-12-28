import type { WaveSignalData } from '../../shared/messages/waveform';
import { nextChange, previousChange } from './logic/changes';
import { findEdge, type Edge } from './logic/edges';
import {
  centerTime,
  chosenViewport,
  fitViewport,
  fullViewport,
  isVisible,
  panViewport,
  pixelsPerStep,
  revealTime,
  scaleViewport,
  stepsPerPixel,
  viewportAround,
  zoomViewport,
  type Viewport,
} from './logic/viewport';

export type CursorIndex = 0 | 1;

export interface Cursors {
  /** Time of cursor 1 and 2; null while not placed. */
  times: readonly [number | null, number | null];
  active: CursorIndex;
}

/** What changed since the last frame. */
export interface FrameChanges {
  /** The waves need painting; otherwise only the cursors moved. */
  waves: boolean;
}

type Painter = (changes: FrameChanges) => void;

export function activeTime({ times, active }: Cursors): number | null {
  return times[active];
}

/**
 * The visible time range and the cursors. They live outside React state: a gesture
 * changes them any number of times, and each animation frame draws the result once.
 */
export class WaveView {
  viewport: Viewport;
  cursors: Cursors = { times: [null, null], active: 0 };
  /** Time of the last change of the run on show. */
  endTime: number;
  /** Width of the waves in CSS pixels, set by the canvas. */
  width = 0;

  /** What the user has chosen to see, of which a short run can have only a part. */
  private chosen: Viewport;
  private readonly painters = new Set<Painter>();
  private readonly cursorListeners = new Set<() => void>();
  private frame: number | null = null;
  private wavesChanged = false;
  private cursorsChanged = false;

  /**
   * @param commit runs the cursor listeners so that React renders the new values in the same
   * frame (`flushSync`).
   */
  constructor(
    endTime: number,
    private readonly commit: (notify: () => void) => void
  ) {
    this.endTime = endTime;
    this.viewport = fullViewport(endTime);
    this.chosen = chosenViewport(this.viewport, endTime);
  }

  /** Adds what draws the range and the cursors in each frame; the result removes it. */
  addPainter(painter: Painter): () => void {
    this.painters.add(painter);
    return () => this.painters.delete(painter);
  }

  readonly subscribeCursors = (listener: () => void): (() => void) => {
    this.cursorListeners.add(listener);
    return () => this.cursorListeners.delete(listener);
  };

  readonly getCursors = (): Cursors => this.cursors;

  /** Paints the waves in the next frame, for a change of the rows, the size or the theme. */
  readonly repaint = (): void => {
    this.wavesChanged = true;
    this.schedule();
  };

  dispose(): void {
    if (this.frame !== null) {
      cancelAnimationFrame(this.frame);
      this.frame = null;
    }
  }

  /**
   * Goes on with the next run, in which the same times have `ratio` times as many steps. A cursor
   * stays where it is, also behind the end.
   */
  changeRun(endTime: number, ratio: number): void {
    this.chosen = scaleViewport(this.chosen, ratio);
    this.viewport = fitViewport(this.chosen, endTime);
    this.endTime = endTime;
    const inSteps = (time: number | null): number | null => time && Math.round(time * ratio);
    const [first, second] = this.cursors.times;
    this.setCursors({ times: [inSteps(first), inSteps(second)], active: this.cursors.active });
    this.repaint();
  }

  fit(): void {
    const full = fullViewport(this.endTime);
    this.show(full);
    // Also when a short run is all in view already.
    this.chosen = chosenViewport(full, this.endTime);
  }

  /** Zooms around `x`, or around the active cursor, or the center when it is not visible. */
  zoom(factor: number, x?: number): void {
    const { viewport } = this;
    this.show(zoomViewport(viewport, factor, this.zoomAnchor(x), this.endTime));
  }

  /** Zooms with the active cursor in the center, or around the center when it is not placed. */
  zoomAtCursor(factor: number): void {
    const { start, end } = this.viewport;
    const span = end - start;
    const center = activeTime(this.cursors) ?? start + span / 2;
    this.show(
      zoomViewport(
        { start: center - span / 2, end: center + span / 2 },
        factor,
        center,
        this.endTime
      )
    );
  }

  panByPixels(pixels: number): void {
    this.panFrom(this.viewport, pixels * stepsPerPixel(this.viewport, this.width));
  }

  /** Shows `origin` moved by some time steps, as far as the ends of the file allow. */
  panFrom(origin: Viewport, steps: number): void {
    this.show(panViewport(origin, steps, this.endTime));
  }

  /** Pans by a part of the visible range. */
  panByFraction(fraction: number): void {
    const { start, end } = this.viewport;
    this.panFrom(this.viewport, fraction * (end - start));
  }

  /** Shows the start (-1) or the end (1) of the file at the same zoom. */
  panToEnd(direction: 1 | -1): void {
    this.panFrom(this.viewport, direction * this.endTime);
  }

  /** Shows a range, which must lie inside the file. */
  show(viewport: Viewport): void {
    if (viewport.start !== this.viewport.start || viewport.end !== this.viewport.end) {
      this.viewport = viewport;
      this.chosen = chosenViewport(viewport, this.endTime);
      this.repaint();
    }
  }

  placeCursor(cursor: CursorIndex, time: number): void {
    const [first, second] = this.cursors.times;
    this.setCursors({
      times: cursor === 0 ? [time, second] : [first, time],
      active: this.cursors.active,
    });
  }

  /** Makes a cursor the active one; a cursor that is not placed yet appears in the center. */
  activateCursor(cursor: CursorIndex): void {
    this.setCursors({ times: this.cursors.times, active: cursor });
    if (this.cursors.times[cursor] === null) {
      this.placeCursor(cursor, centerTime(this.viewport));
    }
  }

  /** Makes a cursor the active one and brings it into view at the same zoom. */
  showCursor(cursor: CursorIndex): void {
    this.activateCursor(cursor);
    const time = activeTime(this.cursors);
    if (time !== null) {
      this.show(revealTime(this.viewport, time, this.endTime));
    }
  }

  /** Shows both cursors, if they are placed. */
  showCursors(): void {
    const [first, second] = this.cursors.times;
    if (first !== null && second !== null) {
      this.show(viewportAround(first, second, this.endTime));
    }
  }

  /**
   * Moves the active cursor to the next or previous change and shows it. Returns whether there is
   * one.
   */
  jump(times: Float64Array, direction: 1 | -1): boolean {
    const find = direction === 1 ? nextChange : previousChange;
    return this.jumpTo(direction, (from) => find(times, from));
  }

  /** The same for the edges of a signal of one bit. */
  jumpToEdge(data: WaveSignalData, edge: Edge, direction: 1 | -1): boolean {
    return this.jumpTo(direction, (from) => findEdge(data, edge, from, direction));
  }

  /**
   * Moves the active cursor to the time that `find` gives for its own, if any, and shows it. A
   * cursor that is not placed yet starts from the edge of the visible range.
   */
  private jumpTo(direction: 1 | -1, find: (from: number) => number | null): boolean {
    const { viewport } = this;
    const from =
      activeTime(this.cursors) ??
      // One step outside the whole steps in view, so that a change on the edge counts.
      (direction === 1 ? Math.ceil(viewport.start) - 1 : Math.floor(viewport.end) + 1);
    const time = find(from);
    if (time !== null) {
      this.placeCursor(this.cursors.active, time);
      this.show(revealTime(viewport, time, this.endTime));
    }
    return time !== null;
  }

  private zoomAnchor(x: number | undefined): number {
    const { viewport } = this;
    const scale = pixelsPerStep(viewport, this.width);
    if (x !== undefined && scale > 0) {
      return viewport.start + x / scale;
    }
    const time = activeTime(this.cursors);
    return time !== null && isVisible(viewport, time) ? time : (viewport.start + viewport.end) / 2;
  }

  private setCursors(cursors: Cursors): void {
    const { times, active } = this.cursors;
    if (
      cursors.active !== active ||
      cursors.times[0] !== times[0] ||
      cursors.times[1] !== times[1]
    ) {
      this.cursors = cursors;
      this.cursorsChanged = true;
      this.schedule();
    }
  }

  private schedule(): void {
    this.frame ??= requestAnimationFrame(this.runFrame);
  }

  private readonly runFrame = (): void => {
    const { wavesChanged, cursorsChanged } = this;
    this.frame = null;
    this.wavesChanged = false;
    this.cursorsChanged = false;
    this.painters.forEach((paint) => paint({ waves: wavesChanged }));
    if (cursorsChanged) {
      this.commit(() => this.cursorListeners.forEach((listener) => listener()));
    }
  };
}
