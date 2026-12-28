/**
 * The layout on show, and its mirror in the workspace state for the next opening: its file and
 * what the user has chosen since it was saved. The state holds no absolute paths and no signal
 * ids, so the choices survive a new simulation run.
 */

import * as vscode from 'vscode';
import { formatKey } from '../../services/packetFormat/streamFormats';
import { normalizePath, splitPacketFormatRef } from '../../shared/packetFormat';
import {
  LAYOUT_SETTINGS,
  LayoutUnit,
  type LayoutSettings,
  type StreamName,
  type UserChoice,
} from './LayoutUnit';
import { pathFromStored, storageKey, storedPath } from './waveformStorage';

interface StoredChoice {
  /**
   * `<file>#<format>`, the file relative to the workspace folder if it is in it; `none`; or
   * `automatic`.
   */
  format?: string;
  clock?: string;
}

export class ShownLayout {
  private readonly fileKey: string;
  private readonly streamsKey: string;
  private shown: LayoutUnit;

  constructor(
    private readonly memento: vscode.Memento,
    private readonly waveform: vscode.Uri
  ) {
    this.fileKey = storageKey('layout', waveform);
    this.streamsKey = storageKey('streams', waveform);
    this.shown = this.start();
  }

  get unit(): LayoutUnit {
    return this.shown;
  }

  /** Starts again from the workspace state, with a layout that has no file yet. */
  start(): LayoutUnit {
    this.shown = new LayoutUnit(this.storedChoices(), {
      timeUnit: this.storedSetting('timeUnit'),
      clockDomains: this.storedSetting('clockDomains'),
    });
    return this.shown;
  }

  async show(unit: LayoutUnit): Promise<void> {
    this.shown = unit;
    await this.store(unit);
  }

  /** Keeps a layout for the next opening if it is the one on show. */
  async store(unit: LayoutUnit): Promise<void> {
    if (unit === this.shown) {
      await Promise.all([
        this.memento.update(this.fileKey, unit.file && this.storedFile(unit.file)),
        this.storeChoices(unit),
        ...LAYOUT_SETTINGS.map((setting) =>
          this.memento.update(storageKey(setting, this.waveform), unit.chosenSettings[setting])
        ),
      ]);
    }
  }

  /** `unit`: the layout on show when the user was asked. */
  async choose(
    unit: LayoutUnit,
    streams: readonly StreamName[],
    choice: UserChoice
  ): Promise<void> {
    unit.choose(streams, choice);
    if (unit === this.shown) {
      await this.storeChoices(unit);
    }
  }

  /** For the layout on show. */
  async chooseSetting<K extends keyof LayoutSettings>(
    setting: K,
    value: LayoutSettings[K]
  ): Promise<void> {
    this.shown.chosenSettings = { ...this.shown.chosenSettings, [setting]: value };
    await this.memento.update(storageKey(setting, this.waveform), value);
  }

  /** The file of the layout that was last on show. */
  rememberedFile(): vscode.Uri | undefined {
    const stored = this.memento.get<string>(this.fileKey);
    if (!stored) {
      return undefined;
    }
    return /^[a-z][\w+.-]+:\/\//i.test(stored)
      ? vscode.Uri.parse(stored)
      : vscode.Uri.file(pathFromStored(this.waveform, stored));
  }

  private storedFile(file: vscode.Uri): string {
    return file.scheme === 'file'
      ? storedPath(this.waveform, normalizePath(file.fsPath))
      : file.toString();
  }

  private storedSetting<K extends keyof LayoutSettings>(setting: K): LayoutSettings[K] {
    return this.memento.get<LayoutSettings[K]>(storageKey(setting, this.waveform));
  }

  private storedChoices(): Map<string, UserChoice> {
    const stored = this.memento.get<Record<string, StoredChoice>>(this.streamsKey, {});
    return new Map(
      Object.entries(stored).map(([key, { format, clock }]) => [
        key,
        { format: format === undefined ? undefined : this.formatFrom(format), clock },
      ])
    );
  }

  private formatFrom(stored: string): UserChoice['format'] {
    if (stored === 'none' || stored === 'automatic') {
      return stored;
    }
    const ref = splitPacketFormatRef(stored);
    return ref && { file: pathFromStored(this.waveform, ref.file), name: ref.format };
  }

  private async storeChoices({ chosen }: LayoutUnit): Promise<void> {
    const stored: Record<string, StoredChoice> = {};
    for (const [key, { format, clock }] of chosen) {
      stored[key] = {
        ...(format !== undefined && {
          format:
            typeof format === 'string'
              ? format
              : formatKey({ file: storedPath(this.waveform, format.file), name: format.name }),
        }),
        ...(clock !== undefined && { clock }),
      };
    }
    await this.memento.update(this.streamsKey, stored);
  }
}
