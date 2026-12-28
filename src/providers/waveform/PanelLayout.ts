/**
 * The signal layout of one waveform viewer: which file belongs to the waveform, and reading and
 * writing it. The rows are made and shown by the page.
 */

import * as path from 'path';
import * as vscode from 'vscode';
import { readLayout, writeLayout } from '../../services/waveform/layoutFile';
import type { LayoutRow, WaveLayout } from '../../shared/waveLayout';
import { Logger } from '../../utils/Logger';
import { toChoice, toLayoutStream } from './layoutStreams';
import type { FileChoices, LayoutUnit } from './LayoutUnit';
import { shorten, showError, showStatus, showWarning } from './notifications';
import type { ShownLayout } from './ShownLayout';

export interface PanelLayoutOptions {
  waveform: vscode.Uri;
  /** Shared with the streams of the panel, which have the formats and clocks of the layout. */
  shown: ShownLayout;
  /** Whether the page has rows, so that others can replace them. */
  hasRows: () => boolean;
  /** Shows the rows of a layout that the user has loaded, the `load`th of the panel. */
  show: (rows: LayoutRow[], load: number) => void;
  /** Another layout is on show, with other choices for the streams and other settings. */
  onChoicesReplaced: () => void;
}

/** What was read for an opening. */
export type LayoutForOpening =
  | { uri: vscode.Uri; content: Uint8Array; layout: WaveLayout }
  | { uri: vscode.Uri; error: unknown };

const FILTERS = { 'Signal layouts': ['yml', 'yaml'] };
const OVERWRITE = 'Overwrite';
/** Leaves room for the reason in a message. */
const MAX_PATH = 150;

const isMissing = (error: unknown): boolean =>
  (error as { code?: unknown } | undefined)?.code === 'FileNotFound';

const messageOf = (error: unknown): string =>
  error instanceof Error ? error.message : String(error);

const displayPath = (uri: vscode.Uri): string =>
  shorten(vscode.workspace.asRelativePath(uri, false), MAX_PATH);

const choicesOf = (
  { streams = [], timeUnit, clockDomains }: WaveLayout,
  layout: vscode.Uri
): FileChoices => ({
  streams: streams.map((stream) => toChoice(stream, layout)),
  settings: { timeUnit, clockDomains },
});

/**
 * The layouts between which one page goes back and forth with undo and redo. A reloaded page has
 * its own, so that a save of the old one that still waits for a dialog changes nothing for it.
 */
class PageLayouts {
  /** By the number of the load; 0: the layout of the opening. */
  readonly ofLoad = new Map<number, LayoutUnit>();
  /** What was last read from a file or written to it, by its URI. */
  private readonly contents = new Map<string, Uint8Array>();

  constructor(first: LayoutUnit) {
    this.ofLoad.set(0, first);
  }

  setKnown(file: vscode.Uri, content: Uint8Array): void {
    this.contents.set(file.toString(), content);
  }

  isKnown(file: vscode.Uri, content: Uint8Array): boolean {
    const known = this.contents.get(file.toString());
    return known !== undefined && Buffer.compare(content, known) === 0;
  }
}

export class PanelLayout {
  private readonly logger = new Logger('PanelLayout');
  /** The layout beside the waveform. Waveforms of one name in several file formats share it. */
  private readonly beside: vscode.Uri;
  private page: PageLayouts;
  /** Saving and loading come one after the other. */
  private queue: Promise<void> = Promise.resolve();
  /** For each action, the dialogs that have closed. */
  private readonly dialogs = { save: 0, load: 0 };
  private loads = 0;

  constructor(private readonly options: PanelLayoutOptions) {
    const { waveform, shown } = options;
    this.page = new PageLayouts(shown.unit);
    const { name } = path.parse(waveform.fsPath);
    this.beside = vscode.Uri.joinPath(waveform, '..', `${name}.wave.yml`);
  }

  /** The page starts, perhaps again. */
  onPageReady(): void {
    this.page = new PageLayouts(this.options.shown.start());
  }

  /** Reads the layout that belongs to the waveform; undefined without one. Changes nothing yet. */
  async readForOpening(): Promise<LayoutForOpening | undefined> {
    const remembered = this.options.shown.rememberedFile();
    return (remembered && (await this.tryRead(remembered))) ?? (await this.tryRead(this.beside));
  }

  /** Uses what was read, now that the waveform is open, and returns the rows to show. */
  useForOpening(read: LayoutForOpening | undefined): LayoutRow[] | undefined {
    const { unit } = this.options.shown;
    // A broken one is still the file of the waveform; saving asks before it replaces it.
    unit.useFile(read?.uri, { streams: [], settings: {} });
    if (!read) {
      return undefined;
    }
    if ('error' in read) {
      this.logger.error('Failed to read the signal layout', read.error as Error);
      void showWarning(
        `The waveform opens without its signal layout. ${displayPath(read.uri)}: ${messageOf(read.error)}`
      );
      return undefined;
    }
    this.page.setKnown(read.uri, read.content);
    unit.useFile(read.uri, choicesOf(read.layout, read.uri));
    return read.layout.rows;
  }

