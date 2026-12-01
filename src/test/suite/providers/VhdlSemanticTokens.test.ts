import * as vscode from 'vscode';
import {
  provideDocumentSemanticTokens,
  registerVhdlSemanticTokens,
  VHDL_SEMANTIC_TOKEN_TYPES,
} from '../../../providers/VhdlSemanticTokens';

const TEXT = [
  'entity e is',
  '  generic (W : natural := 8);',
  '  port (Clk : in bit);',
  'end entity;',
  'architecture rtl of e is begin',
  '  x <= Clk; -- Clk',
  'end architecture;',
].join('\n');

/** Minimal document: only the members the provider uses. */
function documentOf(text: string): vscode.TextDocument {
  const lineStarts = [0];
  for (let i = 0; i < text.length; i++) {
    if (text[i] === '\n') {
      lineStarts.push(i + 1);
    }
  }
  return {
    getText: () => text,
    positionAt: (offset: number) => {
      let line = lineStarts.length - 1;
      while (lineStarts[line] > offset) {
        line--;
      }
      return { line, character: offset - lineStarts[line] };
    },
  } as unknown as vscode.TextDocument;
}

const token = (cancelled: boolean): vscode.CancellationToken =>
  ({ isCancellationRequested: cancelled }) as vscode.CancellationToken;

describe('VhdlSemanticTokens', () => {
  it('registers a VHDL provider with the port and generic legend', () => {
    const context = { subscriptions: [] as unknown[] } as unknown as vscode.ExtensionContext;
    registerVhdlSemanticTokens(context);

    const register = vscode.languages.registerDocumentSemanticTokensProvider as jest.Mock;
    expect(register).toHaveBeenCalledTimes(1);
    const [selector, provider, legend] = register.mock.calls[0] as [
      unknown,
      { provideDocumentSemanticTokens: unknown },
      vscode.SemanticTokensLegend,
    ];
    expect(selector).toEqual({ language: 'vhdl' });
    expect(provider.provideDocumentSemanticTokens).toBe(provideDocumentSemanticTokens);
    expect(legend.tokenTypes).toEqual(['hdlPort', 'hdlGeneric']);
    expect(legend.tokenTypes).toEqual([...VHDL_SEMANTIC_TOKEN_TYPES]);
    expect(legend.tokenModifiers).toEqual([]);
    expect(context.subscriptions).toHaveLength(1);
  });

  it('emits line, character, length and type for each reference', () => {
    const result = provideDocumentSemanticTokens(documentOf(TEXT), token(false)) as unknown as {
      pushes: unknown[];
    };
    expect(result.pushes).toEqual([
      [1, 11, 1, 1, undefined], // W: generic
      [2, 8, 3, 0, undefined], // Clk: port
      [5, 7, 3, 0, undefined], // Clk use in the architecture
    ]);
  });

  it('returns early when the request is cancelled', () => {
    const getText = jest.fn(() => TEXT);
    const document = { ...documentOf(TEXT), getText } as unknown as vscode.TextDocument;
    expect(provideDocumentSemanticTokens(document, token(true))).toBeUndefined();
    expect(getText).not.toHaveBeenCalled();
  });
});
