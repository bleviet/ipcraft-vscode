/**
 * The packet formats on the streams of one open waveform file: decides which format each stream
 * has, tells the webview, and answers its requests for the beats.
 */

import * as vscode from 'vscode';
import {
  assignmentButForWidth,
  assignmentFor,
  formatKey,
  misfitOf,
  streamFilter,
  type FormatRef,
  type StreamAssignment,
} from '../../services/packetFormat/streamFormats';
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
import type { FormatSearch, FoundFormats } from './FormatSearch';
import { showError } from './notifications';
import type { FormatCandidate } from './PacketFormatFiles';
import type { PanelFormats } from './PanelFormats';
import type { ShownLayout } from './ShownLayout';
import { pickClock, pickForAll, pickFormat } from './streamPickers';

export interface WaveformStreamsOptions {
  waveform: vscode.Uri;
  streams: WaveStream[];
  /** The layout with the choices for the streams. */
  shown: ShownLayout;
  /** These two are shared by all runs of the file. */
  formats: PanelFormats;
  search: FormatSearch;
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
  ref: FormatRef | StreamAssignment;
  reason: WavePacketFormat['reason'];
  /** Why it does not fit the stream now, although it did. */
  misfit?: string;
}

interface StreamState {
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
  private states: StreamState[];
  private found: FoundFormats | undefined;
  private readonly searched: Promise<void>;
  /** The streams whose beats are being computed. */
  private readonly answering = new Set<number>();
  private disposed = false;

  constructor(private readonly options: WaveformStreamsOptions) {
    const { streams } = options;
    this.states = streams.map(() => ({}));
    // All of them, as the page can be a new one.
    this.postClocks((clock) => clock !== undefined);
    this.searched = this.search();
  }

  handle(request: StreamRequest): void {
    if (this.disposed) {
      return;
    }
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

  /** Another layout is on show: posts what changes with its choices. */
  onChoicesReplaced(): void {
    if (this.disposed) {
      return;
    }
    this.postClocks();
    this.update();
  }

  dispose(): void {
    this.disposed = true;
  }

  /** Posts the clocks that the page does not have, and those that `isAsked` selects. */
  private postClocks(isAsked: (clock?: string) => boolean = () => false): void {
    this.options.streams.forEach((stream, index) => {
      const clock = this.options.shown.unit.clockOf(stream);
      if (clock !== this.options.formats.clockOf(stream) || isAsked(clock)) {
        this.postClock(index, clock);
      }
    });
  }

  private postClock(stream: number, clock: string | undefined): void {
    this.options.formats.setClock(this.options.streams[stream], clock);
    this.post({ type: 'clockPicked', stream, ...(clock !== undefined && { clock }) });
  }

  private readonly onPickError = (error: unknown): void => {
    this.logger.error('Failed to choose for a stream', error as Error);
    if (!this.disposed) {
      showError(messageOf(error));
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
    if (this.states.length === 0) {
      return;
    }
    try {
      this.found = await this.options.search.start(this.onFilesChanged);
      this.update(this.states.keys());
    } catch (error) {
      if (this.disposed) {
        return;
      }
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
    { request }: StreamState,
    resolve: (ref: FormatRef) => PacketFormatRefInfo
  ): StreamState {
    const { streams, formats } = this.options;
    const stream = streams[index];
    const assigned = this.assignedTo(stream);
    formats.assign(stream, assigned?.ref);
    if (!assigned) {
      return { request };
    }
    const { ref, reason, misfit } = assigned;
    const info = resolve(ref);
    const error = misfit ?? this.errorOf(ref, info, stream);
    if (error === undefined && info.format) {
      const id = formats.idOf(ref, info.format);
      const format = { id, file: displayPath(ref.file), resolved: info.format, reason };
      formats.setLastGood(stream, format);
      return { request, format };
    }
    // The last good state of the same format stays, also over a reload.
    const lastGood = formats.lastGoodOf(stream);
    return { request, error, ...(lastGood && { format: { ...lastGood, reason } }) };
  }

  private assignedTo(stream: WaveStream): Assigned | undefined {
    const choice = this.options.shown.unit.formatOf(stream);
    if (choice) {
      return choice === 'none' ? undefined : { ref: choice, reason: 'chosen' };
    }
    const { files, library } = this.found!;
    const assignment = assignmentFor(stream, files.assignments, library);
    if (assignment) {
      return { ref: assignment, reason: { ipFile: displayPath(assignment.ipFile) } };
    }
    // A new run may have another width: the rows stay until the `.ip.yml` follows.
    const used = this.options.formats.usedAssignmentOf(stream);
    const kept = used && assignmentButForWidth(used, stream, files.assignments);
    if (!kept) {
      return undefined;
    }
    const ipFile = displayPath(kept.ipFile);
    const misfit = `${ipFile}: the interface has ${kept.dataWidth} data bits, the stream has ${stream.dataWidth}`;
    return { ref: kept, reason: { ipFile }, misfit };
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
    const { shown } = this.options;
    const { unit } = shown;
    const { files, library } = this.found;
    const fitting = (candidates: FormatCandidate[]) =>
      filterCandidates(candidates, streamFilter(stream, library));
    const { named, others } = files.candidates();
    const choice = await pickFormat({
      stream,
      named: fitting(named),
      others: fitting(others),
      fitting,
      hasChoice: unit.formatOf(stream) !== undefined,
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
    await shown.choose(
      unit,
      chosen.map((i) => this.options.streams[i]),
      { format: choice }
    );
    this.update(chosen);
  }

  private async pickClock(index: number, stream: WaveStream, candidates: string[]): Promise<void> {
    const { shown } = this.options;
    const { unit } = shown;
    const clock = await pickClock(stream, candidates);
    if (clock !== undefined && !this.disposed) {
      await shown.choose(unit, [stream], { clock });
      if (unit === shown.unit) {
        this.postClock(index, clock);
      }
    }
  }
}
