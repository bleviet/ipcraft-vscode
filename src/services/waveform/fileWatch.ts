/** Notices that a waveform file was written again, on any drive and also when it was replaced. */

import * as fs from 'fs';

/**
 * Tells one content of a file from another. Without the inode: some network drives give the same
 * file a new one from time to time.
 */
export interface FileStamp {
  size: number;
  mtimeMs: number;
}

const TIMING = {
  pollMs: 500,
  /** The simulator has finished when the file stays the same for this time. */
  settleMs: 1000,
};

/** Undefined when the file is gone or cannot be reached. */
export async function stampOf(filePath: string): Promise<FileStamp | undefined> {
  try {
    return await fs.promises.stat(filePath);
  } catch {
    return undefined;
  }
}

/** Like `stampOf`, for a stamp that must be taken before anything else happens. */
export function stampNow(filePath: string): FileStamp | undefined {
  try {
    return fs.statSync(filePath);
  } catch {
    return undefined;
  }
}

export const isSameStamp = (a: FileStamp | undefined, b: FileStamp | undefined): boolean =>
  a?.size === b?.size && a?.mtimeMs === b?.mtimeMs;

/**
 * Calls `onChanged` once, when the file has a content other than the `known` one and has stopped
 * changing. A file that is gone or empty is not reported until it is there with content.
 */
export class FileWatch {
  private seen: FileStamp | undefined;
  private settling: NodeJS.Timeout | undefined;
  private ended = false;

  constructor(
    private readonly filePath: string,
    private readonly known: FileStamp | undefined,
    private readonly onChanged: () => void,
    private readonly timing = TIMING
  ) {
    fs.watchFile(filePath, { interval: timing.pollMs, persistent: false }, this.onPoll);
    // The polls report only what changes from now on, not what has changed since `known`.
    void stampOf(filePath).then((stamp) => this.see(stamp));
  }

  dispose(): void {
    this.ended = true;
    clearTimeout(this.settling);
    // Only this listener: another panel may show the same file.
    fs.unwatchFile(this.filePath, this.onPoll);
  }

  private readonly onPoll = (stats: fs.Stats): void => {
    // Without a file all numbers are 0.
    const stamp = stats.mtimeMs === 0 && stats.size === 0 ? undefined : stats;
    // Reading the file changes its access time, which also calls this.
    if (!isSameStamp(stamp, this.seen)) {
      this.see(stamp);
    }
  };

  private see(stamp: FileStamp | undefined): void {
    if (this.ended) {
      return;
    }
    this.seen = stamp;
    clearTimeout(this.settling);
    this.settling = setTimeout(() => void this.settle(), this.timing.settleMs);
  }

  private async settle(): Promise<void> {
    const { settling } = this;
    const stamp = await stampOf(this.filePath);
    if (this.ended || this.settling !== settling) {
      return;
    }
    if (!isSameStamp(stamp, this.seen)) {
      this.see(stamp);
      return;
    }
    if (stamp && stamp.size > 0 && !isSameStamp(stamp, this.known)) {
      this.dispose();
      this.onChanged();
    }
  }
}
