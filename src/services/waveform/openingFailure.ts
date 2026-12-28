import type { FileStamp } from './fileWatch';

/**
 * Why a waveform file could not be opened, for the user. `stamp` is from before the opening;
 * `isRewritten`: an earlier run of the file could be read, so the new one may be incomplete.
 */
export function openingFailure(
  error: unknown,
  stamp: FileStamp | undefined,
  isRewritten: boolean
): string {
  const { code, syscall } = error as NodeJS.ErrnoException;
  if (code === 'ENOENT') {
    return 'The file does not exist.';
  }
  if (code !== undefined && syscall !== undefined) {
    return `The file cannot be read (${code}). Check its permissions and whether another program locks it.`;
  }
  if (stamp?.size === 0) {
    return 'The file is empty. The simulation has not written anything yet.';
  }
  const reason = error instanceof Error ? error.message : String(error);
  return isRewritten
    ? `The file cannot be read. The simulation may still be writing it. (${reason.replace(/\s+/g, ' ')})`
    : reason;
}
