import type { WaveTimescale } from '../../../shared/messages/waveform';
import type { PinnedGroup } from '../logic/pinnedGroups';
import { HEADER_HEIGHT, ROW_HEIGHT, visibleRows } from '../logic/rowGeometry';
import { isLoaded } from '../logic/rowView';
import { layoutRuler, type Ruler } from '../logic/ruler';
import { timeToColumn, type Viewport } from '../logic/viewport';
import type { WaveRows } from '../logic/waveRows';
import { paintRow, type RowPainter } from './paintRow';
import type { Palette } from './palette';

/** What the canvas shows. Sizes are CSS pixels. */
export interface WaveScene {
  rows: WaveRows;
  /** The headers above the rows, the outermost first. */
  pinned: readonly PinnedGroup[];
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

/** The background of a selected row or the header of a group. Others have that of the canvas. */
function paintRowBackground(
  context: CanvasRenderingContext2D,
  { rows }: WaveScene,
  palette: Palette,
  index: number,
  top: number,
  bottom: number
): void {
  const isSelected = rows.isSelected(index);
  if (isSelected || rows.rowAt(index).entry.kind === 'group') {
    context.fillStyle = isSelected ? palette.selection : palette.group;
    context.fillRect(0, top, context.canvas.width, bottom - top);
  }
}

/**
 * Draws the ruler and the visible rows, with the pinned headers above them. The canvas stays in
 * place while the rows scroll.
 */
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
  /** A distance from the bottom of the ruler, in pixels of the screen from the top. */
  const toScreen = (y: number): number => Math.round((HEADER_HEIGHT + y) * ratio);
  const topOf = (index: number): number => toScreen(index * ROW_HEIGHT - scene.scrollTop);

  context.fillStyle = palette.background;
  context.fillRect(0, 0, canvas.width, canvas.height);
  const { first, end } = visibleRows(
    scene.scrollTop,
    scene.height - HEADER_HEIGHT,
    ROW_HEIGHT,
    scene.rows.count
  );
  for (let index = first; index < end; index++) {
    paintRowBackground(context, scene, palette, index, topOf(index), topOf(index + 1));
  }
  context.fillStyle = palette.background;
  context.fillRect(0, 0, canvas.width, rulerBottom);
  context.textBaseline = 'middle';
  const ruler = rulerOf(context, scene, palette, ratio);
  const line = Math.max(1, Math.round(ratio));
  /** The lines that run down from the labeled ticks. */
  const paintGrid = (top: number, bottom: number): void => {
    context.fillStyle = palette.grid;
    for (const { time } of ruler.major) {
      const x = timeToColumn(scene.viewport, canvas.width, time);
      context.fillRect(x, top, line, bottom - top);
    }
  };
  paintGrid(rulerBottom, canvas.height);
  paintRuler(context, ruler, scene, palette, ratio);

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
      // The header of a group has only its background.
      if (scene.rows.rowAt(index).entry.kind === 'divider') {
        context.fillStyle = palette.muted;
        const middle = topOf(index) + Math.round(rowHeight / 2);
        context.fillRect(0, middle, canvas.width, line);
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
  // The outermost last, so that the others slide behind it.
  for (let level = scene.pinned.length - 1; level >= 0; level--) {
    const { index, top: pinnedTop } = scene.pinned[level];
    const top = toScreen(pinnedTop);
    const bottom = toScreen(pinnedTop + ROW_HEIGHT);
    context.fillStyle = palette.background;
    context.fillRect(0, top, canvas.width, bottom - top);
    paintRowBackground(context, scene, palette, index, top, bottom);
    paintGrid(top, bottom);
    if (level === scene.pinned.length - 1) {
      // Goes on with the one in the table.
      context.fillStyle = palette.tick;
      context.fillRect(0, bottom - line, canvas.width, line);
    }
  }
  context.restore();
}

/** Lays out the ruler, and sets the font of its labels. */
function rulerOf(
  context: CanvasRenderingContext2D,
  scene: WaveScene,
  palette: Palette,
  ratio: number
): Ruler {
  context.font = `${RULER_FONT_SIZE * ratio}px ${palette.fontFamily}`;
  const charWidth = context.measureText('0').width;
  const width = context.canvas.width / ratio;
  return layoutRuler(scene.viewport, width, scene.timescale, charWidth / ratio);
}

/** Draws the time ruler. */
function paintRuler(
  context: CanvasRenderingContext2D,
  ruler: Ruler,
  scene: WaveScene,
  palette: Palette,
  ratio: number
): void {
  const { canvas } = context;
  const line = Math.max(1, Math.round(ratio));
  const bottom = Math.round(HEADER_HEIGHT * ratio);
  const columnOf = (time: number): number => timeToColumn(scene.viewport, canvas.width, time);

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
