import { LAYOUT_COLORS, type LayoutColor } from '../../../shared/waveLayout';

/** The colors of the canvas, defined as custom properties in waveform.css from the theme. */
export interface Palette {
  background: string;
  selection: string;
  /** Behind the header of a group. */
  group: string;
  grid: string;
  rulerText: string;
  tick: string;
  text: string;
  muted: string;
  scalar: string;
  lane: string;
  unknown: string;
  highZ: string;
  /** Those that the user can give to a wave. */
  colors: Record<LayoutColor, string>;
  fontFamily: string;
}

export function readPalette(element: HTMLElement): Palette {
  const style = getComputedStyle(element);
  const read = (name: string): string => style.getPropertyValue(`--wave-${name}`).trim();
  return {
    background: read('background'),
    selection: read('selection'),
    group: read('group'),
    grid: read('grid'),
    rulerText: read('ruler-text'),
    tick: read('tick'),
    text: read('text'),
    muted: read('muted'),
    scalar: read('scalar'),
    lane: read('lane'),
    unknown: read('unknown'),
    highZ: read('high-z'),
    colors: Object.fromEntries(
      LAYOUT_COLORS.map((color) => [color, read(`color-${color}`)])
    ) as Palette['colors'],
    fontFamily: read('font'),
  };
}
