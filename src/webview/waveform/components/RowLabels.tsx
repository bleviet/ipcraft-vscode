import React from 'react';
import type { ShownLabels } from '../hooks/useRowLabels';
import { HEADER_HEIGHT, ROW_HEIGHT } from '../logic/rowGeometry';

interface RowLabelsProps {
  shown: ShownLabels | null;
  nameWidth: number;
}

function announcement(shown: ShownLabels | null): string {
  if (!shown) {
    return '';
  }
  return shown.typed
    ? 'Type the second letter of the label.'
    : 'Labels are shown on the rows. Type the letter of a label to go to its row.';
}

/** The labels at the names, above the rows so that they move nothing. */
export function RowLabels({ shown, nameWidth }: RowLabelsProps) {
  return (
    <>
      <div role="status" className="sr-only">
        {announcement(shown)}
      </div>
      <div aria-hidden="true" className="wave-labels" style={{ width: nameWidth }}>
        {shown?.labels.map(({ key, index, nameStart, text }) => (
          <span
            key={key}
            className="wave-label"
            // One letter without padding fits in front of a name outside any group.
            data-tight={nameStart < 12}
            style={{
              top: HEADER_HEIGHT + index * ROW_HEIGHT,
              // Right before the name, or over its start where the column has no room for that.
              transform: `translateX(max(0px, ${nameStart - 2}px - 100%))`,
            }}
          >
            {text}
          </span>
        ))}
      </div>
    </>
  );
}
