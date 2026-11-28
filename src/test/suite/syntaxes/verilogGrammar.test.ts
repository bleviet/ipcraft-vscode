/** @jest-environment node */
import { tokenize, scopeOf } from './tokenizeHdl';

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
