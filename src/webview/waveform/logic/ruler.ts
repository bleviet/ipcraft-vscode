import type { WaveTimescale } from '../../../shared/messages/waveform';
import { fittingUnit, formatTime } from './timeFormat';
import { pixelsPerStep, type Viewport } from './viewport';

export interface Ruler {
  /** Labeled ticks. */
  major: { time: number; label: string }[];
  /** Times of the ticks between them. */
  minor: number[];
}

/** Smallest distance between two labeled ticks, and the free space beside a label. */
const MIN_MAJOR_GAP = 80;
const LABEL_GAP = 20;
const MIN_MINOR_GAP = 7;

/** 1, 2, 5, 10, 20, ... */
function niceStep(index: number): number {
  return [1, 2, 5][index % 3] * 10 ** Math.floor(index / 3);
}

function multiples(step: number, viewport: Viewport): number[] {
  const times: number[] = [];
  for (let n = Math.ceil(viewport.start / step); n * step <= viewport.end; n++) {
    times.push(n * step);
  }
  return times;
}

/** Ticks at round times, far enough apart for their labels. All labels share one unit. */
export function layoutRuler(
  viewport: Viewport,
  width: number,
  timescale: WaveTimescale,
  charWidth: number
): Ruler {
  const scale = pixelsPerStep(viewport, width);
  if (scale === 0) {
    return { major: [{ time: viewport.start, label: formatTime(0, timescale) }], minor: [] };
  }
  const unit = fittingUnit(Math.floor(viewport.end), timescale);
  const label = (time: number): string => formatTime(time, timescale, unit);
  const fits = (step: number): boolean => {
    const gap = step * scale;
    // The last tick, and the one before it: either can have the longer fraction.
    const last = Math.floor(viewport.end / step) * step;
    const longest = Math.max(label(last).length, label(Math.max(0, last - step)).length);
    return gap >= MIN_MAJOR_GAP && gap >= longest * charWidth + LABEL_GAP;
  };
  let index = 0;
  while (!fits(niceStep(index))) {
    index += 1;
  }
  const step = niceStep(index);
  const minorStep = step / (index % 3 === 1 ? 4 : 5);
  const showMinor = Number.isInteger(minorStep) && minorStep * scale >= MIN_MINOR_GAP;
  return {
    major: multiples(step, viewport).map((time) => ({ time, label: label(time) })),
    minor: showMinor ? multiples(minorStep, viewport).filter((time) => time % step !== 0) : [],
  };
}
