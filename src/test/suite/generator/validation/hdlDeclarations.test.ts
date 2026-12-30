import { vhdlDeclarations } from '../../../../generator/validation/hdlDeclarations/vhdl';
import { svDeclarations } from '../../../../generator/validation/hdlDeclarations/systemVerilog';

describe('vhdlDeclarations', () => {
  it('reads the generics and ports of an entity, also with reserved words as names', () => {
    const source = `
      -- entity commented is port (no : in bit); end;
      entity dut is
        generic (
          WIDTH, DEPTH : natural := 8;  -- a comment; with (separators : here
          NAME  : string := "a;b : (c";
          SEP   : character := ';';
          LIMIT : natural := maximum(4, (WIDTH + 1) * 2)
        );
        port (
          signal : in std_logic;
          signal led : out std_logic_vector(WIDTH - 1 downto 0) := (others => '0');
          a, b   : in std_logic_vector(f(1, 2) downto 0);
          end    : in t_reg := (x => '1', y => (others => '0'))
        );
      end entity dut;
      architecture rtl of dut is
        signal s : std_logic;
      begin
        u : entity work.other port map (clk => clk, clk2 => clk);
      end architecture;`;
    expect(vhdlDeclarations(source)).toEqual([
      {
        kind: 'entity',
        name: 'dut',
        members: ['WIDTH', 'DEPTH', 'NAME', 'SEP', 'LIMIT', 'signal', 'led', 'a', 'b', 'end'],
      },
      { kind: 'connections', name: '', members: ['clk', 'clk2'] },
    ]);
  });

  it('reads an entity without ports and one with a reserved word as its name', () => {
    const source = 'entity tb is end tb; entity wait is port (clk : in bit); end wait;';
    expect(vhdlDeclarations(source)).toEqual([
      { kind: 'entity', name: 'tb', members: [] },
      { kind: 'entity', name: 'wait', members: ['clk'] },
    ]);
  });

  it('reads the members of records', () => {
    const source = `package p is
      type t_reg is record
        select : std_logic;  -- bit 0
        x, y   : std_logic_vector(7 downto 0);
        end    : std_logic;
      end record;
      type t_arr is array (0 to 3) of t_reg;
      type t_top is record
        ctrl : t_reg;
      end record t_top;
    end package;`;
    expect(vhdlDeclarations(source)).toEqual([
      { kind: 'record', name: 't_reg', members: ['select', 'x', 'y', 'end'] },
      { kind: 'record', name: 't_top', members: ['ctrl'] },
    ]);
  });

  it('reads the ports that an instance connects by name', () => {
    const source = `u : entity work.core generic map (N => 8, N => 8)
      port map (clk => sys_clk, clk => clk, rst => not rst_n, -- no => a,
        data(0) => a, data(1) => b, reg.x => c, regs => (x => '0', y => (others => '1')),
        std_logic_vector(q) => q, last => open);
      v : other port map (a, b);`;
    expect(vhdlDeclarations(source)).toEqual([
      { kind: 'connections', name: '', members: ['clk', 'clk', 'rst', 'regs', 'last'] },
      { kind: 'connections', name: '', members: [] },
    ]);
  });

  it('leaves out generics that are not constants, and extended identifiers', () => {
    const source = `entity e is
      generic (type t; function f (a : t; b : t) return t; package p is new q generic map (<>); N : natural);
      port (\\signal\\ : in t; signal \\in\\ : in t; \\n\\ : in t; d : in t);
    end;`;
    expect(vhdlDeclarations(source)).toEqual([{ kind: 'entity', name: 'e', members: ['N', 'd'] }]);
  });

  it.each([
    ['conditional analysis', '`if A = "1" then\nentity e is port (a : in bit); end;\n`end if'],
    ['an unfinished port list', 'entity e is port (a : in bit; a : in bit'],
  ])('reads nothing from a file with %s', (_case, source) => {
    expect(vhdlDeclarations(source)).toEqual([]);
  });
});

