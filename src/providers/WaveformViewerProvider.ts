import * as path from 'path';
import * as vscode from 'vscode';
import { HtmlGenerator } from '../services/HtmlGenerator';
import { loadRuntimeBusLibrary } from '../services/loadRuntimeBusLibrary';
import { resolveResourceRoots } from '../services/ResourceRoots';
import { WaveformSession } from '../services/waveform/WaveformSession';
import type {
  WaveStream,
  WaveformToExtensionMessage,
  WaveformToWebviewMessage,
} from '../shared/messages/waveform';
import { Logger } from '../utils/Logger';
import { WaveformStreams } from './waveform/WaveformStreams';

/** Read-only custom editor that shows a VCD, GHW or FST file as waves. */
export class WaveformViewerProvider implements vscode.CustomReadonlyEditorProvider {
  private readonly logger = new Logger('WaveformViewerProvider');
  private readonly htmlGenerator: HtmlGenerator;

  constructor(private readonly context: vscode.ExtensionContext) {
    this.htmlGenerator = new HtmlGenerator(context);
  }

  openCustomDocument(uri: vscode.Uri): vscode.CustomDocument {
    return { uri, dispose: () => undefined };
  }

  resolveCustomEditor(document: vscode.CustomDocument, webviewPanel: vscode.WebviewPanel): void {
    const { webview } = webviewPanel;
    webview.options = {
      enableScripts: true,
      localResourceRoots: [vscode.Uri.joinPath(this.context.extensionUri, 'dist')],
    };
    webview.html = this.htmlGenerator.generateWaveformHtml(webview);

    /** The session of the page on show; undefined before `ready` and after the panel closed. */
    let session: WaveformSession | undefined;
    /** The packet formats for that page; undefined until it names its streams. */
    let streams: WaveformStreams | undefined;

    /** Posts for `owner`, unless the panel closed or the page reloaded meanwhile. */
    const post = (owner: WaveformSession, message: WaveformToWebviewMessage) => {
      if (owner === session) {
        void webview.postMessage(message);
      }
    };
    const postError = (owner: WaveformSession, error: unknown) => {
      if (owner === session) {
        this.logger.error('Failed to read the waveform', error as Error);
        post(owner, {
          type: 'error',
          message: error instanceof Error ? error.message : String(error),
        });
      }
    };

    const open = async () => {
      // A reloaded page is ready again and knows nothing of the previous session.
      session?.dispose();
      streams?.dispose();
      streams = undefined;
      if (document.uri.scheme !== 'file') {
        const message: WaveformToWebviewMessage = {
          type: 'error',
          message: `The waveform viewer reads local files only, not "${document.uri.scheme}:" files.`,
        };
        void webview.postMessage(message);
        return;
      }
      const filePath = document.uri.fsPath;
      const fileName = path.basename(filePath);
      const current = new WaveformSession({
        workerPath: this.distPath('waveformWorker.js'),
        wasmPath: this.distPath('resources', 'waveform.wasm'),
        filePath,
      });
      session = current;
      try {
        const waveform = await current.open((bytesRead, totalBytes) =>
          post(current, { type: 'progress', fileName, bytesRead, totalBytes })
        );
        post(current, { type: 'opened', fileName, ...waveform });
      } catch (error) {
        postError(current, error);
      }
    };

    const loadSignals = async (signalIds: number[]) => {
      const current = session;
      if (!current) {
        return;
      }
      try {
        post(current, { type: 'signals', signals: await current.loadSignals(signalIds) });
      } catch (error) {
        postError(current, error);
      }
    };

    const openStreams = (found: WaveStream[]) => {
      const current = session;
      if (!current) {
        return;
      }
      streams?.dispose();
      streams = new WaveformStreams({
        waveform: document.uri,
        streams: found,
        memento: this.context.workspaceState,
        loadLibrary: async () =>
          loadRuntimeBusLibrary(resolveResourceRoots(this.context.extensionPath), document.uri),
        loadBeats: (signals, format) => current.loadBeats(signals, format),
        post: (message) => post(current, message),
        onReadError: (error) => postError(current, error),
      });
    };

    const messages = webview.onDidReceiveMessage((message: WaveformToExtensionMessage) => {
      switch (message.type) {
        case 'ready':
          void open();
          break;
        case 'loadSignals':
          void loadSignals(message.signalIds);
          break;
        case 'streams':
          openStreams(message.streams);
          break;
        case 'pickPacketFormat':
        case 'pickClock':
        case 'loadPackets':
          streams?.handle(message);
          break;
      }
    });
    webviewPanel.onDidDispose(() => {
      messages.dispose();
      session?.dispose();
      session = undefined;
      streams?.dispose();
    });
  }

  private distPath(...segments: string[]): string {
    return vscode.Uri.joinPath(this.context.extensionUri, 'dist', ...segments).fsPath;
  }
}
