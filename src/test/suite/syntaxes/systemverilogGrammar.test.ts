/** @jest-environment node */
import { tokenize, scopeOf } from './tokenizeHdl';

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
    ]);
  });

  it('keeps keywords inside comments and strings as comment/string', async () => {
    await scopesFor([
      ['// logic always_ff', '// logic always_ff', 'comment.line.double-slash.verilog'],
      ['x = "logic class";', 'logic class', 'string.quoted.double.verilog'],
    ]);
  });
});