describe('svDeclarations', () => {
  it('reads the parameters and ports of a module, also with reserved words as names', () => {
    const source = `\`timescale 1ns / 1ps
      // module commented (input logic no);
      /* module commented (input logic no); */
      module automatic dut import dut_pkg::*; import a::b, c::d; #(
        parameter int WIDTH = 8, DEPTH = f(1, 2),
        parameter logic [3:0] INIT [2] = '{4'hF, 4'b0},
        parameter NAME = "a,b)(\\"",
        parameter type T = logic
      ) (
        input  logic input,
        input  logic [WIDTH-1:0] a [3:0], b,
        output dut_pkg::t_reg [1:0] regs = '{default: '0},
        (* mark_debug = "true" *) output wire signed [7:0] dbg,
        axi_if.slave s_axi,
        inout wire \\escaped$ ,
        .view(b),
        output end
      );
        always @(*) x = 1'b0;
        other u (.clk(clk), .clk2(clk));
      endmodule : dut`;
    expect(svDeclarations(source)).toEqual([
      {
        kind: 'module',
        name: 'dut',
        members: ['WIDTH', 'DEPTH', 'INIT', 'NAME', 'T'].concat([
          'input',
          'a',
          'b',
          'regs',
          'dbg',
          's_axi',
          'end',
        ]),
      },
      { kind: 'connections', name: '', members: ['clk', 'clk2'] },
    ]);
  });

  it('reads the ports and parameters that an instance connects by name', () => {
    const source = `core #(.N (8), .T (logic)) u (
        .clk (sys_clk), .clk (clk), .rst (~rst_n), // .no (a),
        .data ({a[0], b}), .regs ('{x: 1'b0}), .last, .*);
      other v (a, b);`;
    expect(svDeclarations(source)).toEqual([
      { kind: 'connections', name: '', members: ['N', 'T'] },
      { kind: 'connections', name: '', members: ['clk', 'clk', 'rst', 'data', 'regs', 'last'] },
    ]);
  });

  it('reads modules without ports, and with a reserved word as the name', () => {
    const source =
      'module tb; endmodule module wait #() (input logic clk); endmodule\n' +
      'module static (); endmodule module automatic import p::*; (input logic a); endmodule';
    expect(svDeclarations(source)).toEqual([
      { kind: 'module', name: 'tb', members: [] },
      { kind: 'module', name: 'wait', members: ['clk'] },
      { kind: 'module', name: 'static', members: [] },
      { kind: 'module', name: 'automatic', members: ['a'] },
    ]);
  });

  it('reads the members of structs, also of nested ones', () => {
    const source = `package p;
      typedef struct packed {
        logic        int;  // bit 0
        logic [7:0]  x, y;
        struct packed { logic a; } inner;
        t_reg [C-1:0] arr;
      } ctrl_t;
      struct { logic q; } s;
    endpackage`;
    expect(svDeclarations(source)).toEqual([
      { kind: 'struct', name: 'ctrl_t', members: ['int', 'x', 'y', 'inner', 'arr'] },
      { kind: 'struct', name: 'inner', members: ['a'] },
      { kind: 'struct', name: 's', members: ['q'] },
    ]);
  });

  it('reads a file with an include guard', () => {
    const source = '`ifndef DUT_SV\n`define DUT_SV\nmodule m (input logic a); endmodule\n`endif';
    expect(svDeclarations(source)).toEqual([{ kind: 'module', name: 'm', members: ['a'] }]);
  });

  it.each([
    [
      'a conditional port list',
      'module m (input logic a,\n`ifdef X\ninput logic b\n`else\noutput logic b\n`endif\n); endmodule',
    ],
    ['a macro in the port list', 'module m (input logic a, `PORTS(a)); endmodule'],
    ['a macro in a struct', 'typedef struct packed { logic a; `FIELDS } t;'],
    ['a module that is compiled conditionally', '`ifdef X\nmodule m (input a); endmodule\n`endif'],
    ['connections as the arguments of a macro', '`PAIR(.clk(a), .clk(b))'],
    ['a module in a macro', '`define M(n) module n \\\n (input logic a, input logic a);\n'],
    ['other keywords', '`begin_keywords "1364-2001"\nmodule m (input logic); endmodule'],
    ['an unfinished port list', 'module m (input logic a, input logic a'],
  ])('leaves out %s', (_case, source) => {
    expect(svDeclarations(source)).toEqual([]);
  });

  it('reads no ports from a port list without directions, where a name may be repeated', () => {
    const source = 'module m (a, a); input a; endmodule module n #(parameter W = 1) (b); endmodule';
    expect(svDeclarations(source)).toEqual([
      { kind: 'module', name: 'm', members: [] },
      { kind: 'module', name: 'n', members: ['W'] },
    ]);
  });
});
