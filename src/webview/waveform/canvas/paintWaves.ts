import type { WaveTimescale } from '../../../shared/messages/waveform';
import { HEADER_HEIGHT, ROW_HEIGHT, visibleRows } from '../logic/rowGeometry';
import { isLoaded } from '../logic/rowView';
import { layoutRuler } from '../logic/ruler';
import { timeToColumn, type Viewport } from '../logic/viewport';
import type { WaveRows } from '../logic/waveRows';
import { paintRow, type RowPainter } from './paintRow';
import type { Palette } from './palette';

/** What the canvas shows. Sizes are CSS pixels. */
export interface WaveScene {
  rows: WaveRows;
  timescale: WaveTimescale;
  viewport: Viewport;
  scrollTop: number;
  width: number;
  height: number;
}

const FONT_SIZE = 12;
const RULER_FONT_SIZE = 11;
const RULER_LABEL_OFFSET = 5;
/** Center of the labels; the badges of the cursors have the space above. */
const RULER_LABEL_CENTER = 20;
const NOTE_OFFSET = 8;
const MAJOR_TICK = 10;
const MINOR_TICK = 5;

/** Fits the backing store to the screen's pixels; the element keeps its size in CSS pixels. */
function fitCanvas(canvas: HTMLCanvasElement, scene: WaveScene, ratio: number): void {
  const width = Math.round(scene.width * ratio);
  const height = Math.round(scene.height * ratio);
  if (canvas.width !== width || canvas.height !== height) {
    canvas.width = width;
    canvas.height = height;
    canvas.style.width = `${width / ratio}px`;
    canvas.style.height = `${height / ratio}px`;
  }
}

/** Draws the ruler and the visible rows. The canvas stays in place while the rows scroll. */
export function paintWaves(
  canvas: HTMLCanvasElement,
  scene: WaveScene,
  palette: Palette,
  ratio: number
): void {
  fitCanvas(canvas, scene, ratio);
  const context = canvas.getContext('2d', { alpha: false });
  if (!context) {
    return;
  }
  const rulerBottom = Math.round(HEADER_HEIGHT * ratio);
  const rowHeight = Math.round(ROW_HEIGHT * ratio);
  const topOf = (index: number): number =>
    Math.round((HEADER_HEIGHT + index * ROW_HEIGHT - scene.scrollTop) * ratio);

  context.fillStyle = palette.background;
  context.fillRect(0, 0, canvas.width, canvas.height);
  const { first, end } = visibleRows(
    scene.scrollTop,
    scene.height - HEADER_HEIGHT,
    ROW_HEIGHT,
    scene.rows.count
  );
  context.fillStyle = palette.selection;
  for (let index = first; index < end; index++) {
    if (scene.rows.isSelected(index)) {
      context.fillRect(0, topOf(index), canvas.width, topOf(index + 1) - topOf(index));
    }
  }
  context.fillStyle = palette.background;
  context.fillRect(0, 0, canvas.width, rulerBottom);
  context.textBaseline = 'middle';
  paintRuler(context, canvas, scene, palette, ratio);

  context.save();
  context.beginPath();
  context.rect(0, rulerBottom, canvas.width, canvas.height - rulerBottom);
  context.clip();
  context.font = `${FONT_SIZE * ratio}px ${palette.fontFamily}`;
  const painter: RowPainter = {
    context,
    palette,
    ratio,
    width: canvas.width,
    charWidth: context.measureText('0').width,
  };
  for (let index = first; index < end; index++) {
    const row = scene.rows.viewAt(index);
    if (!row) {
      // The header of a group stays empty.
      if (scene.rows.rowAt(index).entry.kind === 'divider') {
        context.fillStyle = palette.muted;
        const middle = topOf(index) + Math.round(rowHeight / 2);
        context.fillRect(0, middle, canvas.width, Math.max(1, Math.round(ratio)));
      }
      continue;
    }
    if (isLoaded(row)) {
      const color = scene.rows.colorAt(index);
      const chosen = color && palette.colors[color];
      paintRow(painter, row, scene.viewport, topOf(index), rowHeight, chosen);
    } else {
      context.fillStyle = palette.muted;
      context.fillText(
        row.note ?? '',
        NOTE_OFFSET * ratio,
        topOf(index) + Math.round(rowHeight / 2)
      );
    }
  }
  context.restore();
}

/** Draws the time ruler and the grid lines that run down from its labeled ticks. */
function paintRuler(
  context: CanvasRenderingContext2D,
  canvas: HTMLCanvasElement,
  scene: WaveScene,
  palette: Palette,
  ratio: number
): void {
  context.font = `${RULER_FONT_SIZE * ratio}px ${palette.fontFamily}`;
  const charWidth = context.measureText('0').width;
  const ruler = layoutRuler(
    scene.viewport,
    canvas.width / ratio,
    scene.timescale,
    charWidth / ratio
  );
  const line = Math.max(1, Math.round(ratio));
  const bottom = Math.round(HEADER_HEIGHT * ratio);
  const columnOf = (time: number): number => timeToColumn(scene.viewport, canvas.width, time);

  context.fillStyle = palette.grid;
  for (const { time } of ruler.major) {
    context.fillRect(columnOf(time), bottom, line, canvas.height - bottom);
  }
  context.fillStyle = palette.tick;
  for (const { time } of ruler.major) {
    context.fillRect(columnOf(time), bottom - MAJOR_TICK * ratio, line, MAJOR_TICK * ratio);
  }
  for (const time of ruler.minor) {
    context.fillRect(columnOf(time), bottom - MINOR_TICK * ratio, line, MINOR_TICK * ratio);
  }
  context.fillRect(0, bottom - line, canvas.width, line);
  context.fillStyle = palette.rulerText;
  for (const { time, label } of ruler.major) {
    const x = columnOf(time) + RULER_LABEL_OFFSET * ratio;
    if (x + context.measureText(label).width <= canvas.width) {
      context.fillText(label, x, RULER_LABEL_CENTER * ratio);
    }
  }
}
