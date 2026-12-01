/** Instance blocks and expanded hierarchy frames as native SVG, mirroring InstanceNode, FrameNode and NodeHeader. */

import type { SystemInstance } from '../../domain/systemGraph';
import type { NodeChange, PinChangeMark } from '../../webview/systemDiagram/changeMarks';
import type { NodeDomains } from '../../webview/systemDiagram/clocks/domainView';
import { hasCrossingEnd, type PinMark } from '../../webview/systemDiagram/clocks/nodeView';
import type {
  FrameNodeData,
  InstanceNodeData,
  PinRow,
} from '../../webview/systemDiagram/layout/diagramTypes';
import { HEADER_HEIGHT, PIN_ROW_HEIGHT } from '../../webview/systemDiagram/layout/pinRows';
import { instanceSubtitle } from '../../webview/systemDiagram/model';
import {
  BADGE_GAP,
  blockBorder,
  domainStripSvg,
  frequencySvg,
  headerBadge,
  headerBadgeSvg,
  markColor,
  selectionRing,
} from './decorSvg';
import {
  borderDash,
  changeBorder,
  changeHeaderItems,
  GHOST_BODY_OPACITY,
  isGhost,
  pinChangeColor,
  type HeaderItem,
} from './changeSvg';
import type { Palette } from './palette';
import { badgeSvg, markerSvg } from './pinSvg';
import { element } from './svg';
import { truncateEnd, WEIGHT_FACES } from './textMetrics';
import { drawText } from './textSvg';

const NODE_BORDER = 1;
const FRAME_BORDER = 2;
const HEADER_PADDING_X = 8;
const TOGGLE_SIZE = 16;
const TOGGLE_GAP = 6;
/** Title line is 16 px tall at the top of the header padding; the subtitle line is 14 px below it. */
const TITLE_CENTER = 8;
const SUBTITLE_CENTER = 16 + 7;
const HEADER_PADDING_Y = 3;
/** Pin label inset from its border, inside the 1 px border (9 px) or frame (10 px). */
const ROW_TEXT_INSET = 9;
const FRAME_LABEL_INSET = 12;
/** Frame pin labels sit in a 14 px line ending 2 px above the pin height: its centre is 9 px above. */
const FRAME_LABEL_CENTER_ABOVE_PIN = 9;

interface BlockBox {
  width: number;
  /** Border thickness: 1 for a block, 2 for a frame. */
  border: number;
  /** Corner radius of the header band's top corners. */
  headRadius: number;
}

/** The header band: fill, rounded top corners, and the 1 px line under it. */
function headerBand(box: BlockBox, palette: Palette): string {
  const { width, border, headRadius: r } = box;
  const left = border;
  const right = width - border;
  const bottom = border + HEADER_HEIGHT;
  return [
    element('path', {
      d: `M${left},${bottom} V${border + r} a${r},${r} 0 0 1 ${r},${-r} H${right - r} a${r},${r} 0 0 1 ${r},${r} V${bottom} Z`,
      fill: palette.nodeHeadFill,
    }),
    element('line', {
      x1: left,
      y1: bottom - 0.5,
      x2: right,
      y2: bottom - 0.5,
      stroke: palette.nodeLine.color,
      'stroke-opacity': palette.nodeLine.opacity,
    }),
  ].join('');
}

/** The boxed [+] / [-] button of a hierarchy block header. */
function toggleSvg(x: number, centerY: number, expanded: boolean, palette: Palette): string {
  const half = 4;
  const cx = x + TOGGLE_SIZE / 2;
  const line = (x1: number, y1: number, x2: number, y2: number) =>
    element('line', { x1, y1, x2, y2, stroke: palette.foreground, 'stroke-width': 1.2 });
  return [
    element('rect', {
      x: x + 0.5,
      y: centerY - TOGGLE_SIZE / 2 + 0.5,
      width: TOGGLE_SIZE - 1,
      height: TOGGLE_SIZE - 1,
      rx: 2.5,
      fill: 'none',
      stroke: palette.nodeLine.color,
      'stroke-opacity': palette.nodeLine.opacity,
    }),
    line(cx - half, centerY, cx + half, centerY),
    expanded ? '' : line(cx, centerY - half, cx, centerY + half),
  ].join('');
}

/** The items ending the title row, left to right: the marks of a comparison, then the domain count. */
function headerItems(
  change: NodeChange | undefined,
  domains: NodeDomains | undefined,
  palette: Palette
): HeaderItem[] {
  const count = headerBadge(domains);
  return [
    ...changeHeaderItems(change, palette),
    ...(count
      ? [
          {
            width: count.width,
            svg: (right: number, centerY: number) => headerBadgeSvg(count, right, centerY, palette),
          },
        ]
      : []),
  ];
}

