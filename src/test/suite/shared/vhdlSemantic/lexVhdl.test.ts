import { lexVhdl } from '../../../../shared/vhdlSemantic';

/** Compact view of the token stream: identifier keys and symbol kinds. */
function lex(text: string): string[] {
  return lexVhdl(text).map((t) => (t.kind === 'ident' ? t.key : t.kind));
}

describe('lexVhdl', () => {
  it('lexes identifiers case-insensitively with offsets', () => {
    const tokens = lexVhdl('  Clk_I : in');
    expect(tokens.map((t) => [t.kind, t.key, t.offset, t.length])).toEqual([
      ['ident', 'clk_i', 2, 5],
      ['colon', '', 8, 1],
      ['ident', 'in', 10, 2],
    ]);
  });

  it('emits the structural symbols', () => {
    expect(lex("( ) ; : , . => '")).toEqual([
      'lparen',
      'rparen',
      'semi',
      'colon',
      'comma',
      'dot',
      'arrow',
      'tick',
    ]);
  });

  it('does not turn := into a colon or <= / >= into an arrow', () => {
    expect(lex('a := b <= c >= d')).toEqual(['a', 'b', 'c', 'd']);
  });

  it('skips line and block comments', () => {
    expect(lex('a -- b c\nd /* e\nf */ g /* unterminated h')).toEqual(['a', 'd', 'g']);
    expect(lex('a - b')).toEqual(['a', 'b']);
  });

  it('skips strings, including doubled quotes and unterminated ones', () => {
    expect(lex('a "b c" d')).toEqual(['a', 'd']);
    expect(lex('a "say ""hi"" b" d')).toEqual(['a', 'd']);
    expect(lex('a "unterminated b\nd')).toEqual(['a', 'd']);
    expect(lex('a "unterminated b\r\nd')).toEqual(['a', 'd']);
  });

  it('does not treat bit-string base specifiers as identifiers', () => {
    expect(lex('a x"1F" b o"17" c 8ux"FF" d B"1010" e')).toEqual(['a', 'b', 'c', 'd', 'e']);
    expect(lex('x <= 12UX"ab_cd";')).toEqual(['x', 'semi']);
  });

  it('distinguishes character literals from the attribute tick', () => {
    expect(lex("a <= '0';")).toEqual(['a', 'semi']);
    expect(lex("a <= '(' & ')' & 'b';")).toEqual(['a', 'semi']);
    expect(lex("clk'event")).toEqual(['clk', 'tick', 'event']);
    expect(lex("t'('1')")).toEqual(['t', 'tick', 'lparen', 'rparen']);
    expect(lex("s(1)'length")).toEqual(['s', 'lparen', 'rparen', 'tick', 'length']);
    expect(lex("x(i)'event and y = 'U'")).toEqual([
      'x',
      'lparen',
      'i',
      'rparen',
      'tick',
      'event',
      'and',
      'y',
    ]);
  });

  it('treats a tick after a reserved word as a character literal', () => {
    expect(lex("when 'X' => a <= b; else 'Z'")).toEqual([
      'when',
      'arrow',
      'a',
      'b',
      'semi',
      'else',
    ]);
    expect(lex("if clk = '1' then")).toEqual(['if', 'clk', 'then']);
  });

  it('skips integer, real and based literals without leaking identifiers', () => {
    expect(lex('a 16#FF_FF# b 1_000 c 1.5e-3 d 2#1010#e3 e 1E+6 f 16#1.F#')).toEqual([
      'a',
      'b',
      'c',
      'd',
      'e',
      'f',
    ]);
    expect(lex('x 10ns')).toEqual(['x', 'ns']);
  });

  it('skips extended identifiers', () => {
    expect(lex('a \\weird name\\ b \\esc\\\\aped\\ c')).toEqual(['a', 'b', 'c']);
    expect(lex('a \\unterminated b\nc')).toEqual(['a', 'c']);
  });

  it('keeps dots between names and ignores digits after them in numbers', () => {
    expect(lex('work.pkg.all')).toEqual(['work', 'dot', 'pkg', 'dot', 'all']);
    expect(lex('r.f(3).g')).toEqual(['r', 'dot', 'f', 'lparen', 'rparen', 'dot', 'g']);
  });

  it('returns no tokens for empty or whitespace-only text', () => {
    expect(lexVhdl('')).toEqual([]);
    expect(lexVhdl(' \n\t')).toEqual([]);
  });
});
