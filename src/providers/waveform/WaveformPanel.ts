/**
 * One waveform viewer: opens the file, answers the page, tells it when the file has changed, and
 * reads the file again when the page asks. During a reload the run on show goes on until the new
 * one is open.
 */

import * as path from 'path';
import * as vscode from 'vscode';
import { loadRuntimeBusLibrary } from '../../services/loadRuntimeBusLibrary';
import { resolveResourceRoots } from '../../services/ResourceRoots';
import {
  FileWatch,
  isSameStamp,
  stampNow,
  stampOf,
  type FileStamp,
} from '../../services/waveform/fileWatch';
import { openingFailure } from '../../services/waveform/openingFailure';
import { WaveformSession } from '../../services/waveform/WaveformSession';
import type {
  WaveStream,
  WaveformToExtensionMessage,
  WaveformToWebviewMessage,
} from '../../shared/messages/waveform';
import { Logger } from '../../utils/Logger';
import { FormatSearch } from './FormatSearch';
import type { LayoutSettings } from './LayoutUnit';
import { PanelFormats } from './PanelFormats';
import { PanelLayout } from './PanelLayout';
import { ShownLayout } from './ShownLayout';
import { WaveformStreams } from './WaveformStreams';

/** One opening of the file. */
interface Run {
  readonly id: number;
  readonly session: WaveformSession;
  /** The file just before the opening. */
  readonly stamp: FileStamp | undefined;
  /**
   * `outdated`: still on show, but the file has changed under its session, which has ended.
   * `failed`: the opening failed, or the session ended for another reason.
   */
  state: 'opening' | 'open' | 'outdated' | 'failed';
  /** The packet formats; undefined until the page names the streams. */
  streams?: WaveformStreams;
}

const isOnShow = (run: Run | undefined): boolean =>
  run?.state === 'open' || run?.state === 'outdated';

const messageOf = (error: unknown): string =>
  error instanceof Error ? error.message : String(error);

export class WaveformPanel implements vscode.Disposable {
  private readonly logger = new Logger('WaveformPanel');
  private readonly formats = new PanelFormats();
  private readonly search = new FormatSearch(async () =>
    loadRuntimeBusLibrary(resolveResourceRoots(this.context.extensionPath), this.file)
  );
  private readonly shown: ShownLayout;
  private readonly layout: PanelLayout;
  /** Whether the page has had a run, whose rows it keeps from then on, also after an error. */
  private hasRows = false;
  private readonly messages: vscode.Disposable;
  private lastRun = 0;
  /** The run on show, or the first opening; undefined before `ready` and after the panel closed. */
  private current: Run | undefined;
  /** The run that a reload opens while `current` is on show. */
  private next: Run | undefined;
  /** Only between openings: a change during an opening is found right after it. */
  private watch: FileWatch | undefined;

  constructor(
    private readonly file: vscode.Uri,
    private readonly webview: vscode.Webview,
    private readonly context: vscode.ExtensionContext
  ) {
    this.shown = new ShownLayout(context.workspaceState, file);
    this.layout = new PanelLayout({
      waveform: file,
      shown: this.shown,
      hasRows: () => this.hasRows,
      show: (rows, load) => this.post({ type: 'layout', load, rows }),
      onChoicesReplaced: () => {
        this.postSettings();
        this.current?.streams?.onChoicesReplaced();
      },
    });
    this.messages = webview.onDidReceiveMessage((message: WaveformToExtensionMessage) =>
      this.receive(message)
    );
  }

  dispose(): void {
    this.messages.dispose();
    this.hasRows = false;
    this.endAll();
    this.search.dispose();
  }

  private receive(message: WaveformToExtensionMessage): void {
    switch (message.type) {
      case 'ready':
        // A reloaded page is ready again and knows nothing of the previous run.
        this.hasRows = false;
        this.layout.onPageReady();
        this.start();
        return;
      case 'reload':
        this.reload();
        return;
      case 'saveLayout':
        void this.layout.save(message.rows, message.asNewFile, message.load);
        return;
      case 'showLayout':
        this.layout.showLoad(message.load);
        return;
      case 'chooseTimeUnit':
        this.choose('timeUnit', message.unit);
        this.postTimeUnit();
        return;
      case 'toggleClockDomains':
        this.choose('clockDomains', !this.shown.unit.settings.clockDomains);
        this.postClockDomainsShown();
        return;
      case 'loadLayout':
        void this.layout.load();
        return;
    }
    const run = this.current;
    if (run?.id !== message.run) {
      return;
    }
    switch (message.type) {
      case 'loadSignals':
        void this.answer(run, async ({ session }) => ({
          type: 'signals',
          signals: await session.loadSignals(message.signalIds),
        }));
        break;
      case 'loadClockDomains':
        void this.answer(run, async ({ session }) => ({
          type: 'clockDomains',
          ...(await session.loadClockDomains(message.signalIds)),
        }));
        break;
      case 'streams':
        this.openStreams(run, message.streams);
        break;
      case 'pickPacketFormat':
      case 'pickClock':
      case 'loadPackets':
        run.streams?.handle(message);
        break;
    }
  }

  private start(): void {
    this.endAll();
    if (this.file.scheme !== 'file') {
      this.post({
        type: 'error',
        message: `The waveform viewer reads local files only, not "${this.file.scheme}:" files.`,
      });
      return;
    }
    this.current = this.createRun();
    void this.open(this.current);
  }

  private reload(): void {
    if (this.next || this.current?.state === 'opening') {
      return;
    }
    if (!isOnShow(this.current)) {
      this.start();
      return;
    }
    this.endWatch();
    this.next = this.createRun();
    void this.open(this.next);
  }