/** Title (with the expand toggle of a hierarchy block) and subtitle of the header. */
function headerText(
  instance: SystemInstance,
  cellCount: number,
  box: BlockBox,
  expanded: boolean,
  palette: Palette,
  data: { domains?: NodeDomains; change?: NodeChange }
): string {
  const top = box.border + HEADER_PADDING_Y;
  const left = box.border + HEADER_PADDING_X;
  // The ghost of a removed hierarchy is one block: no expand toggle, as in NodeHeader.
  const ghost = isGhost(data.change);
  const isHier = instance.kind === 'hier' && !ghost;
  const nameX = left + (isHier ? TOGGLE_SIZE + TOGGLE_GAP : 0);
  const textWidth = box.width - 2 * (box.border + HEADER_PADDING_X);
  const subtitle = instanceSubtitle(instance, cellCount, ghost);
  const items = headerItems(data.change, data.domains, palette);
  const itemsWidth = items.reduce((sum, item) => sum + item.width + BADGE_GAP, 0);
  let right = box.width - box.border - HEADER_PADDING_X;
  const itemsSvg = [...items].reverse().map((item) => {
    const drawn = item.svg(right, top + TITLE_CENTER);
    right -= item.width + BADGE_GAP;
    return drawn;
  });
  return [
    isHier ? toggleSvg(left, top + TITLE_CENTER, expanded, palette) : '',
    drawText(
      nameX,
      top + TITLE_CENTER,
      truncateEnd(instance.name, textWidth - (nameX - left) - itemsWidth, WEIGHT_FACES.semibold),
      { ...WEIGHT_FACES.semibold, fill: palette.foreground, ...(ghost && { strike: true }) }
    ),
    ...itemsSvg,
    subtitle === ''
      ? ''
      : drawText(
          left,
          top + SUBTITLE_CENTER,
          truncateEnd(subtitle, textWidth, WEIGHT_FACES.subtitle),
          { ...WEIGHT_FACES.subtitle, fill: palette.descriptionForeground }
        ),
  ].join('');
}

function pinLabel(
  x: number,
  centerY: number,
  row: PinRow,
  east: boolean,
  palette: Palette,
  mark?: PinMark,
  change?: PinChangeMark
): string {
  const crossing = mark?.crossing === true;
  const changeColor = pinChangeColor(change, palette);
  return drawText(x, centerY, row.label, {
    ...WEIGHT_FACES.normal,
    ...((crossing || changeColor !== undefined) && { face: 'sans600' as const }),
    fill: crossing
      ? palette.warning
      : (changeColor ?? (row.unconnected ? palette.descriptionForeground : palette.foreground)),
    italic: row.unconnected,
    anchor: east ? 'end' : 'start',
    ...(change?.kind === 'removed' && { strike: true }),
  });
}

/** Marker, frequency label, name and net badge of one pin row; `cy` is the wire height. */
function pinParts(
  row: PinRow,
  place: { edgeX: number; border: number; labelX: number; cy: number; labelCy: number },
  marks: { mark?: PinMark; change?: PinChangeMark },
  palette: Palette
): string[] {
  const { mark, change } = marks;
  const east = row.side === 'east';
  return [
    markerSvg(
      place.edgeX,
      place.cy,
      {
        ...row,
        hollow: row.unconnected,
        color: markColor(mark, palette),
        unknownDirection: row.direction === 'unknown',
      },
      palette
    ),
    frequencySvg(
      mark,
      {
        side: row.side,
        edgeX: place.edgeX,
        border: place.border,
        centerY: place.cy,
        hasBadge: row.badge !== undefined,
      },
      palette
    ),
    pinLabel(place.labelX, place.labelCy, row, east, palette, mark, change),
    row.badge ? badgeSvg(row.badge, palette) : '',
  ];
}

/**
 * A pin that only the base has, while its ghost is not drawn: it keeps its row, empty, so no block
 * moves (InstanceNode and FrameNode do the same).
 */
const hiddenGhostRow = (data: InstanceNodeData | FrameNodeData, row: PinRow): boolean =>
  row.ghost === true && data.change?.pins?.[row.name]?.kind !== 'removed';

/** The domain mark and the comparison mark of the pin `row` of a block. */
function pinMarks(data: InstanceNodeData | FrameNodeData, row: PinRow) {
  return { mark: data.pinMarks?.[row.name], change: data.change?.pins?.[row.name] };
}

