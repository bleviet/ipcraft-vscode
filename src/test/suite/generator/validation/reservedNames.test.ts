import { checkHdlNames } from '../../../../generator/validation/reservedNames';
import type { HdlLanguage } from '../../../../generator/types';

const FILES: Record<HdlLanguage, string[]> = {
  vhdl: ['rtl/dut.vhd'],
  systemverilog: ['rtl/dut.sv'],
};
const check = (context: Record<string, unknown>, language: HdlLanguage) =>
  checkHdlNames(
    { entity_name: 'dut', clock_port: 'clk', reset_port: 'rst', ...context },
    language,
    FILES[language]
  );

const register = (name: string, fields: string[] = [], extra: Record<string, unknown> = {}) => ({
  name,
  fields: fields.map((field) => ({ name: field })),
  ...extra,
});
const withRegisters = (registers: unknown[], hwRegisters: unknown[] = []) => ({
  has_memory_mapped_slave: true,
  indexed: {
    registers: [...registers, ...hwRegisters],
    sw_registers: registers,
    hw_registers: hwRegisters,
  },
});

describe('checkHdlNames', () => {
  it('accepts names that are not reserved', () => {
    expect(check({ user_ports: [{ name: 'led' }] }, 'vhdl')).toBeUndefined();
    expect(check({ user_ports: [{ name: 'led' }] }, 'systemverilog')).toBeUndefined();
  });

  it.each<[string, Record<string, unknown>]>([
    ["core 'wait'", { entity_name: 'wait' }],
    ["clock 'wait'", { clock_port: 'wait' }],
    ["clock 'wait'", { secondary_clocks: [{ name: 'wait' }] }],
    ["reset 'wait'", { reset_port: 'wait' }],
    ["reset 'wait'", { secondary_resets: [{ name: 'wait' }] }],
    // A bus or conduit without a prefix: the name of its port is the name in the HDL.
    ["port 'wait'", { expanded_bus_interfaces: [{ name: 'tx', ports: [{ name: 'wait' }] }] }],
    ["port 'wait'", { user_ports: [{ name: 'wait' }] }],
    ["port 'wait'", { interrupt_ports: [{ name: 'wait' }] }],
    ["parameter 'wait'", { generics: [{ name: 'wait' }] }],
  ])('rejects the %s in both languages', (name, context) => {
    const problem = `${name} is a reserved word and must be renamed`;
    expect(check(context, 'vhdl')).toBe(`Some names cannot be used in VHDL: ${problem}.`);
    expect(check(context, 'systemverilog')).toBe(
      `Some names cannot be used in SystemVerilog: ${problem}.`
    );
  });

  it('ignores the case in VHDL only', () => {
    expect(check({ user_ports: [{ name: 'SIGNAL' }] }, 'vhdl')).toContain("port 'SIGNAL'");
    expect(check({ user_ports: [{ name: 'INPUT' }] }, 'systemverilog')).toBeUndefined();
  });

  const conduit = (name: string) => ({
    expanded_bus_interfaces: [{ name: 'tx', ports: [{ name }, { name: 'data' }] }],
  });

  it('rejects a port of a conduit without a prefix that has the name of the clock', () => {
    const problem = "clock 'clk' and port 'clk' have the same name; rename or remove one of them";
    expect(check(conduit('clk'), 'vhdl')).toBe(`Some names cannot be used in VHDL: ${problem}.`);
    expect(check(conduit('clk'), 'systemverilog')).toContain(problem);
  });

  it('compares interface names without regard to case in VHDL only', () => {
    expect(check(conduit('CLK'), 'vhdl')).toContain("clock 'clk' and port 'CLK' have the same");
    expect(check(conduit('CLK'), 'systemverilog')).toBeUndefined();
  });

  it('reports a duplicate once per pair of kinds, and not for the name of the core', () => {
    const context = {
      entity_name: 'led',
      user_ports: [{ name: 'led' }, { name: 'irq' }, { name: 'irq' }, { name: 'irq' }],
      generics: [{ name: 'IRQ' }],
    };
    const message = check(context, 'vhdl') ?? '';
    expect(message.match(/have the same name/g)).toHaveLength(2);
    expect(message).toContain("port 'irq' and port 'irq'");
    expect(message).toContain("port 'irq' and parameter 'IRQ'");
    expect(message).not.toContain('led');
  });

  it('accepts a core with clocks, resets, interfaces, ports and parameters of its own', () => {
    const context = {
      ...conduit('tx_clk'),
      secondary_clocks: [{ name: 'clk_b' }],
      secondary_resets: [{ name: 'rst_b' }],
      user_ports: [{ name: 'led' }],
      interrupt_ports: [{ name: 'irq' }],
      generics: [{ name: 'WIDTH' }],
    };
    expect(check(context, 'vhdl')).toBeUndefined();
    expect(check(context, 'systemverilog')).toBeUndefined();
  });

  it('reports all problems in one message', () => {
    const message = check(
      { clock_port: 'wait', user_ports: [{ name: 'signal' }], generics: [{ name: 'BUFFER' }] },
      'vhdl'
    );
    expect(message).toMatch(/clock 'wait'.*port 'signal'.*parameter 'BUFFER'/);
  });

  it('rejects a field whose new name another field of the register has', () => {
    const context = withRegisters([register('CTRL', ['INPUT', 'INPUT_REG'])]);
    expect(check(context, 'systemverilog')).toContain(
      "fields 'INPUT' and 'INPUT_REG' of register 'CTRL' have the same name 'input_reg'"
    );
    expect(check(context, 'vhdl')).toBeUndefined();
  });

  it('accepts such names in different registers, and a field that is a constant', () => {
    const constant = { name: 'INPUT', is_constant: true };
    const context = withRegisters([
      register('A', ['INPUT']),
      register('B', ['INPUT_REG']),
      { name: 'C', fields: [constant, { name: 'INPUT_REG' }] },
    ]);
    expect(check(context, 'systemverilog')).toBeUndefined();
  });

  it('rejects a register whose new name another register or array has', () => {
    const problem = "registers 'LOGIC' and 'LOGIC_REG' have the same name 'logic_reg'";
    const scalar = withRegisters([register('LOGIC'), register('LOGIC_REG')]);
    expect(check(scalar, 'systemverilog')).toContain(problem);
    expect(check(scalar, 'vhdl')).toBeUndefined();
    const array = register('LOGIC_REG_GAIN', [], { array: { name: 'LOGIC_REG', member: 'GAIN' } });
    expect(check(withRegisters([register('LOGIC'), array]), 'systemverilog')).toContain(problem);
  });

  it('accepts such registers in different structs, and without a register file', () => {
    const separate = withRegisters([register('LOGIC')], [register('LOGIC_REG')]);
    expect(check(separate, 'systemverilog')).toBeUndefined();
    const same = withRegisters([register('LOGIC'), register('LOGIC_REG')]);
    expect(check({ ...same, has_memory_mapped_slave: false }, 'systemverilog')).toBeUndefined();
  });

  it('checks nothing when no HDL file of the language was rendered', () => {
    const context = { entity_name: 'dut', user_ports: [{ name: 'signal' }] };
    expect(checkHdlNames(context, 'vhdl', [])).toBeUndefined();
    expect(checkHdlNames(context, 'vhdl', ['doc/dut.md', 'rtl/dut.sv'])).toBeUndefined();
    expect(checkHdlNames(context, 'vhdl', ['rtl/dut.vhd'])).toContain("port 'signal'");
  });
});
