import React, { useSyncExternalStore } from 'react';
import type { WaveTimescale } from '../../../shared/messages/waveform';
import { formatFrequency, formatTime } from '../logic/timeFormat';
import type { WaveView } from '../WaveView';

interface CursorReadoutProps {
  view: WaveView;
  timescale: WaveTimescale;
}

/** The times of both cursors and the time between them. */
export function CursorReadout({ view, timescale }: CursorReadoutProps) {
  const { times } = useSyncExternalStore(view.subscribeCursors, view.getCursors);
  const [first, second] = times;
  return (
    <div className="wave-readout" role="group" aria-label="Cursors">
      {times.map((time, index) => (
        <span key={index} className="wave-readout-item" data-cursor={index + 1}>
          <span className="wave-cursor-badge">{index + 1}</span>
          <span className={time === null ? 'wave-muted' : 'wave-number'}>
            {time === null ? 'not set' : formatTime(time, timescale)}
          </span>
        </span>
      ))}
      {first !== null && second !== null && first !== second && (
        <span className="wave-readout-item" data-cursor="difference">
          <span className="wave-muted">2 - 1</span>
          <span className="wave-number">{formatTime(second - first, timescale)}</span>
          <span className="wave-muted">{formatFrequency(second - first, timescale)}</span>
        </span>
      )}
    </div>
  );
}
