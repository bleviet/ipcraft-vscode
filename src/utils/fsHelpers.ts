import * as fs from 'fs/promises';
import * as path from 'path';

/**
 * Check if a file or directory exists at the given path.
 */
export async function fileExists(p: string): Promise<boolean> {
  try {
    await fs.access(p);
    return true;
  } catch {
    return false;
  }
}

/** The path of `file` relative to `fromDir` as it is saved in YAML: with `/` on every OS. */
export function relativePosixPath(fromDir: string, file: string): string {
  return path.relative(fromDir, file).split(path.sep).join('/');
}
