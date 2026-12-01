import React from 'react';
import { categoryColor } from './colors';
import type { NetCategory } from '../../domain/systemGraph';
import {
  CIRCLE_MARKER,
  diamondDiagonal,
  SQUARE_MARKER,
  SQUARE_MARKER_RADIUS,
} from '../../shared/pinGlyph';

interface PinMarkerProps {
  isInterface: boolean;
  category?: NetCategory;
  /** Hollow (node-colored fill, colored stroke) for a pin with no nets. */
  hollow?: boolean;
  /** Overrides the category color: the clock domain of a clock pin in the domain mode. */
  color?: string;
  /** The pin has no known direction: drawn as a diamond. */
  unknownDirection?: boolean;
  /** Border the marker sits on. */
  side: 'west' | 'east';
  /** Gap between the positioned parent's edge and the node's outer edge. */
  inset?: number;
  top?: number | string;
}

/**
 * Pin marker centred on the block border: 8 px square for interfaces, 6 px circle for signals, and a
 * diamond (a rotated square) for a pin of unknown direction.
 */
export function PinMarker({
  isInterface,
  category,
  hollow,
  color: override,
  unknownDirection,
  side,
  inset = 1,
  top = '50%',
}: PinMarkerProps) {
  const size = isInterface ? SQUARE_MARKER : CIRCLE_MARKER;
  const color = override ?? categoryColor(category);
  const box = unknownDirection ? diamondDiagonal(size) / Math.SQRT2 : size;
  return (
    <span
      aria-hidden="true"
      className="sd-pin-marker"
      style={{
        [side === 'west' ? 'left' : 'right']: -(box / 2) - inset,
        top,
        width: box,
        height: box,
        marginTop: -box / 2,
        borderRadius: unknownDirection ? 0 : isInterface ? SQUARE_MARKER_RADIUS : '50%',
        transform: unknownDirection ? 'rotate(45deg)' : undefined,
        boxSizing: 'border-box',
        background: hollow ? 'var(--vscode-editor-background)' : color,
        border: hollow ? `1.5px solid ${color}` : undefined,
      }}
    />
  );
}
