import { checkHdlNames } from '../../../../generator/validation/reservedNames';
import type { HdlLanguage, IpCoreData } from '../../../../generator/types';

const PATHS: Record<HdlLanguage, string> = { vhdl: 'rtl/dut.vhd', systemverilog: 'rtl/dut.sv' };

const header = (language: HdlLanguage, name: string, ports: string[], generics: string[] = []) =>
  language === 'vhdl'
    ? `entity ${name} is
         ${generics.length > 0 ? `generic (${generics.map((g) => `${g} : natural`).join('; ')});` : ''}
         port (${ports.map((port) => `${port} : in std_logic`).join('; ')});
       end entity;`
    : `module ${name} #(${generics.map((g) => `parameter int ${g} = 1`).join(', ')})
         (${ports.map((port) => `input logic ${port}`).join(', ')}); endmodule`;

const record = (language: HdlLanguage, members: string[]) =>
  language === 'vhdl'
    ? `type t_reg is record ${members.map((m) => `${m} : std_logic;`).join(' ')} end record;`
    : `typedef struct packed { ${members.map((m) => `logic ${m};`).join(' ')} } t_reg;`;

const check = (
  source: string,
  language: HdlLanguage,
  context: Record<string, unknown> = {},
  ipCore: IpCoreData = { clocks: [{ name: 'clk' }], resets: [{ name: 'rst' }] }
) =>
  checkHdlNames(
    { [PATHS[language]]: source },
    language,
    { entity_name: 'dut', ...context },
    ipCore
  );

