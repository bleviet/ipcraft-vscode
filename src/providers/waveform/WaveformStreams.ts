/**
 * The packet formats on the streams of one open waveform file: decides which format each stream
 * has, tells the webview, and answers its requests for the beats.
 */

import * as vscode from 'vscode';
import {
  assignmentFor,
  formatKey,
  misfitOf,
  streamFilter,
  type FormatRef,
} from '../../services/packetFormat/streamFormats';
import type { NormalizedBusLibrary } from '../../shared/busContracts';
import type {
  PacketToWebviewMessage,
  WaveBeats,
  WavePacketFormat,
  WaveStream,
  WaveStreamFormat,
  WaveStreamSignals,
  WaveformToExtensionMessage,
} from '../../shared/messages/waveform';
import {
  filterCandidates,
  type PacketFormatRefInfo,
  type ResolvedFormat,
} from '../../shared/packetFormat';
import { Logger } from '../../utils/Logger';
import { PacketFormatFiles, type FormatCandidate } from './PacketFormatFiles';
import { StreamChoices } from './StreamChoices';
import { pickClock, pickForAll, pickFormat } from './streamPickers';

export interface WaveformStreamsOptions {
  waveform: vscode.Uri;
  streams: WaveStream[];
  memento: vscode.Memento;
  loadLibrary: () => Promise<NormalizedBusLibrary>;
  loadBeats: (signals: WaveStreamSignals, format: ResolvedFormat) => Promise<WaveBeats>;
  post: (message: PacketToWebviewMessage) => void;
  /** Reading the waveform failed. */
  onReadError: (error: unknown) => void;
}

export type StreamRequest = Extract<
  WaveformToExtensionMessage,
  { type: 'pickPacketFormat' | 'pickClock' | 'loadPackets' }
>;

interface Assigned {
  ref: FormatRef;
  reason: WavePacketFormat['reason'];
}

interface StreamState {
  /** `formatKey` of the format it should have. */
  key?: string;
  format?: WavePacketFormat;
  error?: string;
  /** The last `loadPackets`. */
  request?: WaveStreamSignals;
}

const displayPath = (file: string): string => vscode.workspace.asRelativePath(file, false);

const messageOf = (error: unknown): string =>
  error instanceof Error ? error.message : String(error);

export class WaveformStreams implements vscode.Disposable {
  private readonly logger = new Logger('WaveformStreams');
  private readonly choices: StreamChoices;
  private states: StreamState[];
  /** The content of each format when it was last valid, by `formatKey`. */
  private readonly contents = new Map<string, { id: number; json: string }>();
  private lastId = 0;
  private found: { files: PacketFormatFiles; library: NormalizedBusLibrary } | undefined;
  private readonly searched: Promise<void>;
  /** The streams whose beats are being computed. */
  private readonly answering = new Set<number>();
  private disposed = false;

  constructor(private readonly options: WaveformStreamsOptions) {
    const { memento, waveform, streams } = options;
    this.choices = new StreamChoices(memento, waveform);
    this.states = streams.map(() => ({}));
    streams.forEach((stream, index) => {
      const clock = this.choices.clockOf(stream);
      if (clock !== undefined) {
        this.post({ type: 'clockPicked', stream: index, clock });
      }
    });
    this.searched = this.search();
  }

  handle(request: StreamRequest): void {
    const stream = this.options.streams[request.stream];
    switch (request.type) {
      case 'pickPacketFormat':
        void this.pickFormat(request.stream, stream, request.alike).catch(this.onPickError);
        break;
      case 'pickClock':
        void this.pickClock(request.stream, stream, request.candidates).catch(this.onPickError);
        break;
      case 'loadPackets':
        this.states[request.stream].request = request.signals;
        void this.answer(request.stream);
        break;
    }
  }

  dispose(): void {
    this.disposed = true;
    this.found?.files.dispose();
  }

  private readonly onPickError = (error: unknown): void => {
    this.logger.error('Failed to choose for a stream', error as Error);
    if (!this.disposed) {
      void vscode.window.showErrorMessage(messageOf(error));
    }
  };

  private readonly onFilesChanged = (): void => {
    try {
      this.update();
    } catch (error) {
      this.logger.error('Failed to update the packet formats', error as Error);
    }
  };

  private post(message: PacketToWebviewMessage): void {
    if (!this.disposed) {
      this.options.post(message);
    }
  }

  private async search(): Promise<void> {
    let files: PacketFormatFiles | undefined;
    try {
      const library = await this.options.loadLibrary();
      if (this.disposed) {
        return;
      }
      files = new PacketFormatFiles(library, this.onFilesChanged);
      this.found = { files, library };
      await files.search();
      this.update(this.states.keys());
    } catch (error) {
      files?.dispose();
      this.found = undefined;
      this.logger.error('Failed to search the packet formats', error as Error);
      const text = `The packet formats of the workspace could not be read: ${messageOf(error)}`;
      this.post({
        type: 'packetFormats',
        formats: this.states.map((_, stream) => ({ stream, error: text })),
      });
    }
  }

