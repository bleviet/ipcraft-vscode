/** @jest-environment node */
import { tokenize, scopeOf } from './tokenizeHdl';

type Row = [source: string, text: string, scope: string];

async function scopesFor(rows: Row[]): Promise<void> {
  for (const [source, text, scope] of rows) {
    const tokens = await tokenize('vhdl', source);
    expect({ source, text, scope: scopeOf(tokens, text) }).toEqual({ source, text, scope });
  }
}

describe('VHDL grammar', () => {
  it('scopes comments, strings and escapes', async () => {
    await scopesFor([
      ['-- note', '-- note', 'comment.line.double-dash.vhdl'],
      ['/* a block */', '/* a block */', 'comment.block.vhdl'],
      ['x <= "ab";', '"', 'string.quoted.double.vhdl'],
      ['x <= "a""b";', '""', 'constant.character.escape.vhdl'],
    ]);
  });

  it('keeps keywords inside comments and strings as comment/string', async () => {
    await scopesFor([
      ['-- if then entity', '-- if then entity', 'comment.line.double-dash.vhdl'],
      ['/* begin end */', '/* begin end */', 'comment.block.vhdl'],
      ['x <= "begin";', 'begin', 'string.quoted.double.vhdl'],
    ]);
  });

  it('scopes bit-string literals including the prefix', async () => {
    await scopesFor(
      ['x"1F"', '8x"FF"', 'b"1010_1010"', 'o"17"', 'sx"F"', 'ub"01"', 'd"12"', 'X"1f"'].map(
        (lit): Row => [`v <= ${lit};`, lit, 'constant.numeric.bit-string.vhdl']
      )
    );
  });

  it('scopes character literals but not attribute ticks or qualified expressions', async () => {
    await scopesFor([
      ["a <= '0';", "'0'", 'string.quoted.single.vhdl'],
      ["a <= 'Z';", "'Z'", 'string.quoted.single.vhdl'],
      ["a <= ' ';", "' '", 'string.quoted.single.vhdl'],
      ["if clk'event and clk = '1' then", "'1'", 'string.quoted.single.vhdl'],
      ["if clk'event and clk = '1' then", 'event', 'entity.other.attribute-name.vhdl'],
      ["x <= t'('1');", "'1'", 'string.quoted.single.vhdl'],
    ]);
    const qualified = await tokenize('vhdl', 'x <= std_logic_vector\'("0101");');
    expect(qualified.some((t) => t.scopes.includes('string.quoted.single.vhdl'))).toBe(false);
    const tPar = await tokenize('vhdl', "x <= t'('1');");
    expect(
      tPar.filter((t) => t.scopes.includes('string.quoted.single.vhdl')).map((t) => t.text)
    ).toEqual(["'1'"]);
  });

  it('scopes attribute names after a tick', async () => {
    await scopesFor(
      ['range', 'length', 'high', 'low', 'my_attr'].map(
        (a): Row => [`for i in v'${a} loop`, a, 'entity.other.attribute-name.vhdl']
      )
    );
  });

  it('scopes numbers, based literals and physical units', async () => {
    await scopesFor([
      ['x := 42;', '42', 'constant.numeric.vhdl'],
      ['x := 1_000;', '1_000', 'constant.numeric.vhdl'],
      ['x := 1.5e-3;', '1.5e-3', 'constant.numeric.vhdl'],
      ['x := 16#FF_FF#;', '16#FF_FF#', 'constant.numeric.vhdl'],
      ['x := 2#1010#e3;', '2#1010#e3', 'constant.numeric.vhdl'],
      ['wait for 10 ns;', '10', 'constant.numeric.vhdl'],
      ['wait for 10 ns;', 'ns', 'keyword.other.unit.vhdl'],
      ['wait for 5 ms;', 'ms', 'keyword.other.unit.vhdl'],
    ]);
  });

  it('scopes keyword classes case-insensitively', async () => {
    await scopesFor([
      ...[
        'if',
        'then',
        'elsif',
        'case',
        'when',
        'loop',
        'generate',
        'begin',
        'process',
        'wait',
        'until',
        'return',
        'after',
      ].map((k): Row => [`${k} x`, k, 'keyword.control.vhdl']),
      ['END IF;', 'END', 'keyword.control.vhdl'],
      ...[
        'and',
        'or',
        'nand',
        'nor',
        'xor',
        'xnor',
        'not',
        'mod',
        'rem',
        'abs',
        'sll',
        'srl',
        'sla',
        'sra',
        'rol',
        'ror',
      ].map((k): Row => [`a ${k} b`, k, 'keyword.operator.word.vhdl']),
      ...[
        'signal',
        'variable',
        'constant',
        'shared',
        'file',
        'in',
        'out',
        'inout',
        'buffer',
        'linkage',
      ].map((k): Row => [`${k} x`, k, 'storage.modifier.vhdl']),
      ...[
        'library',
        'use',
        'port',
        'generic',
        'map',
        'downto',
        'others',
        'all',
        'open',
        'record',
        'array',
        'assert',
        'report',
        'severity',
        'context',
        'protected',
      ].map((k): Row => [`${k} x`, k, 'keyword.other.vhdl']),
      ['x <= TRUE;', 'TRUE', 'constant.language.vhdl'],
      ['x <= null;', 'null', 'constant.language.vhdl'],
      ['signal s : STD_LOGIC;', 'STD_LOGIC', 'support.type.vhdl'],
      ['signal s : std_logic_vector(3 downto 0);', 'std_logic_vector', 'support.type.vhdl'],
      ['signal s : u_unsigned(3 downto 0);', 'u_unsigned', 'support.type.vhdl'],
      ['signal s : natural;', 'natural', 'support.type.vhdl'],
      ['if rising_edge(clk) then', 'rising_edge', 'support.function.vhdl'],
      ['x <= to_integer(y);', 'to_integer', 'support.function.vhdl'],
      ['t := now;', 'now', 'support.function.vhdl'],
    ]);
  });

  it('does not split identifiers that contain keywords', async () => {
    const tokens = await tokenize('vhdl', 'signal to_x, in_data, ifx : std_logic;');
    const texts = tokens.map((t) => t.text);
    for (const part of ['to', 'in', 'if', 'x', 'data']) {
      expect(texts).not.toContain(part);
    }
    expect(scopeOf(tokens, 'std_logic')).toBe('support.type.vhdl');
  });

  it('scopes declaration names and keeps keyword scopes', async () => {
    await scopesFor([
      ['entity foo is', 'foo', 'entity.name.type.entity.vhdl'],
      ['entity foo is', 'entity', 'keyword.other.vhdl'],
      ['entity foo is', 'is', 'keyword.other.vhdl'],
      ['architecture rtl of foo is', 'rtl', 'entity.name.type.architecture.vhdl'],
      ['architecture rtl of foo is', 'foo', 'entity.name.type.entity.vhdl'],
      ['package my_pkg is', 'my_pkg', 'entity.name.type.package.vhdl'],
      ['package body my_pkg is', 'my_pkg', 'entity.name.type.package.vhdl'],
      ['package body my_pkg is', 'body', 'keyword.other.vhdl'],
      ['component adder is', 'adder', 'entity.name.type.component.vhdl'],
      ['function f(x : integer) return integer is', 'f', 'entity.name.function.vhdl'],
      ['procedure p(signal x : in bit);', 'p', 'entity.name.function.vhdl'],
      ['type state_t is (idle, run);', 'state_t', 'entity.name.type.vhdl'],
      ['subtype word_t is std_logic_vector(7 downto 0);', 'word_t', 'entity.name.type.vhdl'],
    ]);
  });

  it('does not capture the library of a direct entity instantiation', async () => {
    const tokens = await tokenize('vhdl', 'u0 : entity work.foo port map (a => b);');
    expect(tokens.some((t) => t.scopes.some((s) => s.startsWith('entity.name')))).toBe(false);
    expect(scopeOf(tokens, 'entity')).toBe('keyword.other.vhdl');
  });

  it('scopes symbolic operators', async () => {
    for (const op of [
      '<=',
      ':=',
      '=>',
      '**',
      '/=',
      '>=',
      '=',
      '<',
      '>',
      '+',
      '-',
      '*',
      '/',
      '&',
      '?=',
      '?/=',
    ]) {
      const tokens = await tokenize('vhdl', `a ${op} b`);
      expect({ op, scope: scopeOf(tokens, op) }).toEqual({ op, scope: 'keyword.operator.vhdl' });
    }
  });

  it('ends an unterminated string at the end of the line', async () => {
    const tokens = await tokenize('vhdl', 'x <= "open\nsignal y : bit;');
    expect(scopeOf(tokens, 'signal')).toBe('storage.modifier.vhdl');
  });

  it('scopes the box and condition operators as one token', async () => {
    const box = await tokenize('vhdl', 'type t is array (natural range <>) of bit;');
    expect(scopeOf(box, '<>')).toBe('keyword.operator.vhdl');
    const cond = await tokenize('vhdl', 'if ?? a then');
    expect(scopeOf(cond, '??')).toBe('keyword.operator.vhdl');
  });

  it('is case-insensitive in declarations', async () => {
    const tokens = await tokenize('vhdl', 'ENTITY Foo IS');
    expect(scopeOf(tokens, 'ENTITY')).toBe('keyword.other.vhdl');
    expect(scopeOf(tokens, 'Foo')).toBe('entity.name.type.entity.vhdl');
  });
});
