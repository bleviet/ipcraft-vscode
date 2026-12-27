import * as vscode from 'vscode';
import { Logger } from '../utils/Logger';

/**
 * Service responsible for generating HTML content for the webview
 */
export class HtmlGenerator {
  private readonly logger = new Logger('HtmlGenerator');

  constructor(private readonly context: vscode.ExtensionContext) {}

  /**
   * Generate the complete HTML document for the webview
   */
  generateHtml(webview: vscode.Webview): string {
    return this.generateHtmlForEditor(webview, {
      scriptName: 'webview.js',
      styleName: 'webview.css',
      rootId: 'root',
      title: 'Memory Map Editor',
      logMessage: 'Generating HTML for webview',
    });
  }

  /**
   * Generate HTML for IP Core editor webview
   */
  generateIpCoreHtml(webview: vscode.Webview): string {
    return this.generateHtmlForEditor(webview, {
      scriptName: 'ipcore.js',
      styleName: 'ipcore.css',
      rootId: 'ipcore-root',
      title: 'IP Core Editor',
      logMessage: 'Generating IP Core HTML for webview',
    });
  }

  generateDataInspectorHtml(webview: vscode.Webview): string {
    return this.generateHtmlForEditor(webview, {
      scriptName: 'dataInspector.js',
      styleName: 'dataInspector.css',
      rootId: 'data-inspector-root',
      title: 'IPCraft Data Inspector',
      logMessage: 'Generating Data Inspector HTML',
    });
  }

  generateSystemDiagramHtml(webview: vscode.Webview): string {
    return this.generateHtmlForEditor(webview, {
      // elk.bundled.js defines the global `ELK` the bundle takes as an external; the CLI loads the same file.
      extraScripts: ['elk.bundled.js'],
      scriptName: 'systemDiagram.js',
      styleName: 'systemDiagram.css',
      rootId: 'system-diagram-root',
      title: 'IPCraft System Diagram',
      logMessage: 'Generating System Diagram HTML',
    });
  }

  generateWaveformHtml(webview: vscode.Webview): string {
    return this.generateHtmlForEditor(webview, {
      scriptName: 'waveform.js',
      styleName: 'waveform.css',
      rootId: 'waveform-root',
      title: 'IPCraft Waveform Viewer',
      logMessage: 'Generating Waveform Viewer HTML',
    });
  }

  private generateHtmlForEditor(
    webview: vscode.Webview,
    options: {
      scriptName: string;
      styleName: string;
      rootId: string;
      title: string;
      logMessage: string;
      /** Files of `dist/` loaded before the main script. */
      extraScripts?: string[];
    }
  ): string {
    const scriptUri = this.getWebviewUri(webview, 'dist', options.scriptName);
    const stylesheetUri = this.getWebviewUri(webview, 'dist', options.styleName);

    const extraScriptTags = (options.extraScripts ?? [])
      .map(
        (name) => `<script src="${this.getWebviewUri(webview, 'dist', name).toString()}"></script>`
      )
      .join('\n        ');

    const csp = this.getContentSecurityPolicy(webview);

    this.logger.debug(options.logMessage);

    return `
      <!DOCTYPE html>
      <html lang="en">
      <head>
        <meta charset="UTF-8">
        <meta name="viewport" content="width=device-width, initial-scale=1.0">
        ${csp}
        ${this.getStylesheets(stylesheetUri)}
        <title>${options.title}</title>
      </head>
      <body class="bg-gray-50 text-gray-900 font-sans h-screen flex flex-col overflow-hidden">
        <div id="${options.rootId}"></div>
        ${extraScriptTags}
        <script src="${scriptUri.toString()}"></script>
      </body>
      </html>
    `;
  }

  /**
   * Get a webview URI for a resource in the extension
   */
  private getWebviewUri(webview: vscode.Webview, ...pathSegments: string[]): vscode.Uri {
    return webview.asWebviewUri(vscode.Uri.joinPath(this.context.extensionUri, ...pathSegments));
  }

  /**
   * Generate Content Security Policy meta tag
   */
  private getContentSecurityPolicy(webview: vscode.Webview): string {
    return `
      <meta
        http-equiv="Content-Security-Policy"
        content="default-src 'none';
                 style-src ${webview.cspSource};
                 font-src ${webview.cspSource};
                 script-src ${webview.cspSource};"
      >
    `;
  }

  private getStylesheets(stylesheetUri: vscode.Uri): string {
    // Codicon CSS and its font are bundled into the webview stylesheet by webpack;
    // do not link node_modules, which is excluded from the packaged VSIX.
    return `<link href="${stylesheetUri.toString()}" rel="stylesheet" />`;
  }
}
