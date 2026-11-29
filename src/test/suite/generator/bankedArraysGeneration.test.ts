import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { TemplateLoader } from '../../../generator/TemplateLoader';
import { IpCoreScaffolder } from '../../../generator/IpCoreScaffolder';
import { normalizeIpCoreData, loadMemoryMaps } from '../../../generator/registerProcessor';
import { checkSelectorsForGeneration } from '../../../generator/validation/selectorDiagnostics';
import { hasVersionGateErrors } from '../../../services/versioning/versionGate';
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
const FIXTURES = path.join(repoRoot, 'src/test/fixtures/register-arrays');
const IP_YAML = path.join(FIXTURES, 'banked_regs.ip.yml');

describe('banked arrays in generation', () => {
  const logger = new Logger('test');
  let scaffolder: IpCoreScaffolder;
  let tmp: string;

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
    tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'ipcraft-banked-'));
  });

  afterEach(() => {
    fs.rmSync(tmp, { recursive: true, force: true });
  });

  /** The banked fixture with `edit` applied to its memory map (and `apiVersion`, when given). */
  function writeCore(edit: (mm: string) => string, apiVersion = "'1.4'"): string {
    const ip = fs
      .readFileSync(IP_YAML, 'utf8')
      .replace("apiVersion: '1.4'", `apiVersion: ${apiVersion}`);
    fs.writeFileSync(path.join(tmp, 'banked_regs.ip.yml'), ip);
    fs.writeFileSync(
      path.join(tmp, 'banked_regs.mm.yml'),
      edit(fs.readFileSync(path.join(FIXTURES, 'banked_regs.mm.yml'), 'utf8'))
    );
    return path.join(tmp, 'banked_regs.ip.yml');
  }

  async function issuesOf(ipPath: string, styles: Array<'flat' | 'indexed'> = ['flat']) {
    const ipCore = normalizeIpCoreData(
      (await import('js-yaml')).load(fs.readFileSync(ipPath, 'utf8')) as Record<string, unknown>
    );
    return checkSelectorsForGeneration(ipCore, await loadMemoryMaps(ipCore, ipPath), styles);
  }

  describe('the template context', () => {
    it('lists a banked array in register_arrays whatever the style, and its registers once in the flat list', async () => {
      const context = await scaffolder.buildTemplateContextPublic(IP_YAML);

      expect(context.register_array_style).toBe('flat');
      expect(context.register_arrays.map((a) => [a.name, a.selector])).toEqual([
        ['CH', { register: 'SEL', field: 'INDEX', width: 4 }],
        ['BK', { register: 'SEL', field: 'INDEX', width: 4 }],
        ['PGA', { register: 'PG', field: 'PAGE', width: 1 }],
      ]);
      const flatNames = context.registers.map((r) => r.name);
      expect(flatNames).toEqual(expect.arrayContaining(['CH_CFG', 'CH_EVT', 'BK', 'PGA']));
      expect(flatNames).toEqual(expect.arrayContaining(['DIRECT_0', 'DIRECT_1']));
      expect(flatNames).not.toContain('CH_0_CFG');
      expect(context.indexed.registers.map((r) => r.name)).toContain('DIRECT_0');
      expect(context.indexed.registers.find((r) => r.name === 'CH_CFG')?.array).toMatchObject({
        name: 'CH',
        member: 'CFG',
        count: 3,
        stride: 32,
        offset: 0x40,
      });
      expect(context.addr_map_size).toBe(0x144);
    });

    it('also renders the direct array with array types in indexed style', async () => {
      const context = await scaffolder.buildTemplateContextPublic(IP_YAML, 'indexed');
      expect(context.register_arrays.map((a) => a.name)).toEqual(['CH', 'BK', 'PGA', 'DIRECT']);
      expect(context.register_arrays[3].selector).toBeNull();
    });

    it('describes the selector of a banked array in memory_maps', async () => {
      const context = await scaffolder.buildTemplateContextPublic(IP_YAML);
      const registers = (context.memory_maps[0].address_blocks?.[0].registers ??
        []) as unknown as Array<{ name: string; selector?: string }>;
      expect(registers.find((r) => r.name === 'CH')?.selector).toBe('SEL.INDEX');
      expect(registers.find((r) => r.name === 'DIRECT')).not.toHaveProperty('selector');
    });
  });

  describe('the generated files', () => {
    async function generate(language: 'vhdl' | 'systemverilog', style: 'flat' | 'indexed') {
      const result = await scaffolder.generateAll(IP_YAML, '/unused', {
        targets: [],
        includeRegs: true,
        includeTestbench: true,
        hdlLanguage: language,
        registerArrayStyle: style,
        dryRun: true,
      });
      expect(result.success).toBe(true);
      return result.generatedContents ?? {};
    }

    it('renders a banked array with array types in flat style (VHDL)', async () => {
      const pkg = (await generate('vhdl', 'flat'))['rtl/banked_regs_pkg.vhd'];
      expect(pkg).toContain('CH is banked: one window of C_ARR_CH_STRIDE bytes');
      expect(pkg).toContain('selected by SEL.INDEX');
      expect(pkg).toContain('constant C_ARR_CH_END    : natural := 96;');
      expect(pkg).toContain('    ch : t_arr_ch_sw2hw_array;');
      expect(pkg).toContain('constant C_REG_DIRECT_0_ADDR');
      expect(pkg).not.toContain('C_ARR_DIRECT_');
    });

    it('renders a banked array with array types in flat style (SystemVerilog)', async () => {
      const files = await generate('systemverilog', 'flat');
      const pkg = files['rtl/banked_regs_pkg.sv'];
      const regs = files['rtl/banked_regs_regs.sv'];
      expect(pkg).toContain('localparam int C_ARR_CH_END    = 96;');
      expect(pkg).toContain('    arr_ch_sw2hw_t [C_ARR_CH_COUNT-1:0] ch;');
      expect(regs).toContain("(wr_addr == REG_CH_EVT_ADDR && regs.sel.index == 4'(k))");
      expect(regs).toContain('REG_CH_EVT_ADDR: rd_data_int <= rdw_ch_evt[v_rd_idx_ch];');
      expect(regs).toContain('v_rd_blocked = 1');
    });

    it('resets every instance of a hardware register of a banked array in core.sv', async () => {
      const ipPath = writeCore((mm) =>
        mm.replace(
          "bits: '[11:4]'\n          access: read-only",
          "bits: '[11:4]'\n          access: read-only\n          resetValue: 7"
        )
      );
      const result = await scaffolder.generateAll(ipPath, '/unused', {
        targets: [],
        includeRegs: true,
        includeTestbench: false,
        hdlLanguage: 'systemverilog',
        dryRun: true,
      });
      const core = result.generatedContents?.['rtl/banked_regs_core.sv'] ?? '';
      for (const instance of [0, 1, 2]) {
        expect(core).toContain(`regs_out.ch[${instance}].stat.level <= 8'd7;`);
      }
      expect(core).not.toContain('regs_out.ch[3]');
    });

    it('marks the registers of a banked array in the verification manifest and the cocotb model', async () => {
      const files = await generate('vhdl', 'flat');
      const manifest = JSON.parse(files['tb/verification_manifest.json']) as {
        registers: Array<{ name: string; offset: number; banked?: unknown }>;
      };
      expect(manifest.registers.filter((r) => r.name.startsWith('CH_')).map((r) => r.name)).toEqual(
        ['CH_CFG', 'CH_STAT', 'CH_EVT', 'CH_CMD']
      );
      expect(manifest.registers.find((r) => r.name === 'CH_CFG')?.banked).toEqual({
        array: 'CH',
        selector: 'SEL.INDEX',
        instances: 3,
        selectorOffset: 4,
        selectorBitOffset: 0,
        selectorBitWidth: 4,
      });
      expect(manifest.registers.find((r) => r.name === 'SEL')?.banked).toBeUndefined();
      expect(files['tb/register_model.py']).toContain(
        'self.registers = [reg for reg in manifest["registers"] if not reg.get("banked")]'
      );
      const test = Object.entries(files).find(([name]) => /^tb\/.*_test\.py$/.test(name))?.[1];
      expect(test).toContain('mapped = set(model.mapped_offsets)');
    });

    it('renders the select-then-access cocotb test and the per-instance model of a banked array', async () => {
      const files = await generate('vhdl', 'flat');
      const model = files['tb/register_model.py'];
      expect(model).toContain('class BankedArrays:');
      expect(model).toContain('RegisterModel(window)');
      const test = Object.entries(files).find(([name]) => /^tb\/.*_test\.py$/.test(name))?.[1];
      expect(test).toContain(
        'from register_model import BankedArrays, RegisterModel, load_manifest'
      );
      expect(test).toContain('async def test_banked_register_arrays(dut):');
      expect(test).toContain('    banked.reset()');
    });

    it('leaves the cocotb model unchanged for a core without a banked array', async () => {
      const plain = path.join(repoRoot, 'src/test/fixtures/register-arrays/array_regs.ip.yml');
      const result = await scaffolder.generateAll(plain, '/unused', {
        targets: [],
        includeRegs: true,
        includeTestbench: true,
        dryRun: true,
      });
      const files = result.generatedContents ?? {};
      expect(files['tb/register_model.py']).toContain(
        'self.registers = list(manifest["registers"])'
      );
      expect(files['tb/register_model.py']).not.toContain('mapped_offsets');
      const test = Object.entries(files).find(([name]) => /^tb\/.*_test\.py$/.test(name))?.[1];
      expect(test).toContain('mapped = {reg["offset"] for reg in model.registers}');
      expect(files['tb/register_model.py']).not.toContain('BankedArrays');
      expect(test).not.toContain('banked');
      expect(files['tb/verification_manifest.json']).not.toContain('"banked"');
    });
  });

  describe('checkSelectorsForGeneration', () => {
    it('reports nothing for a valid banked design', async () => {
      expect(await issuesOf(writeCore((mm) => mm))).toEqual([]);
    });

    it('9. needs apiVersion 1.4 and tells how to migrate', async () => {
      const issues = await issuesOf(writeCore((mm) => mm, "'1.3'"));
      expect(issues.map((issue) => issue.code)).toEqual(['selector.formatVersion']);
      expect(issues[0]).toMatchObject({ severity: 'error', source: 'references' });
      expect(issues[0].message).toContain("apiVersion '1.4'");
      expect(issues[0].message).toContain('Migrate .ip.yml / .mm.yml to Latest Format');
    });

    it('9. accepts a core that declares a newer or the same format', async () => {
      expect(await issuesOf(writeCore((mm) => mm, "'1.4'"))).toEqual([]);
    });

    it('9. does not ask for 1.4 when no map uses selector', async () => {
      const issues = await issuesOf(
        writeCore((mm) => mm.replace(/^ {6}selector: .*\n/gm, ''), "'1.3'")
      );
      expect(issues).toEqual([]);
    });

    it('passes the shared selector rules through with the path of the register', async () => {
      const issues = await issuesOf(
        writeCore((mm) => mm.replace(/selector: SEL\.INDEX/g, 'selector: SEL.MODEX'))
      );
      expect(issues.map((issue) => issue.code)).toEqual(['selector.field', 'selector.field']);
      expect(issues[0].path.slice(0, 4)).toEqual(['CSR_MAP', 'addressBlocks', 0, 'registers']);
      expect(issues[0].message).toContain('no field MODEX');
    });

    it('10. fails a banked array whose window holds another register, with no silent unroll', async () => {
      const issues = await issuesOf(
        writeCore((mm) =>
          mm.replace(
            '    - name: BK\n',
            '    - name: STRAY\n      offset: 0x48\n      fields:\n      - { name: V, bits: "[7:0]", access: read-write }\n    - name: BK\n'
          )
        )
      );
      expect(issues.map((issue) => issue.code)).toEqual(['selector.notIndexable']);
      expect(issues[0].message).toContain('banked array CH cannot be generated');
      expect(issues[0].message).toContain('its address range holds another register');
    });

    it('10. fails a banked array whose generated names clash', async () => {
      const issues = await issuesOf(
        writeCore((mm) =>
          mm.replace(
            '    - name: BK\n',
            '    - name: CH_CFG\n      offset: 0x200\n      fields:\n      - { name: V, bits: "[7:0]", access: read-write }\n    - name: BK\n'
          )
        )
      );
      expect(issues.map((issue) => issue.code)).toEqual(['selector.notIndexable']);
      expect(issues[0].message).toContain('names generated for it clash');
    });

    it('does not report an unresolvable selector twice', async () => {
      const issues = await issuesOf(
        writeCore((mm) => mm.replace(/selector: SEL\.INDEX/g, 'selector: GONE.INDEX'))
      );
      expect(issues.every((issue) => issue.code === 'selector.register')).toBe(true);
    });
  });

  describe('a banked array that is indexable in one style only', () => {
    /**
     * X is a direct array whose indexed names (x, x_array, ...) clash with the banked X_ARRAY, but
     * only in indexed style; in flat style X stays unrolled as X_0 and X_1.
     */
    const CLASH_MM = `- name: CSR_MAP
  addressBlocks:
    - name: BLK
      baseAddress: 0
      registers:
        - name: SEL
          offset: 0
          fields:
            - { name: IDX, bits: '[1:0]', access: read-write }
        - name: X
          offset: 0x10
          count: 2
          stride: 4
          fields:
            - { name: V, bits: '[7:0]', access: read-write }
        - name: X_ARRAY
          offset: 0x20
          count: 4
          stride: 4
          selector: SEL.IDX
          fields:
            - { name: V, bits: '[7:0]', access: read-write }
`;
    const generate = (ipPath: string, style: 'flat' | 'indexed') =>
      scaffolder.generateAll(ipPath, '/unused', {
        targets: [],
        includeRegs: true,
        includeTestbench: false,
        dryRun: true,
        registerArrayStyle: style,
      });

    it('10. fails indexed generation, with no scalar X_ARRAY at the window', async () => {
      const result = await generate(
        writeCore(() => CLASH_MM),
        'indexed'
      );
      expect(result.success).toBe(false);
      expect(result.issues?.map((issue) => issue.code)).toEqual(['selector.notIndexable']);
      expect(result.issues?.[0].message).toContain('banked array X_ARRAY cannot be generated');
      expect(result.issues?.[0].message).toContain('indexed');
    });

    it('10. still generates it in flat style', async () => {
      const result = await generate(
        writeCore(() => CLASH_MM),
        'flat'
      );
      expect(result.success).toBe(true);
    });

    it('10. never builds a context that would unroll it', async () => {
      const ipPath = writeCore(() => CLASH_MM);
      await expect(scaffolder.buildTemplateContextPublic(ipPath, 'indexed')).rejects.toThrow(
        'Banked array X_ARRAY cannot be generated in the indexed register array style'
      );
      await expect(scaffolder.buildTemplateContextPublic(ipPath, 'flat')).resolves.toBeDefined();
    });

    it('10. reports the style that the check runs for', async () => {
      const ipPath = writeCore(() => CLASH_MM);
      const codesFor = async (styles: Array<'flat' | 'indexed'>) =>
        (await issuesOf(ipPath, styles)).map((issue) => issue.code);
      expect(await codesFor(['flat'])).toEqual([]);
      expect(await codesFor(['indexed'])).toEqual(['selector.notIndexable']);
      expect(await codesFor(['flat', 'indexed'])).toEqual(['selector.notIndexable']);
    });

    it('10. makes the release gate fail, whichever style the core is generated in', async () => {
      const ipPath = writeCore(() => CLASH_MM);
      expect(await hasVersionGateErrors(fs.readFileSync(ipPath, 'utf8'), ipPath)).toBe(true);
    });
  });

  describe('generateAll', () => {
    it('fails with the issues of a banked array that cannot be generated', async () => {
      const result = await scaffolder.generateAll(
        writeCore((mm) => mm, "'1.3'"),
        '/unused',
        { targets: [], includeRegs: true, includeTestbench: false, dryRun: true }
      );
      expect(result.success).toBe(false);
      expect(result.error).toBe('Generation blocked by register selector errors.');
      expect(result.issues?.map((issue) => issue.code)).toEqual(['selector.formatVersion']);
    });

    it('also fails a selector that violates a rule', async () => {
      const result = await scaffolder.generateAll(
        writeCore((mm) =>
          mm.replace(
            "bits: '[3:0]'\n        access: read-write\n      - name: MODE",
            "bits: '[0:0]'\n        access: read-write\n      - name: MODE"
          )
        ),
        '/unused',
        { targets: [], includeRegs: true, includeTestbench: false, dryRun: true }
      );
      expect(result.success).toBe(false);
      expect(result.issues?.map((issue) => issue.code)).toContain('selector.width');
    });
  });

  describe('the release gate', () => {
    it('counts a selector error like a $version error', async () => {
      const ipPath = writeCore((mm) => mm, "'1.3'");
      const text = fs.readFileSync(ipPath, 'utf8');
      expect(await hasVersionGateErrors(text, ipPath)).toBe(true);
    });

    it('lets a valid banked design through', async () => {
      const ipPath = writeCore((mm) => mm);
      expect(await hasVersionGateErrors(fs.readFileSync(ipPath, 'utf8'), ipPath)).toBe(false);
    });
  });
});
