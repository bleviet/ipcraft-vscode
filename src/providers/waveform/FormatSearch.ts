import type * as vscode from 'vscode';
import type { NormalizedBusLibrary } from '../../shared/busContracts';
import { PacketFormatFiles } from './PacketFormatFiles';

export interface FoundFormats {
  files: PacketFormatFiles;
  library: NormalizedBusLibrary;
}

/**
 * Finds the packet format files for all runs in one panel: once, when a run first has streams. So a
 * reload keeps what the files said before, also about one that is invalid at the moment.
 */
export class FormatSearch implements vscode.Disposable {
  private found: Promise<FoundFormats> | undefined;
  private files: PacketFormatFiles | undefined;
  private onChange: (() => void) | undefined;
  private disposed = false;

  constructor(private readonly loadLibrary: () => Promise<NormalizedBusLibrary>) {}

  /**
   * The result of the search, perhaps from an earlier run; after a failure it searches again.
   * From now on `onChange` is told of changed files, instead of that of the run before.
   */
  start(onChange: () => void): Promise<FoundFormats> {
    this.onChange = onChange;
    this.found ??= this.search().catch((error) => {
      this.found = undefined;
      this.files?.dispose();
      this.files = undefined;
      throw error;
    });
    return this.found;
  }

  dispose(): void {
    this.disposed = true;
    this.files?.dispose();
  }

  private async search(): Promise<FoundFormats> {
    const library = await this.loadLibrary();
    if (this.disposed) {
      throw new Error('The viewer was closed.');
    }
    const files = new PacketFormatFiles(library, () => this.onChange?.());
    this.files = files;
    await files.search();
    return { files, library };
  }
}
