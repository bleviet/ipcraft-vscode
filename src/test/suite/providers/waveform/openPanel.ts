import type * as vscode from 'vscode';
import { WaveformPanel } from '../../../../providers/waveform/WaveformPanel';
import type {
  WaveformToExtensionMessage,
  WaveformToWebviewMessage,
} from '../../../../shared/messages/waveform';
import { mockWorkspaceFiles } from './workspaceFiles';

/**
 * A panel for a file, with the page replaced by `send` and the messages it gets. The file itself
 * is read from disk, its layout from `workspace`.
 */
export function openPanel(fsPath: string, workspace = mockWorkspaceFiles()) {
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
    workspace.uriOf(fsPath),
    webview as unknown as vscode.Webview,
    {
      extensionUri: workspace.uriOf('/ext'),
      workspaceState: workspace.memento,
    } as vscode.ExtensionContext
  );
  return {
    panel,
    send,
    workspace,
    /** The messages since the last call. */
    take: () => posted.splice(0),
  };
}
