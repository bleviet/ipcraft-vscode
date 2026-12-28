import { initialColumnWidths } from '../../../../webview/waveform/logic/columnWidths';

const total = (pageWidth: number): number => {
  const { tree, name, value } = initialColumnWidths(pageWidth);
  return tree + name + value;
};

describe('initialColumnWidths', () => {
  it('uses the full widths when the waves still get half', () => {
    expect(initialColumnWidths(1200)).toEqual({ tree: 260, name: 220, value: 120 });
    expect(initialColumnWidths(2500)).toEqual({ tree: 260, name: 220, value: 120 });
  });

  it('leaves half to the waves in a narrow editor', () => {
    expect(total(1000)).toBeLessThanOrEqual(501);
    expect(total(720)).toBeLessThanOrEqual(361);
    expect(initialColumnWidths(720).value).toBeGreaterThanOrEqual(80);
  });

  it('keeps every column usable in a very narrow editor', () => {
    expect(initialColumnWidths(300)).toEqual({ tree: 140, name: 60, value: 80 });
  });
});