  private createRun(): Run {
    // Before the session starts, so that a change during the opening is one.
    const stamp = stampNow(this.file.fsPath);
    const session = new WaveformSession({
      workerPath: this.distPath('waveformWorker.js'),
      wasmPath: this.distPath('resources', 'waveform.wasm'),
      filePath: this.file.fsPath,
    });
    return { id: ++this.lastRun, session, stamp, state: 'opening' };
  }

  private async open(run: Run): Promise<void> {
    const fileName = path.basename(this.file.fsPath);
    const isWanted = () => run === this.current || run === this.next;
    const reading = this.hasRows ? undefined : this.layout.readForOpening();
    try {
      const waveform = await run.session.open((bytesRead, totalBytes) => {
        if (isWanted()) {
          this.post({ type: 'progress', fileName, bytesRead, totalBytes });
        }
      });
      const read = await reading;
      if (!isWanted()) {
        return;
      }
      const layout = reading && this.layout.useForOpening(read);
      run.state = 'open';
      this.show(run);
      const { timeUnit, clockDomains } = this.shown.unit.settings;
      this.post({
        type: 'opened',
        run: run.id,
        fileName,
        ...waveform,
        ...(layout && { layout }),
        ...(timeUnit && { timeUnit }),
        ...(clockDomains && { clockDomainsShown: true }),
      });
      this.hasRows = true;
    } catch (error) {
      if (!isWanted()) {
        return;
      }
      this.onOpeningFailed(run, error);
    }
    this.watch = new FileWatch(this.file.fsPath, run.stamp, () =>
      this.post({ type: 'fileChanged', canLoad: this.current?.state === 'open' })
    );
  }

  /** Makes a run the current one and ends the one before. */
  private show(run: Run): void {
    if (run === this.next) {
      const previous = this.current;
      this.current = run;
      this.next = undefined;
      this.end(previous);
    }
  }

  private onOpeningFailed(run: Run, error: unknown): void {
    this.logger.error('Failed to open the waveform', error as Error);
    const isReload = run === this.next;
    const message = openingFailure(error, run.stamp, isReload);
    run.state = 'failed';
    if (isReload && isOnShow(this.current)) {
      this.next = undefined;
      this.end(run);
      this.post({ type: 'reloadFailed', message });
    } else {
      this.show(run);
      this.post({ type: 'error', message });
    }
  }

  /** Answers a request about the signals of a run, if it is still on show then. */
  private async answer(
    run: Run,
    load: (run: Run) => Promise<WaveformToWebviewMessage>
  ): Promise<void> {
    if (run.state === 'outdated') {
      return;
    }
    try {
      const message = await load(run);
      if (run === this.current) {
        this.post(message);
      }
    } catch (error) {
      void this.onReadFailed(run, error);
    }
  }

  private openStreams(run: Run, streams: WaveStream[]): void {
    run.streams?.dispose();
    run.streams = new WaveformStreams({
      waveform: this.file,
      streams,
      shown: this.shown,
      formats: this.formats,
      search: this.search,
      loadBeats: (signals, format) =>
        run.state === 'outdated'
          ? Promise.reject(new Error('The file has changed.'))
          : run.session.loadBeats(signals, format),
      post: (message) => {
        if (run === this.current) {
          this.post(message);
        }
      },
      onReadError: (error) => void this.onReadFailed(run, error),
    });
  }

  /** A request failed, which ends the session. The run stays on show if a new one is the reason. */
  private async onReadFailed(run: Run, error: unknown): Promise<void> {
    if (run.state === 'open') {
      const isUnchanged = isSameStamp(await stampOf(this.file.fsPath), run.stamp);
      // Another request that failed with this one may have been faster.
      if (run !== this.current || run.state !== 'open') {
        return;
      }
      if (!isUnchanged) {
        run.state = 'outdated';
        this.endWatch();
        this.post({ type: 'fileChanged', canLoad: false });
        return;
      }
    }
    if (run !== this.current || run.state === 'outdated') {
      return;
    }
    this.logger.error('Failed to read the waveform', error as Error);
    if (run.state === 'open') {
      run.state = 'failed';
      run.streams?.dispose();
    }
    this.post({ type: 'error', message: messageOf(error) });
  }

  private choose<K extends keyof LayoutSettings>(setting: K, value: LayoutSettings[K]): void {
    this.shown
      .chooseSetting(setting, value)
      .catch((error) => this.logger.error(`Failed to remember ${setting}`, error as Error));
  }

  private postSettings(): void {
    this.postTimeUnit();
    this.postClockDomainsShown();
  }

  private postTimeUnit(): void {
    this.post({ type: 'timeUnit', unit: this.shown.unit.settings.timeUnit });
  }

  private postClockDomainsShown(): void {
    const isOn = this.shown.unit.settings.clockDomains ?? false;
    this.post({ type: 'clockDomainsShown', isOn });
  }

  private post(message: WaveformToWebviewMessage): void {
    void this.webview.postMessage(message);
  }

  private end(run: Run | undefined): void {
    run?.session.dispose();
    run?.streams?.dispose();
  }

  private endWatch(): void {
    this.watch?.dispose();
    this.watch = undefined;
  }

  private endAll(): void {
    const runs = [this.current, this.next];
    this.current = undefined;
    this.next = undefined;
    this.endWatch();
    runs.forEach((run) => this.end(run));
  }

  private distPath(...segments: string[]): string {
    return vscode.Uri.joinPath(this.context.extensionUri, 'dist', ...segments).fsPath;
  }
}
