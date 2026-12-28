import React from 'react';
import type { ProgressMessage } from '../logic/messageState';

const MEGABYTE = 1e6;

interface ReadingProgressProps {
  progress?: ProgressMessage;
  /** Id of the text that says what is being read. */
  labelledBy: string;
}

/** How much of the file has been read, as a bar and in megabytes. */
export function ReadingProgress({ progress, labelledBy }: ReadingProgressProps) {
  const { bytesRead = 0, totalBytes = 0 } = progress ?? {};
  const percent = totalBytes > 0 ? Math.min(100, Math.round((100 * bytesRead) / totalBytes)) : 0;
  return (
    <>
      <div
        role="progressbar"
        aria-labelledby={labelledBy}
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
    </>
  );
}
