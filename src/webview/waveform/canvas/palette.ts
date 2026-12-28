/** The colors of the canvas, defined as custom properties in waveform.css from the theme. */
export interface Palette {
  background: string;
  selection: string;
  grid: string;
  rulerText: string;
  tick: string;
  text: string;
  muted: string;
  scalar: string;
  lane: string;
  unknown: string;
  highZ: string;
  fontFamily: string;
}

export function readPalette(element: HTMLElement): Palette {
  const style = getComputedStyle(element);
  const read = (name: string): string => style.getPropertyValue(`--wave-${name}`).trim();
  return {
    background: read('background'),
    selection: read('selection'),
    grid: read('grid'),
    rulerText: read('ruler-text'),
    tick: read('tick'),
    text: read('text'),
    muted: read('muted'),
    scalar: read('scalar'),
    lane: read('lane'),
    unknown: read('unknown'),
    highZ: read('high-z'),
    fontFamily: read('font'),
  };
}