describe('checkHdlNames', () => {
  const conduit = (...names: string[]) => ({
    expanded_bus_interfaces: [{ name: 'tx', ports: names.map((name) => ({ name })) }],
  });

  it.each(['vhdl', 'systemverilog'] as const)('%s: accepts names that are not reserved', (lang) => {
    expect(check(header(lang, 'dut', ['clk', 'rst', 'dut'], ['WIDTH']), lang)).toBeUndefined();
    expect(check(record(lang, ['enable', 'input_reg']), lang)).toBeUndefined();
  });

  it.each<[string, Record<string, unknown>, IpCoreData]>([
    ["clock 'wait'", {}, { clocks: [{ name: 'clk' }, { name: 'wait' }] }],
    ["reset 'wait'", {}, { resets: [{ name: 'wait' }] }],
    ["port 'wait'", conduit('wait'), {}],
    ["port 'wait'", { user_ports: [{ name: 'wait' }] }, {}],
    ["port 'wait'", { interrupt_ports: [{ name: 'wait' }] }, {}],
    ["parameter 'wait'", { generics: [{ name: 'wait' }] }, {}],
    ["'wait'", {}, {}],
  ])('rejects the %s in both languages and names the file', (label, context, ipCore) => {
    const problem = `${label} is a reserved word and must be renamed`;
    expect(check(header('vhdl', 'dut', ['wait']), 'vhdl', context, ipCore)).toBe(
      `Some names cannot be used in VHDL: ${problem} [rtl/dut.vhd].`
    );
    expect(check(header('systemverilog', 'dut', ['wait']), 'systemverilog', context, ipCore)).toBe(
      `Some names cannot be used in SystemVerilog: ${problem} [rtl/dut.sv].`
    );
  });

  it('rejects a reserved word as the name of the core or of a member', () => {
    const core = check(header('vhdl', 'wait', ['clk']), 'vhdl', { entity_name: 'wait' });
    expect(core).toContain("core 'wait' is a reserved word");
    expect(check(record('systemverilog', ['input']), 'systemverilog')).toContain(
      "member 'input' of struct 't_reg' is a reserved word"
    );
  });

  it.each(['rtl/dut.v', 'rtl/dut.vh'])(
    'accepts the words that only SystemVerilog reserves in %s',
    (path) => {
      const checkVerilog = (ports: string) =>
        checkHdlNames(
          { [path]: `module dut (${ports}); endmodule` },
          'systemverilog',
          { entity_name: 'dut' },
          {}
        );
      expect(checkVerilog('input wire bit, output wire final')).toBeUndefined();
      expect(checkVerilog('input wire bit, output wire bit')).toContain("'bit' is declared twice");
    }
  );

  it('ignores the case in VHDL only', () => {
    expect(check(header('vhdl', 'dut', ['SIGNAL']), 'vhdl')).toContain("'SIGNAL' is a reserved");
    expect(check(header('vhdl', 'dut', ['data', 'DATA']), 'vhdl')).toContain('declared twice');
    const module = header('systemverilog', 'dut', ['INPUT', 'data', 'DATA']);
    expect(check(module, 'systemverilog')).toBeUndefined();
  });

  it.each(['vhdl', 'systemverilog'] as const)('%s: rejects a name declared twice', (lang) => {
    const ports = header(lang, 'dut', ['clk', 'rst', 'clk', 'data']);
    expect(check(ports, lang, conduit('clk', 'data'))).toContain(
      "clock 'clk' and port 'clk' have the same name: the generated HDL uses this name itself"
    );
    const generic = header(lang, 'dut', ['clk', 'data'], ['data']);
    expect(check(generic, lang, { ...conduit('data'), generics: [{ name: 'data' }] })).toContain(
      "port 'data' and parameter 'data' have the same name: rename or remove one of them"
    );
  });

  it.each([
    ['vhdl', 'u : dut_ip port map (force => a, clk => b', ', clk => c', ');'],
    ['systemverilog', 'dut_ip u (.bit (a), .clk (b)', ', .clk (c)', ');'],
  ] as const)(
    '%s: rejects a port connected twice, but not one that another file declares with a reserved word',
    (lang, start, again, end) => {
      expect(check(start + end, lang)).toBeUndefined();
      const message = check(start + again + end, lang);
      expect(message).toContain("clock 'clk' is declared twice: the generated HDL uses this name");
      expect(message).not.toContain('reserved word');
    }
  );

  it('explains a port that only the generated HDL adds', () => {
    const message = check(
      header('vhdl', 'dut_core', ['clk', 'rst', 'clk']),
      'vhdl',
      conduit('clk'),
      {
        clocks: [{ name: 'sys_clk' }],
      }
    );
    expect(message).toContain("port 'clk' is declared twice: the generated HDL uses this name");
    expect(message).toContain('give the signal a prefix or another name');
  });

  it('explains two equal members, with the reason if one of them was renamed', () => {
    const renamed = check(record('systemverilog', ['input_reg', 'input_reg']), 'systemverilog');
    expect(renamed).toContain("struct 't_reg' has the member 'input_reg' twice, because 'input'");
    expect(renamed).toContain('gets the suffix _reg; rename one of');
    const method = check(record('systemverilog', ['first_reg', 'first_reg']), 'systemverilog');
    expect(method).toContain("has the member 'first_reg' twice, because 'first'");
    expect(method).not.toContain('reserved');
    // VHDL has no such methods, so nothing was renamed.
    expect(check(record('vhdl', ['first_reg', 'first_reg']), 'vhdl')).toContain(
      "record 't_reg' has the member 'first_reg' twice; rename one of"
    );
    expect(check(record('vhdl', ['gain', 'gain']), 'vhdl')).toContain(
      "record 't_reg' has the member 'gain' twice; rename one of"
    );
  });

  it('accepts ports, parameters and members named like a method, such as next', () => {
    const lang = 'systemverilog';
    expect(check(header(lang, 'first', ['next', 'last'], ['len']), lang)).toBeUndefined();
    expect(check(record(lang, ['next']), lang)).toBeUndefined();
  });

  it('accepts the same member in different records', () => {
    const source = record('vhdl', ['gain']) + record('vhdl', ['gain']).replace('t_reg', 't_val');
    expect(check(source, 'vhdl')).toBeUndefined();
  });

  it('reports every problem once, with all its files', () => {
    const source = header('vhdl', 'dut', ['wait', 'signal', 'signal']);
    const files = { 'rtl/dut.vhd': source, 'rtl/dut_core.vhd': source, 'tb/dut.sv': source };
    const message = checkHdlNames(files, 'vhdl', conduit('wait'), {}) ?? '';
    expect(message.match(/reserved word/g)).toHaveLength(2);
    expect(message.match(/\[rtl\/dut.vhd, rtl\/dut_core.vhd\]/g)).toHaveLength(2);
  });

  it('checks only the HDL files of the language', () => {
    const source = header('vhdl', 'dut', ['signal']);
    expect(checkHdlNames({ 'doc/dut.md': source }, 'vhdl', {}, {})).toBeUndefined();
    expect(checkHdlNames({ 'rtl/dut.sv': source }, 'vhdl', {}, {})).toBeUndefined();
  });
});
