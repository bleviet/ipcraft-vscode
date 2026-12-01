/**
 * Pin marker sizes shared by the system viewer and the IP core canvas (and their SVG mirrors): a
 * square marks an interface or bus pin, a circle marks a single signal. Markers are centred on the
 * block border; sizes are in px and the square has a small corner radius.
 */
export const SQUARE_MARKER = 8;
export const CIRCLE_MARKER = 6;
export const SQUARE_MARKER_RADIUS = 1;

/** A pin of unknown direction is drawn as a diamond whose diagonal is the marker size plus 2 px. */
export const diamondDiagonal = (size: number): number => size + 2;
