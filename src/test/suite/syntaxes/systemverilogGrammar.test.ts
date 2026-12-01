/** @jest-environment node */
import * as fs from 'fs';
import * as path from 'path';
import { tokenize, scopeOf, syntaxesDir } from './tokenizeHdl';

// Scopes borrowed from the default themes' constant (port) and number (generic) colors.
const PORT = 'variable.other.constant.port.verilog';
const GENERIC = 'constant.numeric.generic.verilog';

type Row = [source: string, text: string, scope: string];

async function scopesFor(rows: Row[]): Promise<void> {
  for (const [source, text, scope] of rows) {
    const tokens = await tokenize('systemverilog', source);
    expect({ source, text, scope: scopeOf(tokens, text) }).toEqual({ source, text, scope });
  }
}

describe('SystemVerilog grammar', () => {
  it('scopes SV-only keyword classes', async () => {
    await scopesFor([
      ...[
        'always_ff',
        'always_comb',
        'always_latch',
        'unique',
        'unique0',
        'priority',
        'foreach',
        'return',
        'break',
        'continue',
        'do',
        'final',
        'iff',
        'inside',
        'assert',
        'assume',
        'cover',
        'expect',
        'property',
        'endproperty',
        'sequence',
        'endsequence',
        'join_any',
        'join_none',
        'wait_order',
        'randcase',
        'randsequence',
      ].map((k): Row => [`${k} x`, k, 'keyword.control.systemverilog']),
      ...[
        'logic',
        'bit',
        'byte',
        'shortint',
        'int',
        'longint',
        'shortreal',
        'string',
        'chandle',
        'void',
        'enum',
        'struct',
        'union',
        'var',
      ].map((k): Row => [`${k} x;`, k, 'storage.type.systemverilog']),
      ...[
        'packed',
        'const',
        'static',
        'local',
        'protected',
        'virtual',
        'pure',
        'extern',
        'ref',
        'rand',
        'randc',
        'tagged',
      ].map((k): Row => [`${k} x;`, k, 'storage.modifier.systemverilog']),
      ...[
        'interface',
        'endinterface',
        'modport',
        'package',
        'endpackage',
        'import',
        'export',
        'class',
        'endclass',
        'extends',
        'implements',
        'program',
        'endprogram',
        'clocking',
        'endclocking',
        'covergroup',
        'endgroup',
        'coverpoint',
        'cross',
        'bins',
        'constraint',
        'typedef',
        'new',
        'this',
        'super',
        'checker',
        'endchecker',
      ].map((k): Row => [`${k};`, k, 'keyword.other.systemverilog']),
      ['x = null;', 'null', 'constant.language.systemverilog'],
    ]);
  });

  it('scopes interface, package, class and program names', async () => {
    await scopesFor([
      ['interface bus_if (', 'bus_if', 'entity.name.type.interface.systemverilog'],
      ['package my_pkg;', 'my_pkg', 'entity.name.type.package.systemverilog'],
      ['class driver extends base;', 'driver', 'entity.name.type.class.systemverilog'],
      ['program test;', 'test', 'entity.name.type.program.systemverilog'],
    ]);
  });

  it('scopes function names after SystemVerilog return types', async () => {
    const fn = 'function automatic logic [7:0] f(input logic a);';
    await scopesFor([
      [fn, 'f', 'entity.name.function.verilog'],
      [fn, 'function', 'keyword.other.verilog'],
      [fn, 'automatic', 'storage.modifier.verilog'],
      [fn, 'logic', 'storage.type.systemverilog'],
      [fn, 'input', 'storage.modifier.verilog'],
      ['function void my_pkg::g();', 'g', 'entity.name.function.verilog'],
      ['function void my_pkg::g();', 'void', 'storage.type.systemverilog'],
      ['function my_t h;', 'h', 'entity.name.function.verilog'],
      ['endfunction', 'endfunction', 'keyword.other.verilog'],
      ['function uvm_queue#(T) get();', 'get', 'entity.name.function.verilog'],
      ['function logic [$clog2(N)-1:0] idx(input a);', 'idx', 'entity.name.function.verilog'],
    ]);
  });

  it('closes the function region of a modport prototype', async () => {
    const tokens = await tokenize(
      'systemverilog',
      'modport mp (input a, import function f);\npackage automatic pkg_a;'
    );
    expect(scopeOf(tokens, 'f')).toBe('entity.name.function.verilog');
    expect(scopeOf(tokens, 'pkg_a')).toBe('entity.name.type.package.systemverilog');
  });

  it('skips a lifetime keyword and a class scope before the declared name', async () => {
    await scopesFor([
      ['program automatic test;', 'test', 'entity.name.type.program.systemverilog'],
      ['program automatic test;', 'automatic', 'storage.modifier.systemverilog'],
      ['interface automatic bus_if;', 'bus_if', 'entity.name.type.interface.systemverilog'],
      ['package automatic pkg_a;', 'pkg_a', 'entity.name.type.package.systemverilog'],
      ['module automatic m;', 'm', 'entity.name.type.module.verilog'],
      ['task my_drv::run_phase(uvm_phase phase);', 'run_phase', 'entity.name.function.verilog'],
      ['interface class ifc_c;', 'ifc_c', 'entity.name.type.class.systemverilog'],
    ]);
  });

  it('does not mis-capture virtual interface or import', async () => {
    const virt = await tokenize('systemverilog', 'virtual interface bus_if vif;');
    expect(virt.some((t) => t.scopes.some((s) => s.startsWith('entity.name')))).toBe(false);
    expect(scopeOf(virt, 'virtual')).toBe('storage.modifier.systemverilog');
    const imp = await tokenize('systemverilog', 'import my_pkg::*;');
    expect(imp.some((t) => t.scopes.some((s) => s.startsWith('entity.name')))).toBe(false);
    expect(scopeOf(imp, 'import')).toBe('keyword.other.systemverilog');
  });

  it('scopes unbased unsized and time literals', async () => {
    await scopesFor([
      ["x = '0;", "'0", 'constant.numeric.systemverilog'],
      ["x = '1;", "'1", 'constant.numeric.systemverilog'],
      ["x = 'x;", "'x", 'constant.numeric.systemverilog'],
      ["x = 'z;", "'z", 'constant.numeric.systemverilog'],
      ['#10ns;', '10ns', 'constant.numeric.time.systemverilog'],
      ['#1.5ps;', '1.5ps', 'constant.numeric.time.systemverilog'],
      ['#1step;', '1step', 'constant.numeric.time.systemverilog'],
    ]);
  });

  it('still gets Verilog scopes through the include', async () => {
    await scopesFor([
      ['// note', '// note', 'comment.line.double-slash.verilog'],
      ['/* b */', '/* b */', 'comment.block.verilog'],
      ["assign a = 8'hFF;", "8'hFF", 'constant.numeric.verilog'],
      ['always @(posedge clk)', 'always', 'keyword.control.verilog'],
      ['wire x;', 'wire', 'storage.type.verilog'],
      ['input x;', 'input', 'storage.modifier.verilog'],
      ['module top;', 'top', 'entity.name.type.module.verilog'],
      ['$display("x");', '$display', 'support.function.system.verilog'],
      ['`define X 1', '`define', 'keyword.control.directive.verilog'],
      ['a = b + c;', '+', 'keyword.operator.verilog'],
      ['core u (.clk(clk), .rst);', 'clk', PORT],
      ['core u (.clk(clk), .rst);', 'rst', PORT],
    ]);
  });

  it('scopes the names after end labels', async () => {
    await scopesFor([
      ['end : g_lane', 'g_lane', 'entity.name.label.systemverilog'],
      ['join_none : f_bg', 'f_bg', 'entity.name.label.systemverilog'],
      ['endmodule : top', 'top', 'entity.name.type.module.systemverilog'],
      ['endmodule : top', 'endmodule', 'keyword.other.verilog'],
      ['endinterface : bus_if', 'bus_if', 'entity.name.type.interface.systemverilog'],
      ['endinterface : bus_if', 'endinterface', 'keyword.other.systemverilog'],
      ['endpackage : pkg', 'pkg', 'entity.name.type.package.systemverilog'],
      ['endclass : drv', 'drv', 'entity.name.type.class.systemverilog'],
      ['endprogram : tb', 'tb', 'entity.name.type.program.systemverilog'],
      ['endfunction : f', 'f', 'entity.name.function.systemverilog'],
      ['endtask : t', 't', 'entity.name.function.systemverilog'],
    ]);
  });

  it('scopes SystemVerilog port declarations and instantiations', async () => {
    await scopesFor([
      ['  input  logic [7:0] data_i,', 'data_i', PORT],
      ['  input  axi_pkg::req_t req_i,', 'req_i', PORT],
      ['  output var logic valid_o', 'valid_o', PORT],
      ['axi_bridge #(.T(req_t)) u_br (', 'axi_bridge', 'entity.name.type.module.verilog'],
      ['axi_bridge #(.T(req_t)) u_br (', 'u_br', 'entity.name.label.verilog'],
    ]);
    for (const source of ['return f (x);', 'unique case (s)', 'foreach (a[i])', 'assert (x);']) {
      const tokens = await tokenize('systemverilog', source);
      expect({
        source,
        hit: tokens.some((t) => t.scopes.some((x) => x.startsWith('entity.name'))),
      }).toEqual({
        source,
        hit: false,
      });
    }
  });

  it('scopes SystemVerilog parameter overrides as generics', async () => {
    await scopesFor([
      ['axi_bridge #(.T(req_t), .W(8)) u_br (.clk(c));', 'T', GENERIC],
      ['axi_bridge #(.T(req_t), .W(8)) u_br (.clk(c));', 'W', GENERIC],
      ['axi_bridge #(.T(req_t), .W(8)) u_br (.clk(c));', 'clk', PORT],
      ['uvm_config_db #(int)::set(null, "*", "v", 1);', 'int', 'storage.type.systemverilog'],
    ]);
  });

  it('keeps SystemVerilog scopes inside port declarations, parameter lists and attributes', async () => {
    await scopesFor([
      ['  input  logic [7:0] data_i,', 'logic', 'storage.type.systemverilog'],
      ['  input string name,', 'string', 'storage.type.systemverilog'],
      ['  output var logic v', 'var', 'storage.type.systemverilog'],
      ['task automatic tick(input int n = 1);', 'int', 'storage.type.systemverilog'],
      ['foo #(.T(int), .P(1ns)) u (', 'int', 'storage.type.systemverilog'],
      ['foo #(.T(int), .P(1ns)) u (', '1ns', 'constant.numeric.time.systemverilog'],
      ['foo #(\n  .T(int)\n) u (', 'int', 'storage.type.systemverilog'],
      ["(* keep = '1 *) logic x;", "'1", 'constant.numeric.systemverilog'],
    ]);
  });

  it('never scopes a keyword as an instantiated module or instance name', async () => {
    const keywords = new Set<string>();
    for (const file of ['verilog.tmLanguage.json', 'systemverilog.tmLanguage.json']) {
      const grammar = JSON.parse(fs.readFileSync(path.join(syntaxesDir, file), 'utf8')) as {
        patterns: { name?: string; match?: string }[];
      };
      for (const rule of grammar.patterns) {
        const list = rule.name && rule.match ? /^\\b\(\?:([\w|]+)\)\\b$/.exec(rule.match) : null;
        list?.[1].split('|').forEach((k) => keywords.add(k));
      }
    }
    expect(keywords.size).toBeGreaterThan(200);
    for (const kw of keywords) {
      for (const source of [`${kw} foo (a);`, `foo ${kw} (a);`, `) ${kw} (a);`]) {
        const tokens = await tokenize('systemverilog', source);
        const hit = tokens.some(
          (t) =>
            t.scopes.includes('entity.name.label.verilog') ||
            (t.text === kw && t.scopes.includes('entity.name.type.module.verilog'))
        );
        expect({ source, hit }).toEqual({ source, hit: false });
      }
    }
  });

  it('keeps keywords inside comments and strings as comment/string', async () => {
    await scopesFor([
      ['// logic always_ff', '// logic always_ff', 'comment.line.double-slash.verilog'],
      ['x = "logic class";', 'logic class', 'string.quoted.double.verilog'],
    ]);
  });
});
