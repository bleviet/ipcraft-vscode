/** @jest-environment node */
import { tokenize, scopeOf } from './tokenizeHdl';

// Scopes borrowed from the default themes' constant (port) and number (generic) colors.
const PORT = 'variable.other.constant.port.verilog';
const GENERIC = 'constant.numeric.generic.verilog';

type Row = [source: string, text: string, scope: string];

async function scopesFor(rows: Row[]): Promise<void> {
  for (const [source, text, scope] of rows) {
    const tokens = await tokenize('verilog', source);
    expect({ source, text, scope: scopeOf(tokens, text) }).toEqual({ source, text, scope });
  }
}

describe('Verilog grammar', () => {
  it('scopes comments, strings and escapes', async () => {
    await scopesFor([
      ['// note', '// note', 'comment.line.double-slash.verilog'],
      ['/* block */', '/* block */', 'comment.block.verilog'],
      ['$display("hi");', '"', 'string.quoted.double.verilog'],
      ['$display("a\\nb");', '\\n', 'constant.character.escape.verilog'],
    ]);
  });

  it('keeps keywords inside comments and strings as comment/string', async () => {
    await scopesFor([
      ['// always begin end', '// always begin end', 'comment.line.double-slash.verilog'],
      ['/* module wire */', '/* module wire */', 'comment.block.verilog'],
      ['$display("wire reg");', 'wire reg', 'string.quoted.double.verilog'],
    ]);
  });

  it('scopes sized, unsized and special numbers', async () => {
    await scopesFor(
      [
        "8'hFF",
        "'b1010",
        "4'sd3",
        "16'hDEAD_BEEF",
        "4'b1x0z",
        "8'b????_0000",
        '42',
        '1_000',
        '1.5e3',
      ].map((n): Row => [`assign a = ${n};`, n, 'constant.numeric.verilog'])
    );
  });

  it('scopes compiler directives and macro uses', async () => {
    await scopesFor([
      ...[
        'define',
        'undef',
        'include',
        'ifdef',
        'ifndef',
        'elsif',
        'else',
        'endif',
        'timescale',
        'default_nettype',
        'resetall',
        'celldefine',
        'endcelldefine',
        'line',
        'pragma',
        'begin_keywords',
        'end_keywords',
        'unconnected_drive',
        'nounconnected_drive',
      ].map((d): Row => [`\`${d} X`, `\`${d}`, 'keyword.control.directive.verilog']),
      ['assign a = `WIDTH;', '`WIDTH', 'entity.name.function.preprocessor.verilog'],
    ]);
  });

  it('scopes system tasks and functions', async () => {
    await scopesFor([
      ['$display("x");', '$display', 'support.function.system.verilog'],
      ['x = $clog2(8);', '$clog2', 'support.function.system.verilog'],
      ['$finish;', '$finish', 'support.function.system.verilog'],
      ['$my_task;', '$my_task', 'support.function.system.verilog'],
    ]);
  });

  it('scopes keyword classes', async () => {
    await scopesFor([
      ...[
        'always',
        'initial',
        'if',
        'else',
        'case',
        'casex',
        'casez',
        'endcase',
        'default',
        'for',
        'while',
        'repeat',
        'forever',
        'begin',
        'end',
        'fork',
        'join',
        'generate',
        'endgenerate',
        'assign',
        'deassign',
        'force',
        'release',
        'disable',
        'wait',
        'posedge',
        'negedge',
      ].map((k): Row => [`${k} x`, k, 'keyword.control.verilog']),
      ...[
        'wire',
        'reg',
        'integer',
        'real',
        'realtime',
        'time',
        'tri',
        'tri0',
        'tri1',
        'triand',
        'trior',
        'trireg',
        'wand',
        'wor',
        'supply0',
        'supply1',
        'uwire',
        'parameter',
        'localparam',
        'genvar',
        'event',
      ].map((k): Row => [`${k} x;`, k, 'storage.type.verilog']),
      ...['input', 'output', 'inout', 'signed', 'unsigned', 'automatic'].map(
        (k): Row => [`${k} x;`, k, 'storage.modifier.verilog']
      ),
      ...[
        'endmodule',
        'endfunction',
        'endtask',
        'primitive',
        'endprimitive',
        'specify',
        'endspecify',
        'table',
        'endtable',
        'defparam',
        'specparam',
        'config',
        'endconfig',
        'and',
        'nand',
        'nor',
        'xor',
        'not',
        'buf',
        'nmos',
        'pullup',
        'strong0',
        'weak1',
        'highz0',
      ].map((k): Row => [`${k} x;`, k, 'keyword.other.verilog']),
    ]);
  });

  it('scopes module, primitive, task and function names', async () => {
    await scopesFor([
      ['module top (', 'top', 'entity.name.type.module.verilog'],
      ['module top (', 'module', 'keyword.other.verilog'],
      ['primitive udp_x (', 'udp_x', 'entity.name.type.module.verilog'],
      ['task do_it;', 'do_it', 'entity.name.function.verilog'],
      ['task automatic do_it;', 'do_it', 'entity.name.function.verilog'],
      ['task automatic do_it;', 'automatic', 'storage.modifier.verilog'],
      ['function f;', 'f', 'entity.name.function.verilog'],
      ['function [7:0] f(input a);', 'f', 'entity.name.function.verilog'],
      ['function automatic signed [7:0] f(input a);', 'f', 'entity.name.function.verilog'],
      ['function integer f(input a);', 'f', 'entity.name.function.verilog'],
      ['function integer f(input a);', 'integer', 'storage.type.verilog'],
      ['function [$clog2(N)-1:0] f(input a);', 'f', 'entity.name.function.verilog'],
      ['module automatic m;', 'm', 'entity.name.type.module.verilog'],
      ['module automatic m;', 'automatic', 'storage.modifier.verilog'],
    ]);
  });

  it('scopes sized numbers written with whitespace and $ inside identifiers', async () => {
    await scopesFor([
      ["z = 32'h DEAD_BEEF;", "32'h DEAD_BEEF", 'constant.numeric.verilog'],
      ["z = 8 'h1F;", "8 'h1F", 'constant.numeric.verilog'],
    ]);
    const tokens = await tokenize('verilog', 'wire a$b;');
    expect(tokens.some((t) => t.scopes.some((s) => s.startsWith('support.function')))).toBe(false);
  });

  it('scopes named port and parameter connections apart from their signals', async () => {
    const source = [
      'core #(.WIDTH(8)) u_core (',
      '  .clk_i   (sys_clk),',
      '  .data_i  (bus.data[7:0]),',
      '  .irq_o   ()',
      ');',
    ].join('\n');
    const tokens = await tokenize('verilog', source);
    const names = (scope: string): string[] =>
      tokens.filter((t) => t.scopes.includes(scope)).map((t) => t.text);
    expect(names(GENERIC)).toEqual(['WIDTH']);
    expect(names(PORT)).toEqual(['clk_i', 'data_i', 'irq_o']);
  });

  it('scopes parameter overrides as generics and keeps delays and headers sane', async () => {
    await scopesFor([
      ['core #(.W(8), .D(4)) u (.clk(c));', 'W', GENERIC],
      ['core #(.W(8), .D(4)) u (.clk(c));', 'D', GENERIC],
      ['core #(.W(8), .D(4)) u (.clk(c));', 'clk', PORT],
      ['core #(.W(8)) u_core (', 'u_core', 'entity.name.label.verilog'],
      ['assign #(5) a = b;', '5', 'constant.numeric.verilog'],
      ['module m #(parameter W = 8) (input clk);', 'parameter', 'storage.type.verilog'],
      ['module m #(parameter W = 8) (input clk);', 'clk', PORT],
    ]);
    const multi = await tokenize('verilog', 'core #(\n  .W(8),\n  .X(f(1))\n) u (\n  .clk(c)\n);');
    expect(multi.filter((t) => t.scopes.includes(GENERIC)).map((t) => t.text)).toEqual(['W', 'X']);
    expect(multi.filter((t) => t.scopes.includes(PORT)).map((t) => t.text)).toEqual(['clk']);
    for (const source of ['assign #(5) a = b;', 'module m #(parameter W = 8) (input clk);']) {
      const tokens = await tokenize('verilog', source);
      expect({ source, hit: tokens.some((t) => t.scopes.includes(GENERIC)) }).toEqual({
        source,
        hit: false,
      });
    }
  });

  it('does not scope hierarchical references or real numbers as ports', async () => {
    const tokens = await tokenize('verilog', 'x = a.b(c) + s[0].f + top.u.sig + 1.5;');
    expect(tokens.some((t) => t.scopes.includes(PORT) || t.scopes.includes(GENERIC))).toBe(false);
  });

  it('scopes the module type and instance name of an instantiation', async () => {
    await scopesFor([
      ['core u_core (', 'core', 'entity.name.type.module.verilog'],
      ['core u_core (', 'u_core', 'entity.name.label.verilog'],
      ['  my_ram ram0(.a(a));', 'my_ram', 'entity.name.type.module.verilog'],
      ['  my_ram ram0(.a(a));', 'ram0', 'entity.name.label.verilog'],
      ['core #(.W(8)) u_core (', 'core', 'entity.name.type.module.verilog'],
      ['core #(.W(8)) u_core (', 'u_core', 'entity.name.label.verilog'],
    ]);
    const multi = await tokenize('verilog', 'core #(\n  .W(8)\n) u_core (\n  .clk(clk)\n);');
    expect(scopeOf(multi, 'core')).toBe('entity.name.type.module.verilog');
    expect(scopeOf(multi, 'u_core')).toBe('entity.name.label.verilog');
  });

  it('does not scope statements as instantiations', async () => {
    for (const source of [
      'else if (x) y = 1;',
      'foo = bar (x);',
      'assign x = f (y);',
      'always @ (posedge clk)',
      'initial begin',
      'disable blk;',
      ') & func (b)',
      'a <= b;',
    ]) {
      const tokens = await tokenize('verilog', source);
      const scopes = tokens.flatMap((t) => t.scopes);
      expect({ source, label: scopes.some((x) => x.startsWith('entity.name')) }).toEqual({
        source,
        label: false,
      });
    }
  });

  it('scopes declared port names', async () => {
    const tokens = await tokenize(
      'verilog',
      'module top (input wire clk_i, output reg [7:0] q_o, inout io);'
    );
    expect(tokens.filter((t) => t.scopes.includes(PORT)).map((t) => t.text)).toEqual([
      'clk_i',
      'q_o',
      'io',
    ]);
    expect(scopeOf(tokens, 'wire')).toBe('storage.type.verilog');
    expect(scopeOf(tokens, 'output')).toBe('storage.modifier.verilog');
    expect(scopeOf(tokens, '7')).toBe('constant.numeric.verilog');
    await scopesFor([
      ['input clk;', 'clk', PORT],
      ['output [WIDTH-1:0] data; // bus', 'data', PORT],
      ['  input  wire        rst_ni,', 'rst_ni', PORT],
      ['  output reg signed [3:0] acc', 'acc', PORT],
    ]);
  });

  it('scopes block labels after begin and fork', async () => {
    await scopesFor([
      ['for (i = 0; i < 4; i = i + 1) begin : g_lane', 'g_lane', 'entity.name.label.verilog'],
      ['begin: blk', 'blk', 'entity.name.label.verilog'],
      ['fork : f_all', 'f_all', 'entity.name.label.verilog'],
    ]);
  });

  it('scopes synthesis pragmas in comments and attribute instances', async () => {
    const pragma = 'keyword.control.directive.pragma.verilog';
    await scopesFor([
      ['// synopsys translate_off', 'synopsys translate_off', pragma],
      ['//synthesis translate_on', 'synthesis translate_on', pragma],
      ['// pragma protect', 'pragma protect', pragma],
      ['(* keep = "true" *) reg r;', 'keep', 'entity.other.attribute-name.verilog'],
      ['(* dont_touch, mark_debug = "yes" *)', 'mark_debug', 'entity.other.attribute-name.verilog'],
      ['(* dont_touch, mark_debug = "yes" *)', 'dont_touch', 'entity.other.attribute-name.verilog'],
      ['(* keep = "true" *) reg r;', 'reg', 'storage.type.verilog'],
    ]);
    const prose = await tokenize('verilog', '// the synthesis tool is slow');
    expect(prose.map((t) => t.scopes.at(-1))).toEqual(['comment.line.double-slash.verilog']);
    for (const source of ['always @(*)', 'always @( * )', 'always @*']) {
      const tokens = await tokenize('verilog', source);
      expect(tokens.some((t) => t.scopes.some((x) => x.includes('attribute')))).toBe(false);
    }
  });

  it('continues a string after a backslash at the line end', async () => {
    const tokens = await tokenize('verilog', 'x = "a\\\nb" + c;\nwire w;');
    expect(scopeOf(tokens, 'b')).toBe('string.quoted.double.verilog');
    expect(tokens.find((t) => t.text.includes('c;'))?.scopes.at(-1)).toBe('source.verilog');
    expect(scopeOf(tokens, 'wire')).toBe('storage.type.verilog');
  });

  it('closes an attribute instance after a string continued on the next line', async () => {
    const tokens = await tokenize(
      'verilog',
      '(* A = "x\\\ny" *)\nmodule m (a, b, c);\nassign z = {p, q};'
    );
    expect(
      tokens
        .filter((t) => t.scopes.includes('meta.attribute.verilog'))
        .map((t) => t.text)
        .join('')
    ).toBe('(* A = "x\\y" *)');
  });

  it('ends an attribute instance that never closes at the statement end', async () => {
    const tokens = await tokenize('verilog', '(* keep\nmodule m (a, b, c);\nassign z = {p, q};');
    const tail = tokens.filter((t) => t.text.includes('q'));
    expect(tail.length).toBeGreaterThan(0);
    expect(tail.flatMap((t) => t.scopes)).not.toContain('meta.attribute.verilog');
    expect(scopeOf(tokens, 'assign')).toBe('keyword.control.verilog');
  });

  it('does not take a parameterized class scope call for an instantiation', async () => {
    for (const source of [
      'uvm_config_db #(virtual bus_if)::set(null, "*", "vif", vif);',
      '  uvm_config_db#(int)::get(this, "", "n", n);',
    ]) {
      const tokens = await tokenize('systemverilog', source);
      const hit = tokens.some((t) =>
        t.scopes.some(
          (x) => x === 'entity.name.label.verilog' || x === 'entity.name.type.module.verilog'
        )
      );
      expect({ source, hit }).toEqual({ source, hit: false });
    }
  });

  it('is case-sensitive', async () => {
    const tokens = await tokenize('verilog', 'MODULE Wire x;');
    expect(tokens.map((t) => t.scopes.join(' '))).toEqual(['source.verilog']);
  });

  it('ends an unterminated string at the end of the line', async () => {
    const tokens = await tokenize('verilog', 'x = "open\nwire y;');
    expect(scopeOf(tokens, 'wire')).toBe('storage.type.verilog');
    await scopesFor([]);
  });

  it('scopes operators', async () => {
    for (const op of [
      '+',
      '-',
      '*',
      '/',
      '%',
      '==',
      '!=',
      '===',
      '!==',
      '&&',
      '||',
      '<<',
      '>>',
      '<<<',
      '>>>',
      '<=',
      '>=',
      '~&',
      '^',
      '~',
      '!',
    ]) {
      const tokens = await tokenize('verilog', `a ${op} b`);
      expect({ op, scope: scopeOf(tokens, op) }).toEqual({ op, scope: 'keyword.operator.verilog' });
    }
  });

  it('does not highlight SystemVerilog-only keywords', async () => {
    const tokens = await tokenize('verilog', 'logic x;');
    expect(tokens.map((t) => t.scopes.join(' '))).toEqual(['source.verilog']);
    expect(tokens.some((t) => t.scopes.some((s) => s.endsWith('.systemverilog')))).toBe(false);
  });
});
