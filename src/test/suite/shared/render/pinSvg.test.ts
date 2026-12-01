import { markerSvg } from '../../../../shared/render/pinSvg';
import { paletteFor } from '../../../../shared/render/palette';

const palette = paletteFor('light');

describe('markerSvg', () => {
  it('draws a square for an interface and a circle for a signal', () => {
    expect(markerSvg(10, 20, { isInterface: true }, palette)).toMatch(/^<rect /);
    expect(markerSvg(10, 20, { isInterface: false }, palette)).toMatch(/^<circle /);
  });

  it('draws a diamond centred on the pin for a pin of unknown direction', () => {
    const interfacePin = markerSvg(10, 20, { isInterface: true, unknownDirection: true }, palette);
    expect(interfacePin).toMatch(/^<polygon /);
    expect(interfacePin).toContain('points="10,15 15,20 10,25 5,20"');
    const signalPin = markerSvg(10, 20, { isInterface: false, unknownDirection: true }, palette);
    expect(signalPin).toContain('points="10,16 14,20 10,24 6,20"');
  });

  it('insets a hollow diamond corner by half the outline width times sqrt(2), as the rotated CSS border does', () => {
    const svg = markerSvg(
      10,
      20,
      { isInterface: false, unknownDirection: true, hollow: true },
      palette
    );
    expect(svg).toContain('points="10,17.06 12.94,20 10,22.94 7.06,20"');
    expect(svg).toContain('stroke-width="1.5"');
  });
});
