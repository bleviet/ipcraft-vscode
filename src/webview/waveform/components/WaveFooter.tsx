import React, { useLayoutEffect, useRef } from 'react';
import type { WaveTimescale } from '../../../shared/messages/waveform';
import { LAYOUT_TIME_UNITS, type LayoutTimeUnit } from '../../../shared/waveLayout';
import { timeStepLabel, timeUnitOf } from '../logic/timeStep';
import type { WaveView } from '../WaveView';
import { CursorReadout } from './CursorReadout';

const EXPLANATION =
  'This file does not say how long its time steps are. In a .ghw file they are 1 fs, or 1 ps when cocotb ran GHDL with its default settings.';

interface TimeStepListProps {
  timescale: WaveTimescale;
  isChosen: boolean;
  onChoose: (unit: LayoutTimeUnit) => void;
  /** The list had the focus and goes away. */
  onLeave: () => void;
}

function TimeStepList({ timescale, isChosen, onChoose, onLeave }: TimeStepListProps) {
  const listRef = useRef<HTMLSelectElement>(null);
  const leave = useRef(onLeave);
  leave.current = onLeave;
  useLayoutEffect(() => {
    const list = listRef.current;
    // Runs while the list is still in the page.
    return () => {
      if (document.activeElement === list) {
        leave.current();
      }
    };
  }, []);

  return (
    <label className="wave-time-step" title={EXPLANATION}>
      <span className="wave-muted">{isChosen ? 'Time step' : 'Assumed time step'}</span>
      <select
        ref={listRef}
        className="wave-select"
        title={EXPLANATION}
        value={timeUnitOf(timescale)}
        onChange={(event) => onChoose(event.target.value as LayoutTimeUnit)}
      >
        {LAYOUT_TIME_UNITS.map((unit) => (
          <option key={unit} value={unit}>
            {timeStepLabel(unit)}
          </option>
        ))}
      </select>
    </label>
  );
}

interface WaveFooterProps extends TimeStepListProps {
  view: WaveView;
  /** The file does not name its time unit. */
  isTimescaleAssumed: boolean;
}

/** The line below the waves: the times of the cursors, and the time step if the user can say it. */
export function WaveFooter({ view, isTimescaleAssumed, ...timeStep }: WaveFooterProps) {
  return (
    <div className="wave-footer">
      <CursorReadout view={view} timescale={timeStep.timescale} />
      {isTimescaleAssumed && <TimeStepList {...timeStep} />}
    </div>
  );
}
