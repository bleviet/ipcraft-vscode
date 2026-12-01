/** Pin markers, net badges and external port tags as native SVG, mirroring PinMarker, NetBadgeView and BoundaryNode. */

import type { NetCategory } from '../../domain/systemGraph';
import { CIRCLE_MARKER, diamondDiagonal, SQUARE_MARKER, SQUARE_MARKER_RADIUS } from '../pinGlyph';
import type { BoundaryNodeData } from '../../webview/systemDiagram/layout/diagramTypes';
import {
  BADGE_GAP,
  BADGE_STUB_WIDTH,
  type NetBadge,
} from '../../webview/systemDiagram/layout/netBadges';
import { BOUNDARY_HEIGHT } from '../../webview/systemDiagram/layout/elkLayout';
import { portShapePath } from '../../webview/systemDiagram/layout/portShape';
import { borderDash, changeBorder, isGhost, portSignSvg } from './changeSvg';
import { frequencySvg, markColor } from './decorSvg';
import type { Palette } from './palette';
import { element, num } from './svg';
import { drawText } from './textSvg';

const HOLLOW_STROKE = 1.5;
/** `.sd-port[data-change] .sd-port-shape`: the outline of a marked external port. */
const CHANGED_STROKE = 1.5;

export interface MarkerSpec {
  isInterface: boolean;
  category?: NetCategory;
  /** A pin with no nets: node-colored fill, colored outline. */
  hollow?: boolean;
  /** Overrides the category color: the clock domain of a clock pin in the domain mode. */
  color?: string;
  /** The pin has no known direction: drawn as a diamond. */
  unknownDirection?: boolean;
}

/**
 * A pin marker centred on `(cx, cy)`: an 8 px square for an interface, a 6 px circle for a signal,
 * a diamond for a pin of unknown direction.
 */
export function markerSvg(cx: number, cy: number, spec: MarkerSpec, palette: Palette): string {
  const size = spec.isInterface ? SQUARE_MARKER : CIRCLE_MARKER;
  const color = spec.color ?? palette.category[spec.category ?? 'signal'];
  // A CSS border sits inside the box, so the hollow outline is inset by half its width.
  const inset = spec.hollow ? HOLLOW_STROKE / 2 : 0;
  const paint = spec.hollow
    ? { fill: palette.background, stroke: color, 'stroke-width': HOLLOW_STROKE }
    : { fill: color };
  if (spec.unknownDirection) {
    // The CSS border is inset at right angles to each rotated edge, so the corners move in by inset * sqrt(2).
    const r = diamondDiagonal(size) / 2 - inset * Math.SQRT2;
    const points = `${num(cx)},${num(cy - r)} ${num(cx + r)},${num(cy)} ${num(cx)},${num(cy + r)} ${num(cx - r)},${num(cy)}`;
    return element('polygon', { points, ...paint });
  }
  if (spec.isInterface) {
    return element('rect', {
      x: cx - size / 2 + inset,
      y: cy - size / 2 + inset,
      width: size - 2 * inset,
      height: size - 2 * inset,
      rx: SQUARE_MARKER_RADIUS,
      ...paint,
    });
  }
  return element('circle', { cx, cy, r: size / 2 - inset, ...paint });
}

const BADGE_STUB_HEIGHT = 2;
const BADGE_FONT_SIZE = 10;

/** A clock or reset net label: an 8x2 color stub on the node side of the text, in the badge box. */
export function badgeSvg(badge: NetBadge, palette: Palette): string {
  const west = badge.x < 0;
  const cy = badge.y + badge.height / 2;
  const stubX = west ? badge.x + badge.width - BADGE_STUB_WIDTH : badge.x;
  const textX = west ? stubX - BADGE_GAP : badge.x + BADGE_STUB_WIDTH + BADGE_GAP;
  return [
    element('rect', {
      x: stubX,
      y: cy - BADGE_STUB_HEIGHT / 2,
      width: BADGE_STUB_WIDTH,
      height: BADGE_STUB_HEIGHT,
      rx: 1,
      fill: palette.category[badge.category],
    }),
    drawText(textX, cy, badge.text, {
      face: 'sans400',
      sizePx: BADGE_FONT_SIZE,
      fill: palette.descriptionForeground,
      anchor: west ? 'end' : 'start',
    }),
  ].join('');
}

/** An external port: a pointed tag with its marker centred on the border it connects from. */
export function boundarySvg(data: BoundaryNodeData, palette: Palette, selected = false): string {
  const east = data.side === 'east';
  const cy = BOUNDARY_HEIGHT / 2;
  const mark = data.pinMarks?.[data.pin.name];
  const marked = changeBorder(data.change, selected, palette);
  const outline = selected
    ? { color: palette.focusBorder, opacity: 1, width: 2 }
    : marked
      ? { color: marked.color, opacity: 1, width: CHANGED_STROKE }
      : mark?.crossing
        ? { color: palette.warning, opacity: 1, width: 1 }
        : { ...palette.nodeLine, width: 1 };
  return [
    element('path', {
      d: portShapePath(data.width, BOUNDARY_HEIGHT, data.pin.direction === 'inout'),
      fill: palette.nodeHeadFill,
      stroke: outline.color,
      'stroke-opacity': outline.opacity,
      'stroke-width': outline.width,
      // `.sd-port[data-change='removed'] .sd-port-shape`: the same dashes as the border of a ghost block.
      'stroke-dasharray': borderDash(marked, CHANGED_STROKE),
    }),
    markerSvg(
      east ? data.width : 0,
      cy,
      {
        isInterface: data.pin.isInterface,
        category: data.category,
        color: markColor(mark, palette),
      },
      palette
    ),
    frequencySvg(
      mark,
      {
        side: data.side,
        edgeX: east ? data.width : 0,
        border: 0,
        centerY: cy,
        hasBadge: data.badge !== undefined,
      },
      palette
    ),
    portSignSvg(data.change, { side: data.side, width: data.width, centerY: cy }, palette),
    drawText(12, cy, data.label, {
      face: 'sans600',
      sizePx: 11.5,
      fill: mark?.crossing ? palette.warning : palette.foreground,
      ...(isGhost(data.change) && { strike: true }),
    }),
    data.badge ? badgeSvg(data.badge, palette) : '',
  ].join('');
}
