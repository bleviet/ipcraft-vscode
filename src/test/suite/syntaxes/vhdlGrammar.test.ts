/** @jest-environment node */
import { tokenize, scopeOf } from './tokenizeHdl';

// Scopes borrowed from the default themes' constant (port) and number (generic) colors.
const PORT = 'variable.other.constant.port.vhdl';
const GENERIC = 'constant.numeric.generic.vhdl';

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

  it('scopes the library of a direct entity instantiation as a namespace, not the entity', async () => {
    const tokens = await tokenize('vhdl', 'u0 : entity work.foo port map (a => b);');
    expect(scopeOf(tokens, 'work')).toBe('entity.name.namespace.vhdl');
    expect(scopeOf(tokens, 'foo')).toBe('entity.name.type.entity.vhdl');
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

  it('scopes formals in port and generic maps apart from their actuals', async () => {
    const source = [
      'u_core : entity work.core',
      '  generic map (WIDTH => 8)',
      '  port map',
      '  (',
      '    clk_i => sys_clk, -- clock',
      '    data_i(7 downto 0) => bus_data(15 downto 8),',
      "    cfg_i => (mode => fast, others => '0'),",
      '    dbg_o => open',
      '  );',
      'next_sig <= sys_clk;',
    ].join('\n');
    const tokens = await tokenize('vhdl', source);
    for (const formal of ['clk_i', 'data_i', 'cfg_i', 'dbg_o']) {
      expect({ formal, scope: scopeOf(tokens, formal) }).toEqual({ formal, scope: PORT });
    }
    expect(scopeOf(tokens, 'WIDTH')).toBe(GENERIC);
    expect(tokens.filter((t) => t.scopes.includes(PORT)).map((t) => t.text)).toEqual([
      'clk_i',
      'data_i',
      'cfg_i',
      'dbg_o',
    ]);
    expect(tokens.filter((t) => t.scopes.includes(GENERIC)).map((t) => t.text)).toEqual(['WIDTH']);
    expect(scopeOf(tokens, 'generic')).toBe('keyword.other.vhdl');
    expect(scopeOf(tokens, 'map')).toBe('keyword.other.vhdl');
    expect(scopeOf(tokens, 'others')).toBe('keyword.other.vhdl');
    expect(scopeOf(tokens, 'open')).toBe('keyword.other.vhdl');
    expect(scopeOf(tokens, '-- clock')).toBe('comment.line.double-dash.vhdl');
    expect(scopeOf(tokens, 'downto')).toBe('keyword.other.vhdl');
  });

  it('does not scope case choices or aggregates outside a map as formals', async () => {
    const tokens = await tokenize(
      'vhdl',
      "case s is when IDLE => x <= (others => '0'); r <= (f => a); end case;"
    );
    expect(tokens.some((t) => t.scopes.includes(PORT) || t.scopes.includes(GENERIC))).toBe(false);
  });

  it('scopes instance labels and the instantiated unit', async () => {
    await scopesFor([
      ['u_core : entity work.core', 'u_core', 'entity.name.label.vhdl'],
      ['u_core : entity work.core', 'entity', 'keyword.other.vhdl'],
      ['u_core : entity work.core', 'work', 'entity.name.namespace.vhdl'],
      ['u_core : entity work.core', 'core', 'entity.name.type.entity.vhdl'],
      ['u_core : entity work.core(rtl)', 'rtl', 'entity.name.type.architecture.vhdl'],
      ['U1 : COMPONENT my_comp', 'U1', 'entity.name.label.vhdl'],
      ['U1 : COMPONENT my_comp', 'my_comp', 'entity.name.type.component.vhdl'],
      ['u1 : my_comp port map (a => b);', 'u1', 'entity.name.label.vhdl'],
      ['u1 : my_comp port map (a => b);', 'my_comp', 'entity.name.type.component.vhdl'],
      ['u1 : my_comp port map (a => b);', 'a', PORT],
      ['u_cfg : configuration work.cfg', 'cfg', 'entity.name.type.configuration.vhdl'],
    ]);
  });

  it('scopes statement labels and the names after end', async () => {
    await scopesFor([
      ['p_reg : process (clk)', 'p_reg', 'entity.name.label.vhdl'],
      ['p_reg : process (clk)', 'process', 'keyword.control.vhdl'],
      ['g_lane : for i in 0 to 3 generate', 'g_lane', 'entity.name.label.vhdl'],
      ['g_opt : if USE_X generate', 'g_opt', 'entity.name.label.vhdl'],
      ['b_top : block', 'b_top', 'entity.name.label.vhdl'],
      ['chk : assert a = b', 'chk', 'entity.name.label.vhdl'],
      ['chk : postponed process', 'chk', 'entity.name.label.vhdl'],
      ['end process p_reg;', 'p_reg', 'entity.name.label.vhdl'],
      ['end process p_reg;', 'process', 'keyword.control.vhdl'],
      ['end generate g_lane;', 'g_lane', 'entity.name.label.vhdl'],
      ['end loop l_outer;', 'l_outer', 'entity.name.label.vhdl'],
      ['end entity core;', 'core', 'entity.name.type.entity.vhdl'],
      ['end architecture rtl;', 'rtl', 'entity.name.type.architecture.vhdl'],
      ['end component my_comp;', 'my_comp', 'entity.name.type.component.vhdl'],
      ['end package pkg;', 'pkg', 'entity.name.type.package.vhdl'],
      ['end package body pkg;', 'pkg', 'entity.name.type.package.vhdl'],
      ['end function f;', 'f', 'entity.name.function.vhdl'],
      ['end rtl;', 'rtl', 'entity.name.vhdl'],
      ['END Core;', 'Core', 'entity.name.vhdl'],
    ]);
    const plain = await tokenize('vhdl', 'end if;\nend case;\nend record;\nend;');
    expect(plain.some((t) => t.scopes.some((x) => x.startsWith('entity.name')))).toBe(false);
  });

  it('scopes declared ports and generics like the formals that connect to them', async () => {
    const source = [
      'entity core is',
      '  generic (WIDTH : natural := 8);',
      '  port',
      '  (',
      '    clk_i, rst_i : in  std_logic; -- clock: rising edge',
      "    data_o       : out std_logic_vector(WIDTH - 1 downto 0) := (others => '0');",
      '    signal irq_o : out std_logic',
      '  );',
      'end entity core;',
      'signal count : integer;',
    ].join('\n');
    const tokens = await tokenize('vhdl', source);
    const names = (scope: string): string[] =>
      tokens.filter((t) => t.scopes.includes(scope)).map((t) => t.text);
    expect(names(GENERIC)).toEqual(['WIDTH']);
    expect(names(PORT)).toEqual(['clk_i', 'rst_i', 'data_o', 'irq_o']);
    expect(scopeOf(tokens, 'in')).toBe('storage.modifier.vhdl');
    expect(scopeOf(tokens, 'std_logic_vector')).toBe('support.type.vhdl');
    expect(scopeOf(tokens, ':=')).toBe('keyword.operator.vhdl');
    expect(scopeOf(tokens, '-- clock: rising edge')).toBe('comment.line.double-dash.vhdl');
    expect(scopeOf(tokens, 'signal')).toBe('storage.modifier.vhdl');
  });

  it('keeps generics and ports apart in clauses and maps', async () => {
    await scopesFor([
      ['generic (A, B : integer; C : boolean := true);', 'A', GENERIC],
      ['generic (A, B : integer; C : boolean := true);', 'B', GENERIC],
      ['generic (A, B : integer; C : boolean := true);', 'C', GENERIC],
      ['port (x, y : in bit; z : out bit);', 'x', PORT],
      ['port (x, y : in bit; z : out bit);', 'y', PORT],
      ['port (x, y : in bit; z : out bit);', 'z', PORT],
      ['u : entity work.f generic map (W => 8) port map (clk => c);', 'W', GENERIC],
      ['u : entity work.f generic map (W => 8) port map (clk => c);', 'clk', PORT],
    ]);
  });

  it('scopes synthesis pragmas in comments and attribute names', async () => {
    await scopesFor([
      [
        '-- synthesis translate_off',
        'synthesis translate_off',
        'keyword.control.directive.pragma.vhdl',
      ],
      ['--pragma translate_on', 'pragma translate_on', 'keyword.control.directive.pragma.vhdl'],
      ['-- synopsys full_case', 'synopsys full_case', 'keyword.control.directive.pragma.vhdl'],
      [
        '-- altera message_off 10036',
        'altera message_off',
        'keyword.control.directive.pragma.vhdl',
      ],
      ['-- synthesis translate_off', '-- ', 'comment.line.double-dash.vhdl'],
      ['attribute mark_debug : string;', 'mark_debug', 'entity.other.attribute-name.vhdl'],
      ['attribute keep of sig : signal is "true";', 'keep', 'entity.other.attribute-name.vhdl'],
    ]);
    const prose = await tokenize('vhdl', '-- the synthesis tool is slow');
    expect(prose.map((t) => t.scopes.at(-1))).toEqual(['comment.line.double-dash.vhdl']);
  });

  it('keeps body a keyword after end package and end protected', async () => {
    await scopesFor([
      ['end package body pkg;', 'body', 'keyword.other.vhdl'],
      ['END PACKAGE BODY Pkg;', 'BODY', 'keyword.other.vhdl'],
      ['end protected body p;', 'body', 'keyword.other.vhdl'],
      ['end protected body p;', 'p', 'entity.name.type.vhdl'],
    ]);
  });

  it('does not take capitalized prose for a pragma', async () => {
    for (const source of [
      '-- Synthesis: the next part',
      '-- Xilinx recommends this',
      '-- Coverage is low',
    ]) {
      const tokens = await tokenize('vhdl', source);
      expect({ source, scopes: tokens.map((t) => t.scopes.at(-1)) }).toEqual({
        source,
        scopes: ['comment.line.double-dash.vhdl'],
      });
    }
  });

  it('ends an unterminated port clause at the end of the declaration', async () => {
    const source = [
      'entity e is',
      '  port (',
      '    a : in bit;',
      '    b : in bit',
      '  ;',
      'end entity;',
      'architecture rtl of e is',
      '  signal s : bit;',
      'begin',
      '  u : entity work.f port map (x => s',
      'end architecture;',
      'architecture a2 of e is',
      '  signal t : bit;',
    ].join('\n');
    const tokens = await tokenize('vhdl', source);
    expect(tokens.filter((t) => t.scopes.includes(PORT)).map((t) => t.text)).toEqual([
      'a',
      'b',
      'x',
    ]);
    expect(scopeOf(tokens, 'architecture')).toBe('keyword.other.vhdl');
  });

  it('is case-insensitive in declarations', async () => {
    const tokens = await tokenize('vhdl', 'ENTITY Foo IS');
    expect(scopeOf(tokens, 'ENTITY')).toBe('keyword.other.vhdl');
    expect(scopeOf(tokens, 'Foo')).toBe('entity.name.type.entity.vhdl');
  });
});
