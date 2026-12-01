import {
  findVhdlInterfaceReferences,
  type VhdlInterfaceReference,
} from '../../../../shared/vhdlSemantic';

/** `kind:text` of every reference, in file order. */
function refs(text: string): string[] {
  return findVhdlInterfaceReferences(text).map(
    (r) => `${r.kind}:${text.slice(r.offset, r.offset + r.length)}`
  );
}

const PORTS = (items: string): string => `entity e is\n  port (\n${items}\n  );\nend entity;\n`;

describe('findVhdlInterfaceReferences: declarations', () => {
  it('finds generic and port names with their kinds', () => {
    const text = [
      'entity core is',
      '  generic (Width_g : natural := 8; Depth_g : positive);',
      '  port (Clk : in std_logic; Data : out std_logic_vector(Width_g - 1 downto 0));',
      'end entity;',
    ].join('\n');
    expect(refs(text)).toEqual([
      'generic:Width_g',
      'generic:Depth_g',
      'port:Clk',
      'port:Data',
      'generic:Width_g',
    ]);
  });

  it('reports exact offsets and lengths', () => {
    const text = 'entity e is port (Clk : in bit); end;';
    const [ref] = findVhdlInterfaceReferences(text);
    expect(ref).toEqual({ offset: text.indexOf('Clk'), length: 3, kind: 'port' });
  });

  it('handles several names per element and object classes', () => {
    expect(
      refs(PORTS('    a, b : in bit;\n    signal x : in bit;\n    constant y : in bit'))
    ).toEqual(['port:a', 'port:b', 'port:x', 'port:y']);
    expect(
      refs('entity e is generic (constant G, H : integer; variable v : integer); end;')
    ).toEqual(['generic:G', 'generic:H', 'generic:v']);
  });

  it('ignores defaults with nested parentheses and semicolon-free aggregates', () => {
    const items = "    a : in bit_vector(3 downto 0) := (others => '0');\n    b : in bit";
    expect(refs(PORTS(items))).toEqual(['port:a', 'port:b']);
  });

  it('skips interface types, subprograms and packages', () => {
    const text = [
      'entity e is',
      '  generic (',
      '    type t;',
      '    function f (a : t) return t;',
      '    procedure p (x : in t);',
      '    impure function g return t;',
      '    package pk is new work.q generic map (<>);',
      '    W : natural',
      '  );',
      'end;',
    ].join('\n');
    expect(refs(text)).toEqual(['generic:W']);
  });

  it('matches names case-insensitively', () => {
    const text =
      'entity e is port (clk : in bit); end;\narchitecture a of e is begin x <= CLK; end;';
    expect(refs(text)).toEqual(['port:clk', 'port:CLK']);
  });

  it('keeps what it found in an unterminated list', () => {
    expect(refs('entity e is port (a : in bit; b : in bit')).toEqual(['port:a', 'port:b']);
    expect(refs('entity e is port (a : in bit; b : in')).toEqual(['port:a', 'port:b']);
    expect(refs('entity e is port (a, ')).toEqual([]);
    expect(refs('entity e is port (')).toEqual([]);
    expect(refs('entity e is')).toEqual([]);
    expect(refs('entity e')).toEqual([]);
    expect(refs('')).toEqual([]);
  });

  it('does not run past an unterminated list into the next design unit', () => {
    const text = [
      'entity e is port (a : in bit;',
      'end entity;',
      'architecture rtl of e is begin',
      '  x <= a;',
      'end;',
      'package p is constant a : integer := 1; end package;',
    ].join('\n');
    expect(refs(text)).toEqual(['port:a', 'port:a']);
  });
});

