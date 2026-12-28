import * as fs from 'fs';

/**
 * Deletes a temporary folder with waveform files. A `WaveformReader` keeps its file open until its
 * thread ends, which in a test is after this call; some versions of Windows cannot delete the
 * folder before.
 */
export function removeWaveformFolder(folder: string): void {
  try {
    fs.rmSync(folder, { recursive: true, force: true });
  } catch (error) {
    if (process.platform !== 'win32') {
      throw error;
    }
  }
}
