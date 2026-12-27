import React, { useEffect, useRef } from 'react';
import { useReloadKey } from '../hooks/useReloadKey';
import { useWaveformHost } from '../hooks/useWaveformHost';
import type { ProgressMessage } from '../logic/messageState';
import { ReadingProgress } from './ReadingProgress';
import { ReloadButton } from './ReloadButton';
import { WaveWorkbench } from './WaveWorkbench';

function OpeningView({ progress }: { progress?: ProgressMessage }) {
  return (
    <div className="wave-state">
      <p id="wave-opening">Opening {progress?.fileName ?? 'waveform'}</p>
      <ReadingProgress progress={progress} labelledBy="wave-opening" />
    </div>
  );
}

interface ErrorViewProps {
  message: string;
  /** The file has changed since it could not be opened. */
  isChanged?: boolean;
  /** The button had the focus when it went away for reading the file again. */
  wasOnButton: React.MutableRefObject<boolean>;
  onReload: () => void;
}

function ErrorView({ message, isChanged, wasOnButton, onReload }: ErrorViewProps) {
  useEffect(() => {
    wasOnButton.current = false;
  }, [wasOnButton]);
  return (
    <div className="wave-state">
      <div className="wave-state-text" role="alert">
        <span aria-hidden="true" className="codicon codicon-error wave-error-icon" />
        <p>The waveform file could not be opened.</p>
        <p className="wave-muted">{message}</p>
      </div>
      {/* Always there: assistive technology reads what changes in it. */}
      <p role="status">{isChanged && 'The file has changed.'}</p>
      <ReloadButton
        autoFocus={wasOnButton.current}
        onReload={onReload}
        onLeave={() => (wasOnButton.current = true)}
      />
    </div>
  );
}

export function WaveformApp() {
  const { state, requestSignals, send, sendLayoutRequest, reload } = useWaveformHost();
  useReloadKey(reload);
  const wasOnButton = useRef(false);
  switch (state.status) {
    case 'opening':
      return <OpeningView progress={state.progress} />;
    case 'error':
      return (
        <ErrorView
          message={state.message}
          isChanged={state.isChanged}
          wasOnButton={wasOnButton}
          onReload={reload}
        />
      );
    case 'opened':
      return (
        <WaveWorkbench
          state={state}
          requestSignals={requestSignals}
          send={send}
          sendLayoutRequest={sendLayoutRequest}
          onReload={reload}
        />
      );
  }
}
