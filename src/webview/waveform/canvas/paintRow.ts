/** Paints the wave of one row. All positions are whole device pixels. */

import type { WaveSignalData } from '../../../shared/messages/waveform';
import type { LoadedRow } from '../logic/rowView';
import {
  collectEventColumns,
  collectSegments,
  createSegmentBuffer,
  DENSE,
} from '../logic/segments';
import { isHigh, type ValueTexts } from '../logic/valueFormat';
import { EMPTY, HIGH_Z, KNOWN, UNKNOWN } from '../logic/valueState';
import type { Viewport } from '../logic/viewport';
import { startBlocks, type BlockStrip, type BlockStyle } from './blockStrip';
import type { Palette } from './palette';

export interface RowPainter {
  context: CanvasRenderingContext2D;
  palette: Palette;
  /** Device pixels per CSS pixel. */
  ratio: number;
  /** Width of the waves. */
  width: number;
  /** Width of one character of the canvas font. */
  charWidth: number;
}

/** Vertical positions of a wave. */
interface Levels {
  high: number;
  middle: number;
  low: number;
}

/** Space above and below the wave, and sizes of a lane, in CSS pixels. */
const ROW_PADDING = 4;
const LANE_SLANT = 3;
const TEXT_PADDING = 6;
const DENSE_OPACITY = 0.55;
const DENSE_STATE_OPACITY = 0.85;
const SHORT_LANE_OPACITY = 0.3;
const LANE_FILL_OPACITY = 0.08;

/** Widths in CSS pixels below which neighboring pieces of a row merge into one block. */
const MIN_SCALAR_WIDTH = 3;
const MIN_LANE_WIDTH = 4;
/** Width in CSS pixels from which a lane has an outline; shorter ones are all slant. */
const MIN_OUTLINE_WIDTH = 8;

/** Every state that draws something, at the index of its value. */
const STATES = [KNOWN, HIGH_Z, UNKNOWN];

/** The pieces of the row being painted, reused for every row. */
const segments = createSegmentBuffer();

function stateColor(palette: Palette, state: number, known: string): string {
  if (state === UNKNOWN) {
    return palette.unknown;
  }
  return state === HIGH_Z ? palette.highZ : known;
}

function lineWidth(ratio: number): number {
  return Math.max(1, Math.round(ratio));
}

/** @param color what the user has chosen for the wave; undefined for the one of its kind. */
export function paintRow(
  painter: RowPainter,
  row: LoadedRow,
  viewport: Viewport,
  top: number,
  height: number,
  color: string | undefined
): void {
  const { ratio, width, palette } = painter;
  const { data } = row;
  const padding = Math.round(ROW_PADDING * ratio);
  const levels: Levels = {
    high: top + padding,
    middle: top + Math.round(height / 2),
    low: top + height - padding,
  };
  if (data.kind === 'event') {
    collectEventColumns(data.times, viewport, width, segments);
    paintEvents(painter, levels, color ?? palette.lane);
  } else if (data.kind !== 'beats' && row.isScalar) {
    collectSegments(data, viewport, width, MIN_SCALAR_WIDTH * ratio, segments);
    paintScalar(painter, data, levels, color ?? palette.scalar);
  } else {
    collectSegments(data, viewport, width, MIN_LANE_WIDTH * ratio, segments);
    paintLanes(painter, row.values, levels, color ?? palette.lane);
  }
}

/** Where the styles of a short lane and of its change start in `blockStyles`, one per state. */
const SHORT_LANE_STYLES = STATES.length;
const SHORT_LANE_CHANGE_STYLES = 2 * STATES.length;

function blockStyles(palette: Palette, known: string): BlockStyle[] {
  const colors = STATES.map((state) => stateColor(palette, state, known));
  return [
    // Stronger when not known: it can be a single pixel column between known blocks.
    ...colors.map((color, state) => ({
      color,
      opacity: state === KNOWN ? DENSE_OPACITY : DENSE_STATE_OPACITY,
    })),
    ...colors.map((color) => ({ color, opacity: SHORT_LANE_OPACITY })),
    ...colors.map((color) => ({ color, opacity: 1 })),
  ];
}

/** Whether a piece is one value too short for the outline of a lane. */
function isShortLane(piece: number, ratio: number): boolean {
  const width = segments.to[piece] - segments.from[piece];
  return segments.index[piece] !== DENSE && width < MIN_OUTLINE_WIDTH * ratio;
}

/**
 * Paints what has no shape of its own: the pieces that stand for several values and, with
 * `shortLanes`, those too short for an outline, which get a stronger line at their change.
 */
