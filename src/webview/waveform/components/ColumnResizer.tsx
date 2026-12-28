import React, { useRef } from 'react';

interface ColumnResizerProps {
  label: string;
  value: number;
  min: number;
  max: number;
  onChange: (value: number) => void;
  style?: React.CSSProperties;
}

const KEY_STEP = 16;

/** Draggable, keyboard-operable separator on the right edge of a column. */
export function ColumnResizer({ label, value, min, max, onChange, style }: ColumnResizerProps) {
  /** Pointer position minus column width, while dragging. */
  const offset = useRef<number | null>(null);
  const resize = (next: number): void => onChange(Math.min(Math.max(next, min), max));
  return (
    <div
      role="separator"
      tabIndex={0}
      aria-label={label}
      aria-orientation="vertical"
      aria-valuenow={value}
      aria-valuemin={min}
      aria-valuemax={max}
      className="wave-resizer"
      style={style}
      onPointerDown={(event) => {
        event.preventDefault();
        event.currentTarget.setPointerCapture(event.pointerId);
        offset.current = event.clientX - value;
      }}
      onPointerMove={(event) => {
        if (offset.current !== null) {
          resize(event.clientX - offset.current);
        }
      }}
      onLostPointerCapture={() => {
        offset.current = null;
      }}
      onKeyDown={(event) => {
        if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
          event.preventDefault();
          resize(value + (event.key === 'ArrowLeft' ? -KEY_STEP : KEY_STEP));
        }
      }}
    />
  );
}
