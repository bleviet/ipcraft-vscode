/** Where the marks of the cursors are in the ruler. All numbers are CSS pixels. */

import { isVisible, timeToColumn, type Viewport } from './viewport';

/** Widths of the line of a cursor and of its number, which starts or ends with the line. */
const LINE_WIDTH = 1;
const BADGE_WIDTH = 12;
const ARROW_WIDTH = 5;
/** What must show of the line on both sides of the text. */
const MIN_LINE = 10;

/** The line with the time between the cursors, like a dimension in a technical drawing. */
export interface CursorSpan {
  left: number;
  right: number;
  hasLeftArrow: boolean;
  hasRightArrow: boolean;
  textLeft: number;
}

/**
 * The left end of the pixel column in which the waves show `time`; null when it is out of view.
 *
 * @param ratio pixels of the screen in a CSS pixel.
 */
export function cursorX(
  viewport: Viewport,
  width: number,
  ratio: number,
  time: number
): number | null {
  if (!isVisible(viewport, time)) {
    return null;
  }
  const pixels = Math.round(width * ratio);
  // The end of the range is one column past the last one.
  return Math.min(timeToColumn(viewport, pixels, time), pixels - 1) / ratio;
}

/** From the left end of the number to the line, when it stands at the left. */
const FLIP = BADGE_WIDTH - LINE_WIDTH;

/**
 * Whether the number of each cursor stands at the left of its line: without room at the right,
 * where the other number can have taken it.
 */
export function flippedBadges(xs: readonly (number | null)[], width: number): boolean[] {
  const isAtEnd = (x: number | null): x is number => x !== null && x + BADGE_WIDTH > width;
  return xs.map((x, index) => {
    const other = xs[1 - index];
    return (
      isAtEnd(x) || (x !== null && isAtEnd(other) && x <= other && x + BADGE_WIDTH > other - FLIP)
    );
  });
}

/**
 * Places the line between two cursors, of which one can be out of view (null), and its text: in
 * the middle, or beside a cursor when there is too little room.
 *
 * @param leftX the cursor with the earlier time.
 */
export function layoutCursorSpan(
  leftX: number | null,
  rightX: number | null,
  width: number,
  textWidth: number
): CursorSpan {
  const [isLeftFlipped, isRightFlipped] = flippedBadges([leftX, rightX], width);
  /** Where the numbers start. */
  const leftBadge = (leftX ?? 0) - (isLeftFlipped ? FLIP : 0);
  const rightBadge = (rightX ?? width) - (isRightFlipped ? FLIP : 0);
  const left = leftX === null ? 0 : leftBadge + BADGE_WIDTH;
  const right = Math.max(left, rightBadge);
  const hasArrows = right - left >= 2 * ARROW_WIDTH;
  const span = {
    left,
    right,
    hasLeftArrow: hasArrows && leftX !== null,
    hasRightArrow: hasArrows && rightX !== null,
  };
  if (right - left >= textWidth + 2 * MIN_LINE) {
    return { ...span, textLeft: Math.round((left + right - textWidth) / 2) };
  }
  const besideRight = rightBadge + BADGE_WIDTH;
  const besideLeft = Math.max(0, leftBadge - textWidth);
  return { ...span, textLeft: besideRight + textWidth <= width ? besideRight : besideLeft };
}