/** An instance block, drawn in its own coordinates (origin at the node's top-left). */
export function instanceSvg(
  data: InstanceNodeData,
  height: number,
  palette: Palette,
  selected = false
): string {
  const { width } = data;
  const box: BlockBox = { width, border: NODE_BORDER, headRadius: 3 };
  const marked = changeBorder(data.change, selected, palette);
  const border = marked
    ? { color: marked.color, opacity: 1 }
    : blockBorder(palette, selected, hasCrossingEnd(data.pinMarks));
  const parts = [
    selected ? selectionRing({ width, height }, 1, 3.5, palette) : '',
    marked?.line === 'solid' ? selectionRing({ width, height }, 1, 3.5, palette, marked.color) : '',
    element('rect', {
      x: 0.5,
      y: 0.5,
      width: width - 1,
      height: height - 1,
      rx: 3.5,
      fill: palette.nodeFill,
      stroke: border.color,
      'stroke-opacity': border.opacity,
      'stroke-dasharray':
        borderDash(marked, NODE_BORDER) ?? (data.instance.kind === 'blackbox' ? '4 3' : undefined),
    }),
    headerBand(box, palette),
    data.domains ? domainStripSvg(data.domains.segments, box, palette) : '',
    headerText(data.instance, data.cellCount, box, false, palette, data),
  ];
  if (data.instance.kind === 'hier') {
    parts.push(
      element('rect', {
        x: 4.5,
        y: 4.5,
        width: width - 9,
        height: height - 9,
        rx: 1.5,
        fill: 'none',
        stroke: palette.nodeLine.color,
        'stroke-opacity': palette.nodeLine.opacity,
        'stroke-dasharray': '3 3',
      })
    );
  }
  const pins: string[] = [];
  for (const rows of [data.west, data.east]) {
    rows.forEach((row, index) => {
      if (hiddenGhostRow(data, row)) {
        return;
      }
      const east = row.side === 'east';
      const cy = NODE_BORDER + HEADER_HEIGHT + index * PIN_ROW_HEIGHT + PIN_ROW_HEIGHT / 2;
      const place = {
        edgeX: east ? width : 0,
        border: NODE_BORDER,
        labelX: east ? width - ROW_TEXT_INSET - NODE_BORDER : NODE_BORDER + ROW_TEXT_INSET,
        cy,
        labelCy: cy,
      };
      pins.push(...pinParts(row, place, pinMarks(data, row), palette));
    });
  }
  // The body of a ghost (its pins) is dimmed; the header stays at full strength.
  parts.push(
    isGhost(data.change) ? `<g opacity="${GHOST_BODY_OPACITY}">${pins.join('')}</g>` : pins.join('')
  );
  return parts.join('');
}

/** An expanded hierarchy block: a frame with the header on top and its pins on the border. */
export function frameSvg(
  data: FrameNodeData,
  size: { width: number; height: number },
  palette: Palette,
  selected = false
): string {
  const { width, height } = size;
  const box: BlockBox = { width, border: FRAME_BORDER, headRadius: 4 };
  const marked = changeBorder(data.change, selected, palette);
  const border = marked
    ? { color: marked.color, opacity: 1 }
    : blockBorder(palette, selected, false);
  const parts = [
    selected ? selectionRing(size, 0.5, 6, palette) : '',
    marked?.line === 'solid' ? selectionRing(size, 1, 6, palette, marked.color) : '',
    element('rect', {
      x: 1,
      y: 1,
      width: width - 2,
      height: height - 2,
      rx: 5,
      fill: palette.frameFill.color,
      'fill-opacity': palette.frameFill.opacity,
      stroke: border.color,
      'stroke-opacity': border.opacity,
      'stroke-width': FRAME_BORDER,
      'stroke-dasharray': borderDash(marked, FRAME_BORDER),
    }),
    headerBand(box, palette),
    data.domains ? domainStripSvg(data.domains.segments, box, palette) : '',
    headerText(data.instance, data.cellCount, box, true, palette, data),
  ];
  for (const rows of [data.west, data.east]) {
    for (const row of rows) {
      if (hiddenGhostRow(data, row)) {
        continue;
      }
      const east = row.side === 'east';
      const place = {
        edgeX: east ? width : 0,
        border: FRAME_BORDER,
        labelX: east ? width - FRAME_LABEL_INSET : FRAME_LABEL_INSET,
        cy: row.y,
        labelCy: row.y - FRAME_LABEL_CENTER_ABOVE_PIN,
      };
      parts.push(...pinParts(row, place, pinMarks(data, row), palette));
    }
  }
  return parts.join('');
}
