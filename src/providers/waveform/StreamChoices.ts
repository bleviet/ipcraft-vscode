/**
 * What the user chose for the streams of a waveform file, kept in the workspace state. The keys
 * hold no absolute paths and no signal ids, so the choices survive a new simulation run.
 */

import * as vscode from 'vscode';
import { formatKey, type FormatRef } from '../../services/packetFormat/streamFormats';
import type { WaveStream } from '../../shared/messages/waveform';
import { joinPath, relativePath, splitPacketFormatRef } from '../../shared/packetFormat';

/** `none`: the user wants no format. */
export type FormatChoice = FormatRef | 'none';

interface StoredChoice {
  /** `<file>#<format>` or `none`; the file is relative to the workspace folder if it is in it. */
  format?: string;
  clock?: string;
}

const streamKey = ({ scope, prefix }: WaveStream): string => `${scope}|${prefix}`;

export class StreamChoices {
  private readonly key: string;
  /** The workspace folder of the waveform file. */
  private readonly folder: string | undefined;

  constructor(
    private readonly memento: vscode.Memento,
    waveform: vscode.Uri
  ) {
    this.key = `ipcraft.waveform.streams:${vscode.workspace.asRelativePath(waveform)}`;
    this.folder = vscode.workspace.getWorkspaceFolder(waveform)?.uri.fsPath;
  }

  clockOf(stream: WaveStream): string | undefined {
    return this.stored()[streamKey(stream)]?.clock;
  }

  formatOf(stream: WaveStream): FormatChoice | undefined {
    const format = this.stored()[streamKey(stream)]?.format;
    if (format === undefined || format === 'none') {
      return format;
    }
    const ref = splitPacketFormatRef(format);
    return ref && { file: joinPath(this.folder ?? '', ref.file), name: ref.format };
  }

  async rememberClock(stream: WaveStream, clock: string): Promise<void> {
    await this.remember([stream], { clock });
  }

  /** `automatic` removes the choice made earlier. */
  async rememberFormat(
    streams: readonly WaveStream[],
    choice: FormatChoice | 'automatic'
  ): Promise<void> {
    if (choice === 'automatic') {
      await this.remember(streams, { format: undefined });
      return;
    }
    const format =
      choice === 'none'
        ? choice
        : formatKey({ file: this.withoutFolder(choice.file), name: choice.name });
    await this.remember(streams, { format });
  }

  private withoutFolder(file: string): string {
    const relative = this.folder && relativePath(this.folder, file);
    return !relative || relative.startsWith('../') ? file : relative;
  }

  /** Read each time, since another view of the same file may have changed it. */
  private stored(): Record<string, StoredChoice | undefined> {
    return this.memento.get(this.key, {});
  }

  private async remember(streams: readonly WaveStream[], choice: StoredChoice): Promise<void> {
    const stored = { ...this.stored() };
    for (const stream of streams) {
      const key = streamKey(stream);
      stored[key] = { ...stored[key], ...choice };
    }
    await this.memento.update(this.key, stored);
  }
}
