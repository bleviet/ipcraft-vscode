import * as vscode from 'vscode';
import { findVhdlInterfaceReferences } from '../shared/vhdlSemantic';

/** Semantic token type ids; `package.json` `contributes.semanticTokenTypes` declares the same ids. */
export const VHDL_SEMANTIC_TOKEN_TYPES = ['hdlPort', 'hdlGeneric'] as const;

const TYPE_INDEX = { port: 0, generic: 1 } as const;

/** Colors the ports and generics of a VHDL entity wherever its architecture uses them. */
export function registerVhdlSemanticTokens(context: vscode.ExtensionContext): void {
  context.subscriptions.push(
    vscode.languages.registerDocumentSemanticTokensProvider(
      { language: 'vhdl' },
      { provideDocumentSemanticTokens },
      new vscode.SemanticTokensLegend([...VHDL_SEMANTIC_TOKEN_TYPES])
    )
  );
}

export function provideDocumentSemanticTokens(
  document: vscode.TextDocument,
  token: vscode.CancellationToken
): vscode.SemanticTokens | undefined {
  if (token.isCancellationRequested) {
    return undefined;
  }
  const builder = new vscode.SemanticTokensBuilder();
  for (const ref of findVhdlInterfaceReferences(document.getText())) {
    const start = document.positionAt(ref.offset);
    builder.push(start.line, start.character, ref.length, TYPE_INDEX[ref.kind]);
  }
  return builder.build();
}
