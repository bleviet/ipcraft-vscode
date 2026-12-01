import React from 'react';
import { render } from '@testing-library/react';
import { PinMarker } from '../../../../webview/systemDiagram/PinMarker';

const marker = (container: HTMLElement) => container.querySelector<HTMLElement>('.sd-pin-marker')!;

describe('PinMarker', () => {
  it('is an unrotated circle for a signal', () => {
    const { container } = render(<PinMarker isInterface={false} side="west" />);
    expect(marker(container).style.width).toBe('6px');
    expect(marker(container).style.transform).toBe('');
  });

  it('is a square rotated 45 degrees for a pin of unknown direction', () => {
    const { container } = render(<PinMarker isInterface={false} unknownDirection side="west" />);
    const side = 8 / Math.SQRT2;
    expect(marker(container).style.transform).toBe('rotate(45deg)');
    expect(parseFloat(marker(container).style.width)).toBeCloseTo(side, 3);
    expect(parseFloat(marker(container).style.marginTop)).toBeCloseTo(-side / 2, 3);
    expect(marker(container).style.borderRadius).toBe('0');
  });

  it('keeps the same centre as the marker it replaces', () => {
    const { container } = render(<PinMarker isInterface unknownDirection side="east" inset={2} />);
    const side = 10 / Math.SQRT2;
    expect(parseFloat(marker(container).style.right)).toBeCloseTo(-side / 2 - 2, 3);
  });
});
