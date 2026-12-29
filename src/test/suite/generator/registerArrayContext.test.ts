import * as path from 'path';
import { TemplateLoader } from '../../../generator/TemplateLoader';
import { IpCoreScaffolder } from '../../../generator/IpCoreScaffolder';
import { Logger } from '../../../utils/Logger';
import { devResourceRoots } from '../../../services/ResourceRoots';
import { BusLibraryService } from '../../../services/BusLibraryService';
import { builtinBusLibrary } from '../../helpers/busLibrary';

jest.mock('../../../utils/Logger', () => ({
  Logger: jest.fn().mockImplementation(() => ({
    info: jest.fn(),
    error: jest.fn(),
    warn: jest.fn(),
    debug: jest.fn(),
  })),
}));

jest.mock('../../../services/BusLibraryService', () => ({ BusLibraryService: jest.fn() }));

const repoRoot = path.resolve(__dirname, '../../../..');
const IP_YAML = path.join(repoRoot, 'src/test/fixtures/register-arrays/array_regs.ip.yml');
const IP_YAML_SV = path.join(repoRoot, 'src/test/fixtures/register-arrays/array_regs_sv.ip.yml');

describe('register array style in the template context and generated VHDL', () => {
  const logger = new Logger('test');
  let scaffolder: IpCoreScaffolder;

  beforeEach(() => {
    const emptySources = { sources: [], diagnostics: [] };
    (BusLibraryService as jest.Mock).mockImplementation(() => ({
      loadDefaultSources: jest.fn().mockResolvedValue(emptySources),
      loadFromDirectories: jest.fn().mockResolvedValue(emptySources),
      normalizeSources: jest.fn(() => builtinBusLibrary()),
      clearCache: jest.fn(),
    }));
    scaffolder = new IpCoreScaffolder(
      logger,
      new TemplateLoader(logger, path.join(repoRoot, 'src/generator/templates')),
      devResourceRoots(repoRoot)
    );
  });

  async function generate(
    registerArrayStyle: 'flat' | 'indexed' | undefined,
    hdlLanguage: 'vhdl' | 'systemverilog' = 'vhdl',
    ipYaml: string = IP_YAML
  ): Promise<Record<string, string>> {
    const result = await scaffolder.generateAll(ipYaml, '/unused', {
      targets: [],
      includeRegs: true,
      includeTestbench: false,
      hdlLanguage,
      registerArrayStyle,
      dryRun: true,
    });
    expect(result.success).toBe(true);
    return result.generatedContents ?? {};
  }

  it('defaults to flat: direct arrays stay unrolled and indexed equals the flat lists', async () => {
    const context = await scaffolder.buildTemplateContextPublic(IP_YAML);

    expect(context.register_array_style).toBe('flat');
    expect(context.register_arrays).toEqual([]);
    expect(context.indexed).toEqual({
      registers: context.registers,
      sw_registers: context.sw_registers,
      hw_registers: context.hw_registers,
      w1c_registers: context.w1c_registers,
      sc_registers: context.sc_registers,
      cos_registers: context.cos_registers,
      mixed_registers: context.mixed_registers,
    });
  });

  it('describes the direct arrays under indexed', async () => {
    const context = await scaffolder.buildTemplateContextPublic(IP_YAML, 'indexed');

    expect(context.register_array_style).toBe('indexed');
    expect(context.register_arrays).toEqual([
      { name: 'CH', count: 3, stride: 0x20, offset: 0x10, kind: 'group', selector: null },
      { name: 'SAMPLE', count: 4, stride: 4, offset: 0x100, kind: 'flat', selector: null },
      { name: 'FLAGS', count: 2, stride: 4, offset: 0x110, kind: 'flat', selector: null },
      { name: 'SCRATCH', count: 2, stride: 4, offset: 0x120, kind: 'flat', selector: null },
      { name: 'RAW', count: 2, stride: 4, offset: 0x130, kind: 'flat', selector: null },
    ]);
  });

  it('keeps the flat register lists unrolled and adds the type registers under indexed', async () => {
    const context = await scaffolder.buildTemplateContextPublic(IP_YAML, 'indexed');

    expect(context.registers.map((r) => r.name)).toContain('CH_2_EVT');
    expect(context.sw_registers.map((r) => r.name)).toContain('CH_1_CFG');
    expect(context.registers.every((r) => r.array === undefined)).toBe(true);

    expect(context.indexed.registers.map((r) => r.name)).toEqual([
      'CTRL',
      'CH_CFG',
      'CH_STAT',
      'CH_EVT',
      'CH_CMD',
      'SAMPLE',
      'FLAGS',
      'SCRATCH',
      'RAW',
      'TAIL',
    ]);
    expect(context.indexed.registers.find((r) => r.name === 'CH_EVT')?.array).toEqual({
      name: 'CH',
      member: 'EVT',
      count: 3,
      stride: 0x20,
      offset: 0x10,
      selector: null,
    });
    expect(context.indexed.hw_registers.map((r) => r.name)).toEqual(['CH_STAT', 'SAMPLE']);
    expect(context.indexed.cos_registers.map((r) => r.name)).toEqual(['CH_EVT']);
  });

  it('renders the flat shape by default and for an explicit flat style', async () => {
    const byDefault = await generate(undefined);
    const flat = await generate('flat');
    expect(flat).toEqual(byDefault);
    expect(flat['rtl/array_regs_pkg.vhd']).toContain('ch_2_evt_pulse : t_reg_ch_2_evt_pulse;');
    expect(flat['rtl/array_regs_pkg.vhd']).not.toContain('C_ARR_');
  });

  it('renders array types and one write select per element register under indexed', async () => {
    const files = await generate('indexed');
    const pkg = files['rtl/array_regs_pkg.vhd'];
    const regs = files['rtl/array_regs_regs.vhd'];

    expect(pkg).toContain('constant C_ARR_CH_BASE   : natural := 16;');
    expect(pkg).toContain('constant C_ARR_CH_STRIDE : natural := 32;');
    expect(pkg).toContain('constant C_REG_CH_EVT_ADDR : natural := 24;');
    expect(pkg).toContain(
      'type t_arr_ch_sw2hw_array is array (0 to C_ARR_CH_COUNT-1) of t_arr_ch_sw2hw;'
    );
    expect(pkg).toContain('    ch : t_arr_ch_sw2hw_array;');
    expect(pkg).toContain('    ch : t_arr_ch_hw2sw_array;');
    expect(pkg).toContain('    sample : t_reg_sample_array;');
    expect(pkg).toContain('    flags_pulse : t_reg_flags_pulse_array;');
    expect(pkg).toContain('    raw : t_reg_raw_array;');
    expect(pkg).not.toContain('ch_0_');

    expect(regs).toContain('constant C_NUM_WSEL : natural := 10;');
    expect(regs).toContain('regs.ch(k).evt.done <= ');
    expect(regs).toContain('regs_in.ch(k).evt_pulse.done_pulse');
    expect(regs).toContain('regs_in.flags_pulse(k).hit_pulse');
    expect(regs).toContain('type t_ch_evt_lvl_shadow_array');
  });

  it('renders packed arrays of element structs and generate loops under indexed (SystemVerilog)', async () => {
    const files = await generate('indexed', 'systemverilog', IP_YAML_SV);
    const pkg = files['rtl/array_regs_pkg.sv'];
    const regs = files['rtl/array_regs_regs.sv'];
    const core = files['rtl/array_regs_core.sv'];

    expect(pkg).toContain('localparam int C_ARR_CH_STRIDE = 32;  // bytes');
    expect(pkg).toContain('localparam logic [C_ADDR_WIDTH-1:0] REG_CH_EVT_ADDR = 24;');
    expect(pkg).toContain('    ch_cfg_t cfg;');
    expect(pkg).toContain('  } arr_ch_sw2hw_t;');
    expect(pkg).toContain('    arr_ch_sw2hw_t [C_ARR_CH_COUNT-1:0] ch;');
    expect(pkg).toContain('    arr_ch_hw2sw_t [C_ARR_CH_COUNT-1:0] ch;');
    expect(pkg).toContain('    sample_t [C_ARR_SAMPLE_COUNT-1:0] sample;');
    expect(pkg).toContain('    flags_pulse_t [C_ARR_FLAGS_COUNT-1:0] flags_pulse;');
    expect(pkg).toContain('  } regs_sw2hw_t;');
    expect(pkg).not.toContain('ch_0_');

    expect(regs).toContain('for (k = 0; k < C_ARR_CH_COUNT; k++) begin : g_wr_ch');
    // Quartus rejects `for (genvar k = 0; ...)`, and a loop outside generate ... endgenerate.
    const lines = regs.split('\n').map((line) => line.trim());
    const loops = lines.flatMap((line, i) => (line.startsWith('for (k = 0;') ? [i] : []));
    expect(loops.length).toBeGreaterThan(3);
    expect(loops.map((i) => lines[i - 1])).toEqual(loops.map(() => 'generate'));
    expect(lines.filter((line) => line === 'endgenerate')).toHaveLength(loops.length);
    expect(regs.match(/genvar/g)).toHaveLength(1);
    expect(regs).toContain('  genvar k;');
    expect(regs).toContain("wr_addr == C_ADDR_WIDTH'(REG_CH_EVT_ADDR + k * C_ARR_CH_STRIDE)");
    expect(regs).toContain("regs.ch[k].evt.done <= 1'b1;");
    expect(regs).toContain('REG_CH_EVT_ADDR: rd_data_int <= rdw_ch_evt[v_rd_idx_ch];');
    expect(regs).toContain('logic [3:0] ch_evt_lvl_shadow [C_ARR_CH_COUNT];');

    // every instance of a hardware register is reset to its field's non-zero reset value
    for (const i of [0, 1, 2, 3]) {
      expect(core).toContain('regs_out.sample[' + i + "].cnt <= 16'd7;");
    }
  });

  it('renders a register without fields as a struct with the member value (SystemVerilog)', async () => {
    const flat = await generate('flat', 'systemverilog', IP_YAML_SV);
    expect(flat['rtl/array_regs_pkg.sv']).toMatch(
      /typedef struct packed \{\n    logic \[C_DATA_WIDTH-1:0\] value;\n  \} raw_0_t;/
    );
    expect(flat['rtl/array_regs_regs.sv']).toContain("regs.raw_0.value <= 32'd1509949441;");
    expect(flat['rtl/array_regs_regs.sv']).toContain(
      'REG_RAW_0_ADDR: regs.raw_0.value <= apply_wstrb(regs.raw_0.value, wr_data, wr_strb);'
    );

    // Icarus Verilog writes a whole element, `regs.raw[k] <= ...`, to the wrong bits.
    const indexed = (await generate('indexed', 'systemverilog', IP_YAML_SV))[
      'rtl/array_regs_regs.sv'
    ];
    expect(indexed).toContain('regs.raw[k].value <= apply_wstrb(regs.raw[k].value,');
    expect(indexed).toContain('assign rdw_rawin[k] = regs_in.rawin[k].value;');
    expect(indexed).toContain('regs.pair[k].word.value <= apply_wstrb(');
    expect(indexed).not.toMatch(/regs\.raw\[k\] <=/);
  });

  it('renders the same SystemVerilog for both styles when there are no arrays', async () => {
    const plain = path.join(repoRoot, 'src/test/fixtures/sample-ipcore.yml');
    const render = async (style: 'flat' | 'indexed') =>
      (
        await scaffolder.generateAll(plain, '/unused', {
          targets: [],
          includeRegs: true,
          includeTestbench: false,
          hdlLanguage: 'systemverilog',
          registerArrayStyle: style,
          dryRun: true,
        })
      ).generatedContents;
    expect(await render('indexed')).toEqual(await render('flat'));
  });
});
