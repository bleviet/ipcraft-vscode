import React from 'react';
import type { ShownDrag } from '../hooks/useRowDrag';
import { HEADER_HEIGHT, nameIndent, ROW_HEIGHT } from '../logic/rowGeometry';
import type { WaveRows } from '../logic/waveRows';

/** Behind the rows: marks the one that the dragged rows go into, if any. */
export function DropTarget({ place, width }: Pick<ShownDrag, 'place'> & { width: number }) {
  return place && place.header !== -1 ? (
    <div
      aria-hidden="true"
      className="wave-drop-target"
      style={{ top: HEADER_HEIGHT + place.header * ROW_HEIGHT, height: ROW_HEIGHT, width }}
    />
  ) : null;
}

/** Above the rows and the waves: the line where the dragged rows will be. */
export function DropLine({ place, count }: Pick<ShownDrag, 'place'> & { count: number }) {
  if (!place) {
    return null;
  }
  // In the middle between two rows, and whole at the end.
  const top = Math.min(place.line * ROW_HEIGHT - 1, count * ROW_HEIGHT - 2);
  return (
    <div
      aria-hidden="true"
      className="wave-drop-line-area"
      style={{ paddingTop: HEADER_HEIGHT + top }}
    >
      <div
        className="wave-drop-line"
        style={{ top: HEADER_HEIGHT, marginLeft: nameIndent(place.depth) }}
      />
    </div>
  );
}

interface DragLabelProps {
  moves: ShownDrag['moves'];
  labelRef: React.Ref<HTMLDivElement>;
  nameOf: WaveRows['nameOf'];
}

/** What is dragged, beside the pointer. */
export function DragLabel({ moves: { moved }, labelRef, nameOf }: DragLabelProps) {
  return (
    <div ref={labelRef} aria-hidden="true" className="wave-drag-label">
      {moved.length === 1 ? nameOf(moved[0]) || 'Divider' : `${moved.length} rows`}
    </div>
  );
}