  /** Reads the formats again; posts the streams that changed and those `asked` for. */
  private update(asked: Iterable<number> = []): void {
    if (this.disposed || !this.found) {
      return;
    }
    const posted = new Set(asked);
    const reload: number[] = [];
    const resolved = new Map<string, PacketFormatRefInfo>();
    const { files } = this.found;
    const resolve = (ref: FormatRef): PacketFormatRefInfo => {
      const key = formatKey(ref);
      const info = resolved.get(key) ?? files.resolve(ref);
      resolved.set(key, info);
      return info;
    };
    // All at once: after a failure the next update must still see what is not posted yet.
    const states = this.states.map((state, stream) => this.nextState(stream, state, resolve));
    states.forEach((next, stream) => {
      const state = this.states[stream];
      if (
        JSON.stringify([next.format, next.error]) !== JSON.stringify([state.format, state.error])
      ) {
        posted.add(stream);
      }
      if (next.format?.id !== state.format?.id) {
        reload.push(stream);
      }
    });
    this.states = states;
    if (posted.size > 0) {
      const formats = [...posted].sort((a, b) => a - b).map((stream) => this.formatOf(stream));
      this.post({ type: 'packetFormats', formats });
    }
    reload.forEach((stream) => void this.answer(stream));
  }

  private formatOf(stream: number): WaveStreamFormat {
    const { format, error } = this.states[stream];
    return { stream, ...(format && { format }), ...(error !== undefined && { error }) };
  }

  private nextState(
    index: number,
    previous: StreamState,
    resolve: (ref: FormatRef) => PacketFormatRefInfo
  ): StreamState {
    const stream = this.options.streams[index];
    const { request } = previous;
    const assigned = this.assignedTo(stream);
    if (!assigned) {
      return { request };
    }
    const { ref, reason } = assigned;
    const key = formatKey(ref);
    const info = resolve(ref);
    const error = this.errorOf(ref, info, stream);
    if (error === undefined && info.format) {
      const id = this.idOf(key, info.format);
      const format = { id, file: displayPath(ref.file), resolved: info.format, reason };
      return { request, key, format };
    }
    // The last good state of the same format stays.
    const format = previous.key === key && previous.format && { ...previous.format, reason };
    return { request, key, error, ...(format && { format }) };
  }

  private assignedTo(stream: WaveStream): Assigned | undefined {
    const choice = this.choices.formatOf(stream);
    if (choice) {
      return choice === 'none' ? undefined : { ref: choice, reason: 'chosen' };
    }
    const { files, library } = this.found!;
    const assignment = assignmentFor(stream, files.assignments, library);
    return assignment && { ref: assignment, reason: { ipFile: displayPath(assignment.ipFile) } };
  }

  private errorOf(
    ref: FormatRef,
    { format, error }: PacketFormatRefInfo,
    stream: WaveStream
  ): string | undefined {
    if (error) {
      const where = [displayPath(error.file ?? ref.file), error.path].filter(Boolean).join(': ');
      return `${where}: ${error.message}`;
    }
    const misfit = format && misfitOf(format, stream, this.found!.library);
    return misfit && `${displayPath(ref.file)}: ${misfit}`;
  }

  /** A new number when the content differs from the last valid one. */
  private idOf(key: string, format: ResolvedFormat): number {
    const json = JSON.stringify(format);
    const known = this.contents.get(key);
    if (known?.json === json) {
      return known.id;
    }
    const id = ++this.lastId;
    this.contents.set(key, { id, json });
    return id;
  }

  /**
   * Sends the beats for the last request. One computation runs per stream; if the request or the
   * format is replaced meanwhile, its result is dropped and the newest state is computed next.
   */
  private async answer(stream: number): Promise<void> {
    if (this.answering.has(stream)) {
      return;
    }
    this.answering.add(stream);
    try {
      let isCurrent = false;
      while (!isCurrent && !this.disposed) {
        const { request, format } = this.states[stream];
        if (!request || !format) {
          return;
        }
        const beats = await this.options.loadBeats(request, format.resolved);
        const now = this.states[stream];
        isCurrent = now.request === request && now.format?.id === format.id;
        if (isCurrent) {
          this.post({ type: 'packets', stream, formatId: format.id, beats });
        }
      }
    } catch (error) {
      if (!this.disposed) {
        this.options.onReadError(error);
      }
    } finally {
      this.answering.delete(stream);
    }
  }

  private async pickFormat(index: number, stream: WaveStream, alike: number[]): Promise<void> {
    await this.searched;
    if (this.disposed) {
      return;
    }
    if (!this.found) {
      throw new Error('The packet formats of the workspace could not be read.');
    }
    const { files, library } = this.found;
    const fitting = (candidates: FormatCandidate[]) =>
      filterCandidates(candidates, streamFilter(stream, library));
    const { named, others } = files.candidates();
    const choice = await pickFormat({
      stream,
      named: fitting(named),
      others: fitting(others),
      fitting,
      hasChoice: this.choices.formatOf(stream) !== undefined,
      waveform: this.options.waveform,
      isCancelled: () => this.disposed,
    });
    if (!choice || this.disposed) {
      return;
    }
    const applies = alike.length > 0 ? await pickForAll(stream, alike.length) : { all: false };
    if (!applies || this.disposed) {
      return;
    }
    const chosen = applies.all ? [index, ...alike] : [index];
    await this.choices.rememberFormat(
      chosen.map((i) => this.options.streams[i]),
      choice
    );
    this.update(chosen);
  }

  private async pickClock(index: number, stream: WaveStream, candidates: string[]): Promise<void> {
    const clock = await pickClock(stream, candidates);
    if (clock !== undefined) {
      await this.choices.rememberClock(stream, clock);
      this.post({ type: 'clockPicked', stream: index, clock });
    }
  }
}