  /**
   * `load`: that of the layout that the rows come from, 0 for those before any load. Goes on when
   * the panel closes meanwhile: the user has asked for the file.
   */
  save(rows: LayoutRow[], asNewFile: boolean, load: number): Promise<void> {
    const { page } = this;
    const unit = page.ofLoad.get(load);
    const dialogs = this.dialogs.save;
    return this.enqueue('save', async () => {
      if (!unit) {
        throw new Error('It is not known which layout these rows belong to.');
      }
      const own = unit.file;
      const file =
        own && !asNewFile
          ? (await this.mayOverwrite(page, own, dialogs)) && own
          : await this.askForFile(own, dialogs);
      if (file) {
        await this.write(page, unit, file, rows);
      }
    });
  }

  load(): Promise<void> {
    const dialogs = this.dialogs.load;
    return this.enqueue('load', () => this.loadNow(dialogs));
  }

  /** An undo or redo of the page has brought back the rows of a load. */
  showLoad(load: number): void {
    const unit = this.page.ofLoad.get(load);
    if (unit) {
      this.showUnit(unit).catch((error: unknown) =>
        this.logger.error('Failed to remember the layout on show', error as Error)
      );
    }
  }

  private enqueue(action: 'save' | 'load', run: () => Promise<void>): Promise<void> {
    this.queue = this.queue.then(run).catch((error: unknown) => {
      this.logger.error(`Failed to ${action} the signal layout`, error as Error);
      showError(`Cannot ${action} the signal layout. ${messageOf(error)}`);
    });
    return this.queue;
  }

  /** The dialog asks itself before it replaces a file. */
  private askForFile(own: vscode.Uri | undefined, dialogs: number) {
    return this.ask('save', dialogs, () =>
      vscode.window.showSaveDialog({
        title: 'Save Signal Layout',
        defaultUri: own ?? this.beside,
        filters: FILTERS,
      })
    );
  }

  private async write(
    page: PageLayouts,
    unit: LayoutUnit,
    file: vscode.Uri,
    rows: LayoutRow[]
  ): Promise<void> {
    const { choices, onWritten } = unit.forFile();
    const streams = choices.streams.map((choice) => toLayoutStream(choice, file));
    await naming(file, async () => {
      const text = writeLayout({
        ...choices.settings,
        rows,
        ...(streams.length > 0 && { streams }),
      });
      const content = new TextEncoder().encode(text);
      await vscode.workspace.fs.writeFile(file, content);
      page.setKnown(file, content);
    });
    onWritten(file);
    await this.options.shown.store(unit);
    showStatus(`Signal layout saved to ${displayPath(file)}`);
  }

  /** Asks if the file has a content that the page does not know. */
  private async mayOverwrite(
    page: PageLayouts,
    file: vscode.Uri,
    dialogs: number
  ): Promise<boolean> {
    try {
      if (page.isKnown(file, await vscode.workspace.fs.readFile(file))) {
        return true;
      }
    } catch (error) {
      if (isMissing(error)) {
        return true;
      }
    }
    const answer = await this.ask('save', dialogs, () =>
      showWarning(
        `Replace ${displayPath(file)}?`,
        {
          modal: true,
          detail:
            'The file is not as this viewer last read or saved it. Saving replaces what is in it now.',
        },
        OVERWRITE
      )
    );
    return answer === OVERWRITE;
  }

  private async loadNow(dialogs: number): Promise<void> {
    const [uri] =
      (await this.ask('load', dialogs, () =>
        vscode.window.showOpenDialog({
          title: 'Load Signal Layout',
          canSelectMany: false,
          defaultUri: vscode.Uri.joinPath(this.options.shown.unit.file ?? this.beside, '..'),
          filters: FILTERS,
        })
      )) ?? [];
    if (!uri) {
      return;
    }
    const { content, layout } = await naming(uri, () => this.read(uri));
    if (!this.options.hasRows()) {
      return;
    }
    // First the rows: the packet rows among them wait for the formats that follow.
    const load = ++this.loads;
    this.options.show(layout.rows, load);
    const unit = this.options.shown.unit.loaded(uri, choicesOf(layout, uri));
    this.page.setKnown(uri, content);
    this.page.ofLoad.set(load, unit);
    await this.showUnit(unit);
  }

  private async showUnit(unit: LayoutUnit): Promise<void> {
    const stored = this.options.shown.show(unit);
    this.options.onChoicesReplaced();
    await stored;
  }

  /**
   * Shows a dialog, unless there was one for the same action since the user asked for it,
   * `dialogs` being the count at that time: pressing a key twice must not bring up two.
   */
  private async ask<T>(
    action: 'save' | 'load',
    dialogs: number,
    show: () => Thenable<T>
  ): Promise<T | undefined> {
    if (dialogs !== this.dialogs[action]) {
      return undefined;
    }
    try {
      return await show();
    } finally {
      this.dialogs[action]++;
    }
  }

  private async read(uri: vscode.Uri): Promise<{ content: Uint8Array; layout: WaveLayout }> {
    const content = await vscode.workspace.fs.readFile(uri);
    return { content, layout: readLayout(new TextDecoder().decode(content)) };
  }

  /** Undefined when there is no such file. */
  private async tryRead(uri: vscode.Uri): Promise<LayoutForOpening | undefined> {
    try {
      return { uri, ...(await this.read(uri)) };
    } catch (error) {
      return isMissing(error) ? undefined : { uri, error };
    }
  }
}

/** Adds the name of the file to an error. */
async function naming<T>(file: vscode.Uri, action: () => Promise<T>): Promise<T> {
  try {
    return await action();
  } catch (error) {
    throw new Error(`${displayPath(file)}: ${messageOf(error)}`);
  }
}
