import * as vscode from 'vscode';
import { HtmlGenerator } from '../services/HtmlGenerator';
import { WaveformPanel } from './waveform/WaveformPanel';

/** Read-only custom editor that shows a VCD, GHW or FST file as waves. */
export class WaveformViewerProvider implements vscode.CustomReadonlyEditorProvider {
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
    const panel = new WaveformPanel(document.uri, webview, this.context);
    webviewPanel.onDidDispose(() => panel.dispose());
  }
}
