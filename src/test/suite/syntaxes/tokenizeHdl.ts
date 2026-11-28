import * as fs from 'fs';
import * as path from 'path';
import { INITIAL, Registry, parseRawGrammar } from 'vscode-textmate';
import type { IGrammar } from 'vscode-textmate';
import { createOnigScanner, createOnigString, loadWASM } from 'vscode-oniguruma';

export type HdlLanguage = 'vhdl' | 'verilog' | 'systemverilog';

export interface HdlToken {
  text: string;
  scopes: string[];
}

export const repoRoot = path.resolve(__dirname, '../../../..');
export const syntaxesDir = path.join(repoRoot, 'syntaxes');

const scopeToFile: Record<string, string> = {
  'source.vhdl': 'vhdl.tmLanguage.json',
  'source.verilog': 'verilog.tmLanguage.json',
  'source.systemverilog': 'systemverilog.tmLanguage.json',
};

let registry: Registry | undefined;

async function getRegistry(): Promise<Registry> {
  if (registry) {
    return registry;
  }
  const wasm = fs.readFileSync(
    path.join(repoRoot, 'node_modules/vscode-oniguruma/release/onig.wasm')
  );
  // Copy into an ArrayBuffer created in this realm: Jest's cross-realm ArrayBuffer is rejected.
  const bytes = new Uint8Array(wasm.length);
  bytes.set(wasm);
  await loadWASM(bytes.buffer);
  registry = new Registry({
    onigLib: Promise.resolve({ createOnigScanner, createOnigString }),
    loadGrammar: (scopeName) => {
      const file = scopeToFile[scopeName];
      if (!file) {
        return Promise.resolve(null);
      }
      const content = fs.readFileSync(path.join(syntaxesDir, file), 'utf8');
      return Promise.resolve(parseRawGrammar(content, file));
    },
  });
  return registry;
}

export async function loadHdlGrammar(language: HdlLanguage): Promise<IGrammar> {
  const grammar = await (await getRegistry()).loadGrammar(`source.${language}`);
  if (!grammar) {
    throw new Error(`Grammar source.${language} did not load`);
  }
  return grammar;
}

/** Tokenizes every line of `source`; each token carries its text and full scope stack. */
export function tokenizeLines(grammar: IGrammar, source: string): HdlToken[][] {
  let ruleStack = INITIAL;
  return source.split(/\r?\n/).map((line) => {
    const result = grammar.tokenizeLine(line, ruleStack);
    ruleStack = result.ruleStack;
    return result.tokens.map((token) => ({
      text: line.slice(token.startIndex, token.endIndex),
      scopes: token.scopes,
    }));
  });
}

export async function tokenize(language: HdlLanguage, source: string): Promise<HdlToken[]> {
  return tokenizeLines(await loadHdlGrammar(language), source).flat();
}

/**
 * Innermost scope of the token whose text equals `text`. A construct split over several tokens
 * (a block comment, for instance) matches when the consecutive tokens spell `text` and share
 * one innermost scope. Undefined when absent.
 */
export function scopeOf(tokens: HdlToken[], text: string): string | undefined {
  for (let start = 0; start < tokens.length; start++) {
    let joined = '';
    for (let end = start; end < tokens.length && joined.length < text.length; end++) {
      joined += tokens[end].text;
      if (joined === text) {
        const scopes = new Set(tokens.slice(start, end + 1).map((t) => t.scopes.at(-1)));
        return scopes.size === 1 ? [...scopes][0] : undefined;
      }
    }
  }
  return undefined;
}