describe('findVhdlInterfaceReferences: uses', () => {
  const header = [
    'entity e is',
    '  generic (IdWidth_g : natural := 1);',
    '  port (',
    '    S_AwValid : in std_logic;',
    '    S_AwId : in std_logic_vector(IdWidth_g - 1 downto 0);',
    '    Clk : in std_logic',
    '  );',
    'end entity;',
  ].join('\n');
  const arch = (body: string, decls = ''): string =>
    `${header}\narchitecture rtl of e is\n${decls}begin\n${body}\nend architecture;\n`;
  const usesOf = (text: string): string[] => refs(text).slice(5);

  it('finds uses in assignments, conditions, sensitivity lists and attribute prefixes', () => {
    const body = [
      '  q <= S_AwValid;',
      "  p_reg : process (Clk) begin if rising_edge(Clk) and S_AwValid = '1' then null; end if; end process;",
      "  w <= S_AwId'length;",
      "  s <= x(IdWidth_g - 1 downto 0) when Clk'event else (others => '0');",
    ].join('\n');
    expect(usesOf(arch(body))).toEqual([
      'port:S_AwValid',
      'port:Clk',
      'port:Clk',
      'port:S_AwValid',
      'port:S_AwId',
      'generic:IdWidth_g',
      'port:Clk',
    ]);
  });

  it('uses generics in architecture declarations', () => {
    const decls = '  signal v : std_logic_vector(IdWidth_g - 1 downto 0);\n';
    expect(usesOf(arch('', decls))).toEqual(['generic:IdWidth_g']);
  });

  it('colors the actual but not the formal of an association', () => {
    const body = [
      '  u : entity work.pl',
      '    generic map (IdWidth_g => IdWidth_g)',
      '    port map (Clk => Clk, In_Valid => S_AwValid);',
    ].join('\n');
    expect(usesOf(arch(body))).toEqual(['generic:IdWidth_g', 'port:Clk', 'port:S_AwValid']);
  });

  it('does not color selected names, attribute designators or aggregate choices', () => {
    const body = [
      '  a <= work.Clk;',
      '  b <= rec.S_AwValid;',
      "  c <= x'Clk;",
      "  d <= (S_AwValid => '1', others => '0');",
    ].join('\n');
    expect(usesOf(arch(body))).toEqual([]);
  });

  it('does not color comments, strings, character literals or bit strings', () => {
    const body = [
      '  -- Clk S_AwValid',
      '  /* Clk',
      '     IdWidth_g */',
      '  report "Clk and ""S_AwValid"" here";',
      '  report "unterminated Clk',
      "  a <= 'C';",
      '  b <= x"1F" & 8ux"AA";',
      '  c <= 16#Clk#;',
      '  d <= \\Clk\;',
    ].join('\n');
    expect(usesOf(arch(body))).toEqual([]);
  });

  it('colors a use right after a character literal', () => {
    expect(usesOf(arch("  a <= '1' & Clk;"))).toEqual(['port:Clk']);
    expect(usesOf(arch("  a <= t'('1') & Clk;"))).toEqual(['port:Clk']);
  });
});

