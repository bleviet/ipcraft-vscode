import * as vscode from 'vscode';
import { WaveformPanel } from '../../../../providers/waveform/WaveformPanel';
import type {
  WaveformToExtensionMessage,
  WaveformToWebviewMessage,
} from '../../../../shared/messages/waveform';

/** A panel for a file, with the page replaced by `send` and the messages it gets. */
export function openPanel(fsPath: string) {
  (vscode.Uri.joinPath as jest.Mock).mockImplementation(
    (base: { fsPath: string }, ...segments: string[]) => ({
      fsPath: [base.fsPath, ...segments].join('/'),
    })
  );
  const posted: WaveformToWebviewMessage[] = [];
  let send!: (message: WaveformToExtensionMessage) => void;
  const webview = {
    postMessage: (message: WaveformToWebviewMessage) => {
      posted.push(message);
      return Promise.resolve(true);
    },
    onDidReceiveMessage: (handler: typeof send) => {
      send = handler;
      return { dispose: () => undefined };
    },
  };
  const panel = new WaveformPanel(
    { scheme: 'file', fsPath } as vscode.Uri,
    webview as unknown as vscode.Webview,
    { extensionUri: { fsPath: '/ext' }, workspaceState: {} } as vscode.ExtensionContext
  );
  return {
    panel,
    send,
    /** The messages since the last call. */
    take: () => posted.splice(0),
  };
}
