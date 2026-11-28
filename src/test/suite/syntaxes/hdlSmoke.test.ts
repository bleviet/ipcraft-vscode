/** @jest-environment node */
import * as fs from 'fs';
import * as path from 'path';
import { INITIAL } from 'vscode-textmate';
import { loadHdlGrammar, repoRoot, tokenizeLines } from './tokenizeHdl';
import type { HdlLanguage } from './tokenizeHdl';

const fixtures = 'src/test/fixtures';

const cases: { language: HdlLanguage; file: string; marker: string }[] = [
  { language: 'vhdl', file: `${fixtures}/register-semantics/tb_daq_regs.vhd`, marker: '--' },
  {
    language: 'systemverilog',
    file: `${fixtures}/register-semantics/tb_daq_regs.sv`,
    marker: '//',
  },
  {
    language: 'verilog',
    file: `${fixtures}/reports/quartus/platform_designer_system/top.v`,
    marker: '//',
  },
];

describe('HDL grammars tokenize real repository files', () => {
  it.each(cases)('$language: $file', async ({ language, file, marker }) => {
    const source = fs.readFileSync(path.join(repoRoot, file), 'utf8');
    const grammar = await loadHdlGrammar(language);
    const lines = source.split(/\r?\n/);
    const tokenized = tokenizeLines(grammar, source);

    expect(tokenized.flat().length).toBeGreaterThan(0);
    // No region (string, block comment, function header) is left open at the end of the file.
    const endState = lines.reduce(
      (state, line) => grammar.tokenizeLine(line, state).ruleStack,
      INITIAL
    );
    expect(endState.depth).toBe(grammar.tokenizeLine('', INITIAL).ruleStack.depth);

    lines.forEach((line, index) => {
      if (line.trim().startsWith(marker)) {
        const tokens = tokenized[index].filter((t) => t.text.trim() !== '');
        expect(tokens).toHaveLength(1);
        expect(tokens[0].scopes.some((s) => s.startsWith('comment.line'))).toBe(true);
      }
    });
  });
});
