import React from 'react';
import type { LayoutColor } from '../../../shared/waveLayout';

export interface MenuSwatch {
  color: LayoutColor;
  /** All that the menu acts on has this color. */
  isChecked: boolean;
  onSelect: () => void;
}

/** The swatch that a line of them starts with by keyboard. */
export const firstSwatch = (swatches: readonly MenuSwatch[]): number =>
  Math.max(
    swatches.findIndex(({ isChecked }) => isChecked),
    0
  );

const nameOf = (color: LayoutColor): string => color[0].toUpperCase() + color.slice(1);

interface MenuSwatchesProps {
  swatches: readonly MenuSwatch[];
  /** The active one; -1 while the line is not active. */
  active: number;
  isDisabled: boolean;
  idOf: (index: number) => string;
  /** The pointer moved over one. */
  onPoint: (event: React.MouseEvent, index: number) => void;
  onSelect: (swatch: MenuSwatch) => void;
}

/** The colors in a line of a context menu, which has the focus for them. */
export function MenuSwatches(props: MenuSwatchesProps) {
  const { swatches, active, isDisabled, idOf, onPoint, onSelect } = props;
  return (
    <span role="none" className="wave-swatches">
      {swatches.map((swatch, index) => (
        <span
          key={swatch.color}
          id={idOf(index)}
          role="menuitemradio"
          aria-label={nameOf(swatch.color)}
          aria-checked={swatch.isChecked}
          aria-disabled={isDisabled}
          title={nameOf(swatch.color)}
          className="wave-swatch"
          data-color={swatch.color}
          data-active={index === active}
          onMouseMove={(event) => onPoint(event, index)}
          onClick={() => onSelect(swatch)}
        >
          {swatch.isChecked && <span aria-hidden="true" className="codicon codicon-check" />}
        </span>
      ))}
    </span>
  );
}
