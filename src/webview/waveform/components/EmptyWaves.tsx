import React, { useRef } from 'react';
import { useLeavingFocus } from '../hooks/useLeavingFocus';
import { HEADER_HEIGHT } from '../logic/rowGeometry';
import type { WaveAction } from '../logic/waveKeys';

interface EmptyWavesProps {
  isPanelShown: boolean;
  onAction: (action: WaveAction) => void;
  onLoadLayout: () => void;
  /** One of the buttons had the focus and goes away, as signals have come. */
  onLeave: () => void;
}

/** The first steps, in the place of the waves while there are none. */
export function EmptyWaves({ isPanelShown, onAction, onLoadLayout, onLeave }: EmptyWavesProps) {
  const buttonsRef = useRef<HTMLDivElement>(null);
  useLeavingFocus(buttonsRef, onLeave);
  return (
    <div className="wave-hint" style={{ top: HEADER_HEIGHT }}>
      <p className="wave-hint-title">No signals shown</p>
      <p className="wave-muted">
        {isPanelShown
          ? 'Double-click a signal or a module on the left, or drag it here.'
          : 'The signal panel is hidden.'}
      </p>
      <div
        ref={buttonsRef}
        className="wave-hint-buttons"
        // A press in the waves places a cursor.
        onPointerDown={(event) => event.stopPropagation()}
        onMouseDown={(event) => event.preventDefault()}
      >
        <button
          type="button"
          className="wave-button"
          onClick={() => onAction({ type: isPanelShown ? 'search' : 'togglePanel' })}
        >
          {isPanelShown ? 'Find a signal' : 'Show the signal panel'}
        </button>
        <button type="button" className="wave-button" onClick={onLoadLayout}>
          Load a layout
        </button>
        <button
          type="button"
          className="wave-button"
          onClick={() => onAction({ type: 'showKeys' })}
        >
          Keys and mouse
        </button>
      </div>
    </div>
  );
}
