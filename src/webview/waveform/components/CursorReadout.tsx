import React, { useSyncExternalStore } from 'react';
import type { WaveTimescale } from '../../../shared/messages/waveform';
import { formatFrequency, formatTime } from '../logic/timeFormat';
import type { WaveAction } from '../logic/waveKeys';
import type { WaveView } from '../WaveView';

interface CursorReadoutProps {
  view: WaveView;
  timescale: WaveTimescale;
  onAction: (action: WaveAction) => void;
}

/** An arrow between two lines: the time from one cursor to the other. */
function SpanIcon() {
  return (
    <svg aria-hidden="true" width="16" height="16" fill="none" stroke="currentColor">
      <path d="M1.5 3v10M14.5 3v10M3.5 8h9M6 5.5 3.5 8 6 10.5M10 5.5 12.5 8 10 10.5" />
    </svg>
  );
}

/** The times of both cursors and the time between them, as buttons that show them in the waves. */
export function CursorReadout({ view, timescale, onAction }: CursorReadoutProps) {
  const { times, active } = useSyncExternalStore(view.subscribeCursors, view.getCursors);
  const [first, second] = times;
  const steps = first === null || second === null ? 0 : Math.abs(second - first);
  const span = steps === 0 ? null : formatTime(steps, timescale);
  const frequency = steps === 0 ? null : formatFrequency(steps, timescale);
  // A click keeps the focus in the waves, so their keys go on working.
  const keepFocus = (event: React.MouseEvent): void => event.preventDefault();

  return (
    <div className="wave-readout" role="group" aria-label="Cursors">
      <div className="wave-readout-cursors">
        {([0, 1] as const).map((cursor) => {
          const time = times[cursor];
          const name = `cursor ${cursor + 1}`;
          const text =
            time === null
              ? `${cursor === active ? 'click' : 'Shift+click'} in the waves`
              : formatTime(time, timescale);
          return (
            <button
              key={cursor}
              type="button"
              className="wave-readout-item"
              data-cursor={cursor + 1}
              title={
                time === null
                  ? `Place ${name} in the middle of the waves`
                  : `Use ${name} and bring it into view`
              }
              aria-label={`Cursor ${cursor + 1}: ${text}`}
              aria-pressed={cursor === active}
              onMouseDown={keepFocus}
              onClick={() => onAction({ type: 'showCursor', cursor })}
            >
              <span className="wave-cursor-badge">{cursor + 1}</span>
              <span className={time === null ? 'wave-muted' : 'wave-readout-time'}>{text}</span>
            </button>
          );
        })}
      </div>
      {span !== null && (
        <button
          type="button"
          className="wave-readout-item wave-readout-span"
          title="Show both cursors"
          aria-label={`Time between the cursors: ${span}, ${frequency}`}
          onMouseDown={keepFocus}
          onClick={() => onAction({ type: 'showCursors' })}
        >
          <span className="wave-readout-time">
            <SpanIcon />
            {span}
          </span>
          <span className="wave-muted">{frequency}</span>
        </button>
      )}
    </div>
  );
}