describe('findVhdlInterfaceReferences: design units', () => {
  it('keeps the names of two entities apart', () => {
    const text = [
      'entity a is port (x : in bit); end;',
      'architecture r of a is begin y <= x; z <= w; end;',
      'entity b is generic (w : integer); end;',
      'architecture r of b is begin y <= x; z <= w; end;',
    ].join('\n');
    expect(refs(text)).toEqual(['port:x', 'port:x', 'generic:w', 'generic:w']);
  });

  it('handles an architecture that precedes its entity', () => {
    const text = [
      'architecture rtl of e is begin y <= x; end;',
      'entity e is port (x : in bit); end;',
    ].join('\n');
    expect(refs(text)).toEqual(['port:x', 'port:x']);
  });

  it('colors several architectures of one entity', () => {
    const text = [
      'entity e is port (x : in bit); end;',
      'architecture a1 of e is begin y <= x; end;',
      'architecture a2 of e is begin z <= x; end;',
    ].join('\n');
    expect(refs(text)).toEqual(['port:x', 'port:x', 'port:x']);
  });

  it('colors nothing for an architecture of an entity declared elsewhere', () => {
    expect(refs('architecture rtl of other is begin y <= x; end;')).toEqual([]);
  });

  it('stops at the next design unit and ignores text before the entity', () => {
    const text = [
      'library ieee; use work.x.all;',
      'constant x : integer := 1;',
      'entity e is port (x : in bit); end;',
      'architecture rtl of e is begin y <= x; end;',
      'package p is constant x : integer := 2; end package;',
      'package body p is function f return integer is begin return x; end; end package body;',
      'configuration c of e is for rtl end for; end;',
      'context ctx is library x; end context;',
    ].join('\n');
    expect(refs(text)).toEqual(['port:x', 'port:x']);
  });

  it('does not take instantiations, end clauses or components as design units', () => {
    const text = [
      'entity e is port (x : in bit); end entity e;',
      'architecture rtl of e is',
      '  component c is port (y : in bit); end component c;',
      'begin',
      '  u : entity work.c port map (y => x);',
      '  v : configuration work.cfg;',
      'end architecture rtl;',
    ].join('\n');
    expect(refs(text)).toEqual(['port:x', 'port:x']);
  });
});

describe('findVhdlInterfaceReferences: realistic excerpt', () => {
  const text = [
    '-- Copyright',
    'library ieee;',
    '    use ieee.std_logic_1164.all;',
    'entity olo_axi_pl_stage is',
    '    generic (',
    '        AddrWidth_g : positive := 32;',
    '        IdWidth_g   : natural  := 0;',
    '        Stages_g    : positive := 1',
    '    );',
    '    port (',
    '        -- Control Signals',
    '        Clk        : in    std_logic;',
    '        Rst        : in    std_logic;',
    "        S_AwId     : in    std_logic_vector(IdWidth_g - 1 downto 0)   := (others => '0');",
    '        S_AwValid  : in    std_logic;',
    '        S_AwReady  : out   std_logic',
    '    );',
    'end entity;',
    'architecture rtl of olo_axi_pl_stage is',
    'begin',
    '    b_aw : block is',
    "        subtype AwIdRng_c is natural range S_AwId'length-1 downto 0;",
    "        signal AwDataIn : std_logic_vector(AwIdRng_c'high downto 0);",
    '    begin',
    '        AwDataIn(AwIdRng_c) <= S_AwId;',
    '        i_pl : entity work.olo_base_pl_stage',
    '            generic map (',
    "                Width_g    => AwDataIn'length,",
    '                Stages_g   => Stages_g',
    '            )',
    '            port map (',
    '                Clk        => Clk,',
    '                Rst        => Rst,',
    '                In_Valid   => S_AwValid,',
    '                In_Ready   => S_AwReady',
    '            );',
    '    end block;',
    'end architecture;',
  ].join('\n');

  it('colors declarations and uses, but not formals', () => {
    const found: VhdlInterfaceReference[] = findVhdlInterfaceReferences(text);
    expect(found.map((r) => `${r.kind}:${text.slice(r.offset, r.offset + r.length)}`)).toEqual([
      'generic:AddrWidth_g',
      'generic:IdWidth_g',
      'generic:Stages_g',
      'port:Clk',
      'port:Rst',
      'port:S_AwId',
      'generic:IdWidth_g',
      'port:S_AwValid',
      'port:S_AwReady',
      'port:S_AwId',
      'port:S_AwId',
      'generic:Stages_g',
      'port:Clk',
      'port:Rst',
      'port:S_AwValid',
      'port:S_AwReady',
    ]);
  });

  it('returns references sorted by offset without overlaps', () => {
    const found = findVhdlInterfaceReferences(text);
    for (let i = 1; i < found.length; i++) {
      expect(found[i].offset).toBeGreaterThanOrEqual(found[i - 1].offset + found[i - 1].length);
    }
  });
});
