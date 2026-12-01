/** @jest-environment node */
import * as fs from 'fs';
import * as path from 'path';
import { VHDL_SEMANTIC_TOKEN_TYPES } from '../../../providers/VhdlSemanticTokens';
import { repoRoot } from './tokenizeHdl';

interface Manifest {
  contributes: {
    languages: { id: string; extensions: string[]; configuration: string }[];
    grammars: { language: string; scopeName: string; path: string }[];
    semanticTokenTypes: { id: string }[];
    semanticTokenScopes: { language: string; scopes: Record<string, string[]> }[];
  };
}

const manifest = JSON.parse(
  fs.readFileSync(path.join(repoRoot, 'package.json'), 'utf8')
) as Manifest;
const { languages, grammars } = manifest.contributes;

const readJson = (relative: string): Record<string, unknown> =>
  JSON.parse(fs.readFileSync(path.join(repoRoot, relative), 'utf8')) as Record<string, unknown>;

describe('HDL language contributions', () => {
  it.each(languages.map((l) => [l.id, l.configuration]))(
    'language %s configuration exists and parses',
    (_id, configuration) => {
      expect(() => readJson(configuration)).not.toThrow();
    }
  );

  it.each(grammars.map((g) => [g.language, g.path]))(
    'grammar %s file exists and parses',
    (_language, grammarPath) => {
      expect(() => readJson(grammarPath)).not.toThrow();
    }
  );

  it.each(grammars)('grammar $language scopeName matches the manifest', (grammar) => {
    expect(readJson(grammar.path).scopeName).toBe(grammar.scopeName);
  });

  it.each(grammars)('grammar $language targets a contributed language id', (grammar) => {
    expect(languages.map((l) => l.id)).toContain(grammar.language);
  });

  it('contributes the three HDL languages with their extensions', () => {
    const extensions = Object.fromEntries(languages.map((l) => [l.id, l.extensions]));
    expect(extensions.vhdl).toEqual(['.vhd', '.vhdl', '.vho', '.vht']);
    expect(extensions.verilog).toEqual(['.v', '.vh', '.vl']);
    expect(extensions.systemverilog).toEqual(['.sv', '.svh']);
  });

  it('contributes semantic token types that match the provider legend', () => {
    expect(manifest.contributes.semanticTokenTypes.map((t) => t.id)).toEqual([
      ...VHDL_SEMANTIC_TOKEN_TYPES,
    ]);
  });

  it('maps the VHDL semantic token types to scopes the VHDL grammar emits', () => {
    const vhdl = manifest.contributes.semanticTokenScopes.find((s) => s.language === 'vhdl');
    expect(Object.keys(vhdl?.scopes ?? {}).sort()).toEqual([...VHDL_SEMANTIC_TOKEN_TYPES].sort());
    const grammarText = fs.readFileSync(
      path.join(repoRoot, 'syntaxes/vhdl.tmLanguage.json'),
      'utf8'
    );
    for (const scopes of Object.values(vhdl?.scopes ?? {})) {
      expect(scopes.length).toBeGreaterThan(0);
      for (const scope of scopes) {
        expect({ scope, emitted: grammarText.includes(`"${scope}"`) }).toEqual({
          scope,
          emitted: true,
        });
      }
    }
  });
});
