import React from 'react';
import { useWaveformHost } from '../hooks/useWaveformHost';
import type { ProgressMessage } from '../logic/messageState';
import { WaveWorkbench } from './WaveWorkbench';

const MEGABYTE = 1e6;

function OpeningView({ progress }: { progress?: ProgressMessage }) {
  const { fileName = 'waveform', bytesRead = 0, totalBytes = 0 } = progress ?? {};
  const percent = totalBytes > 0 ? Math.min(100, Math.round((100 * bytesRead) / totalBytes)) : 0;
  return (
    <div className="wave-state">
      <p id="wave-opening">Opening {fileName}</p>
      <div
        role="progressbar"
        aria-labelledby="wave-opening"
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={percent}
        className="wave-progress"
      >
        <div style={{ width: `${percent}%` }} />
      </div>
      <p className="wave-muted">
        {totalBytes > 0
          ? `${(bytesRead / MEGABYTE).toFixed(1)} of ${(totalBytes / MEGABYTE).toFixed(1)} MB`
          : '\u00a0'}
      </p>
    </div>
  );
}

function ErrorView({ message }: { message: string }) {
  return (
    <div className="wave-state" role="alert">
      <span aria-hidden="true" className="codicon codicon-error wave-error-icon" />
      <p>The waveform file could not be opened.</p>
      <p className="wave-muted">{message}</p>
    </div>
  );
}

export function WaveformApp() {
  const { state, requestSignals, send } = useWaveformHost();
  switch (state.status) {
    case 'opening':
      return <OpeningView progress={state.progress} />;
    case 'error':
      return <ErrorView message={state.message} />;
    case 'opened':
      return (
        <WaveWorkbench
          file={state.file}
          signals={state.signals}
          packets={state.packets}
          problem={state.problem}
          requestSignals={requestSignals}
          send={send}
        />
      );
  }
}