function paintBlocks(
  painter: RowPainter,
  known: string,
  levels: Levels,
  shortLanes: boolean
): void {
  const { context, palette, ratio, width } = painter;
  let blocks: BlockStrip | null = null;
  for (let i = 0; i < segments.count; i++) {
    const isDense = segments.index[i] === DENSE;
    if (segments.state[i] === EMPTY || (!isDense && !(shortLanes && isShortLane(i, ratio)))) {
      continue;
    }
    blocks ??= startBlocks(width, blockStyles(palette, known));
    const from = segments.from[i];
    const style = segments.state[i];
    if (isDense) {
      blocks?.add(from, segments.to[i], style);
    } else {
      blocks?.add(from, segments.to[i], SHORT_LANE_STYLES + style);
      blocks?.add(from, from + lineWidth(ratio), SHORT_LANE_CHANGE_STYLES + style);
    }
  }
  blocks?.paint(context, levels.high, levels.low);
}

function paintScalar(
  painter: RowPainter,
  data: WaveSignalData,
  levels: Levels,
  color: string
): void {
  const { context, palette, ratio } = painter;
  const line = lineWidth(ratio);
  paintBlocks(painter, color, levels, false);
  /** Level the line comes from; null after a dense block, which has no level. */
  let previous: number | null = null;
  for (let i = 0; i < segments.count; i++) {
    if (segments.index[i] === DENSE) {
      previous = null;
      continue;
    }
    const from = segments.from[i];
    const state = segments.state[i];
    const known = isHigh(data, segments.index[i]) ? levels.high : levels.low - line;
    const level = state === KNOWN ? known : levels.middle;
    context.fillStyle = stateColor(palette, state, color);
    if (previous !== null && previous !== level) {
      const upper = Math.min(previous, level);
      // No wider than its value: the next column may be a block with an unknown state.
      const edge = Math.min(line, segments.to[i] - from);
      context.fillRect(from, upper, edge, Math.abs(previous - level) + line);
    }
    context.fillRect(from, level, segments.to[i] - from, line);
    previous = level;
  }
}

function paintEvents({ context, ratio }: RowPainter, levels: Levels, color: string): void {
  context.fillStyle = color;
  for (let i = 0; i < segments.count; i++) {
    const width = Math.max(segments.to[i] - segments.from[i], lineWidth(ratio));
    context.fillRect(segments.from[i], levels.high, width, levels.low - levels.high);
  }
}

function addLane(
  outline: Path2D,
  from: number,
  to: number,
  slant: number,
  { high, middle, low }: Levels
): void {
  outline.moveTo(from, middle);
  outline.lineTo(from + slant, high);
  outline.lineTo(to - slant, high);
  outline.lineTo(to, middle);
  outline.lineTo(to - slant, low);
  outline.lineTo(from + slant, low);
  outline.closePath();
}

function paintLanes(painter: RowPainter, values: ValueTexts, levels: Levels, known: string): void {
  const { context, palette, ratio } = painter;
  const slant = LANE_SLANT * ratio;
  const line = lineWidth(ratio);
  // Half a line inward, so that lines fall on whole pixels.
  const inset = {
    high: levels.high + line / 2,
    middle: levels.middle,
    low: levels.low - line / 2,
  };
  paintBlocks(painter, known, levels, true);
  /** One outline per state, as each has its own color. */
  const outlines: (Path2D | undefined)[] = [];
  for (let i = 0; i < segments.count; i++) {
    if (segments.state[i] === EMPTY || segments.index[i] === DENSE || isShortLane(i, ratio)) {
      continue;
    }
    const from = segments.from[i];
    const to = segments.to[i];
    const outline = (outlines[segments.state[i]] ??= new Path2D());
    addLane(outline, from, to, slant, inset);
  }
  context.lineWidth = line;
  for (const state of STATES) {
    const outline = outlines[state];
    if (outline) {
      const color = stateColor(palette, state, known);
      context.fillStyle = color;
      context.strokeStyle = color;
      context.globalAlpha = LANE_FILL_OPACITY;
      context.fill(outline);
      context.globalAlpha = 1;
      context.stroke(outline);
    }
  }
  // Digits have no descender, so text looks centered a little below the middle.
  paintLaneTexts(painter, values, levels.middle + Math.round(ratio / 2));
}

/** Writes the value of each lane that has room for it, from the visible start of the lane. */
function paintLaneTexts(painter: RowPainter, values: ValueTexts, middle: number): void {
  const { context, palette, ratio, width, charWidth } = painter;
  const padding = TEXT_PADDING * ratio;
  for (let i = 0; i < segments.count; i++) {
    const index = segments.index[i];
    const from = Math.max(segments.from[i], 0);
    const room = Math.min(segments.to[i], width) - from - 2 * padding;
    if (segments.state[i] === EMPTY || index === DENSE || room < charWidth) {
      continue;
    }
    const text = values.shortText(index, Math.floor(room / charWidth));
    if (text !== null) {
      context.fillStyle = stateColor(palette, segments.state[i], palette.text);
      context.fillText(text, from + padding, middle);
    }
  }
}
