/* eslint-disable */
import * as path from 'path';
import * as fs from 'fs/promises';
import * as fs2 from 'fs';
import * as os from 'os';
import * as yaml from 'js-yaml';
import * as vscode from 'vscode';
import { IpCoreScaffolder, collectRtlAbsPaths } from '../../../generator/IpCoreScaffolder';
import { TemplateLoader } from '../../../generator/TemplateLoader';
import { Logger } from '../../../utils/Logger';
import { BusLibraryService } from '../../../services/BusLibraryService';
import { devResourceRoots } from '../../../services/ResourceRoots';
import { reindentSource, shouldReindentSource } from '../../../generator/reindent';

// Mock Logger
jest.mock('../../../utils/Logger', () => {
  return {
    Logger: jest.fn().mockImplementation(() => ({
      info: jest.fn(),
      error: jest.fn(),
      warn: jest.fn(),
      debug: jest.fn(),
    })),
  };
});

// Mock BusLibraryService
jest.mock('../../../services/BusLibraryService', () => {
  const { normalizeBusLibrary } = jest.requireActual('../../../shared/busContracts');
  const builtin = {
    sources: [
      {
        sourceFile: '/builtin/axi4l.yml',
        sourceKind: 'builtin',
        definitions: {
          AXI4L: {
            busType: {
              vendor: 'ipcraft',
              library: 'busif',
              name: 'axi4_lite',
              version: '1.0',
            },
            ports: [{ name: 'AWADDR', presence: 'required' }],
          },
        },
      },
    ],
    diagnostics: [],
  };
  return {
    BusLibraryService: jest.fn().mockImplementation(() => ({
      loadDefaultSources: jest.fn().mockResolvedValue(builtin),
      loadFromUserPaths: jest.fn().mockResolvedValue({ sources: [], diagnostics: [] }),
      loadFromDirectories: jest.fn().mockResolvedValue({ sources: [], diagnostics: [] }),
      loadRecord: jest.fn((definitions, sourceFile, sourceKind) => ({
        sources: [{ definitions, sourceFile, sourceKind }],
        diagnostics: [],
      })),
      loadWorkspaceScan: jest.fn((scan) => ({
        sources: [
          {
            definitions: scan.library,
            sourceFile: 'workspace://discovered',
            sourceKind: 'workspace',
          },
        ],
        diagnostics: [],
      })),
      normalizeSources: jest.fn((...loads) =>
        normalizeBusLibrary(loads.flatMap((load: { sources: unknown[] }) => load.sources))
      ),
      clearCache: jest.fn(),
    })),
  };
});

function createBusLibraryServiceMock(
  defaultDefinitions: Record<string, unknown> = {},
  directoryDefinitions: Record<string, unknown> = {},
  loadFromUserPaths = jest.fn().mockResolvedValue({ sources: [], diagnostics: [] })
) {
  const { normalizeBusLibrary } = jest.requireActual('../../../shared/busContracts');
  const asLoad = (
    definitions: Record<string, unknown>,
    sourceKind: string,
    sourceFile: string
  ) => ({
    sources: Object.keys(definitions).length > 0 ? [{ definitions, sourceKind, sourceFile }] : [],
    diagnostics: [],
  });
  return {
    loadDefaultSources: jest
      .fn()
      .mockResolvedValue(asLoad(defaultDefinitions, 'builtin', '/builtin/test.yml')),
    loadFromDirectories: jest
      .fn()
      .mockResolvedValue(asLoad(directoryDefinitions, 'ipLocal', '/ip/custom.yml')),
    loadFromUserPaths,
    loadRecord: jest.fn((definitions, sourceFile, sourceKind) =>
      asLoad(definitions, sourceKind, sourceFile)
    ),
    loadWorkspaceScan: jest.fn((scan: { library: Record<string, unknown> }) =>
      asLoad(scan.library, 'workspace', 'workspace://discovered')
    ),
    normalizeSources: jest.fn((...loads) =>
      normalizeBusLibrary(loads.flatMap((load: { sources: unknown[] }) => load.sources))
    ),
    clearCache: jest.fn(),
  };
}

function builtinBusSources() {
  const dir = path.resolve(__dirname, '../../../../ipcraft-spec/bus_definitions');
  return fs2
    .readdirSync(dir)
    .filter((name) => name.endsWith('.yml'))
    .sort()
    .map((name) => ({
      sourceFile: path.join(dir, name),
      sourceKind: 'builtin',
      definitions: yaml.load(fs2.readFileSync(path.join(dir, name), 'utf8')),
    }));
}

// Mock fs/promises for writing, but keep readFile for fixtures
jest.mock('fs/promises', () => {
  const actual = jest.requireActual('fs/promises');
  return {
    ...actual,
    mkdir: jest.fn().mockResolvedValue(undefined),
    writeFile: jest.fn().mockResolvedValue(undefined),
  };
});

// Mock the Vivado interface cache lookup used by ensureBusDefinitions().
const mockVivadoPathExists = jest.fn().mockResolvedValue(false);
const mockGetVivadoInterfaceCacheDir = jest.fn(
  (version?: string) => `/fake/vivado/${version ?? 'legacy'}/bus_definitions`
);
jest.mock('../../../services/VivadoInterfaceScanner', () => ({
  getVivadoInterfaceCacheDir: (version?: string) => mockGetVivadoInterfaceCacheDir(version),
  pathExists: (p: string) => mockVivadoPathExists(p),
}));

// Mock WorkspaceBusDefinitionScanner used by ensureBusDefinitions().
const mockWorkspaceScan = jest.fn().mockResolvedValue({ library: {}, files: [], count: 0 });
jest.mock('../../../services/WorkspaceBusDefinitionScanner', () => ({
  getWorkspaceBusDefinitionScanner: () => ({ scan: mockWorkspaceScan }),
}));

/** Path of a written file with "/", as the assertions spell it on every system. */
const posix = (file: unknown): string => String(file).split(path.sep).join('/');

describe('IpCoreScaffolder', () => {
  let scaffolder: any;
  const logger = new Logger('test');
  const templatesPath = path.resolve(__dirname, '../../../generator/templates');
  const loader = new TemplateLoader(logger, templatesPath);

  const repoRoot = path.resolve(__dirname, '../../../..');
  const resourceRoots = devResourceRoots(repoRoot);

  beforeEach(() => {
    // resetMocks: true in jest.config resets all mock implementations before each test.
    // Re-apply the BusLibraryService mock implementation before constructing the scaffolder.
    (BusLibraryService as jest.Mock).mockImplementation(() => ({
      loadDefaultSources: jest.fn().mockResolvedValue({
        sources: builtinBusSources(),
        diagnostics: [],
      }),
      loadFromUserPaths: jest.fn().mockResolvedValue({ sources: [], diagnostics: [] }),
      loadFromDirectories: jest.fn().mockResolvedValue({ sources: [], diagnostics: [] }),
      loadRecord: jest.fn((definitions, sourceFile, sourceKind) => ({
        sources: [{ definitions, sourceFile, sourceKind }],
        diagnostics: [],
      })),
      normalizeSources: jest.fn((...loads) => {
        const { normalizeBusLibrary } = jest.requireActual('../../../shared/busContracts');
        return normalizeBusLibrary(loads.flatMap((load: { sources: unknown[] }) => load.sources));
      }),
      clearCache: jest.fn(),
    }));
    mockVivadoPathExists.mockResolvedValue(false);
    mockGetVivadoInterfaceCacheDir.mockImplementation(
      (version?: string) => `/fake/vivado/${version ?? 'legacy'}/bus_definitions`
    );
    (vscode.Uri.file as jest.Mock).mockImplementation((filePath: string) => ({
      fsPath: filePath,
      toString: () => filePath,
    }));
    mockWorkspaceScan.mockResolvedValue({ library: {}, files: [], count: 0 });
    scaffolder = new IpCoreScaffolder(logger, loader, resourceRoots);
    jest.clearAllMocks();
  });

  it('propagates a 64-bit memory-mapped contract width into register packages', async () => {
    const sourceText = [
      'vlnv:',
      '  vendor: acme',
      '  library: ip',
      '  name: wide_regs',
      "  version: '1.0'",
      'clocks: [{ name: clk, direction: in }]',
      'resets: [{ name: rst, direction: in, polarity: activeHigh }]',
      'busInterfaces:',
      '  - name: s_axi',
      '    type: AXI4L',
      '    mode: slave',
      '    physicalPrefix: s_axi_',
      '    portWidthOverrides:',
      '      WDATA: 64',
      '      RDATA: 64',
      '',
    ].join('\n');

    const result = await scaffolder.generateAll('/tmp/wide_regs.ip.yml', '/tmp/wide-regs', {
      sourceText,
      scaffoldPack: 'builtin-ipcraft',
      includeRegs: true,
      dryRun: true,
    });

    expect(result.success).toBe(true);
    const pkg = Object.entries(result.generatedContents ?? {}).find(([name]) =>
      name.endsWith('_pkg.vhd')
    )?.[1];
    expect(pkg).toContain('constant C_DATA_WIDTH : natural := 64;');
  });

  it('applies configured indentation only to generated source file types', async () => {
    const inputPath = path.resolve(__dirname, '../../fixtures/sample-ipcore.yml');
    const commonOptions = {
      includeRegs: true,
      includeTestbench: true,
      includeDocs: true,
      targets: ['vivado', 'quartus'],
      scaffoldPack: 'builtin-ipcraft',
      dryRun: true,
    };

    const defaultResult = await scaffolder.generateAll(inputPath, '/tmp/default-indent', {
      ...commonOptions,
      indentStyle: 'spaces',
      indentSize: 2,
    });
    const customResult = await scaffolder.generateAll(inputPath, '/tmp/custom-indent', {
      ...commonOptions,
      indentStyle: 'tab',
      indentSize: 8,
    });

    expect(defaultResult.success).toBe(true);
    expect(customResult.success).toBe(true);

    for (const [relativePath, defaultContent] of Object.entries(
      defaultResult.generatedContents as Record<string, string>
    )) {
      const customContent = customResult.generatedContents[relativePath];
      expect(customContent).toBe(
        shouldReindentSource(relativePath) ? reindentSource(defaultContent, '\t') : defaultContent
      );
    }

    expect(customResult.generatedContents['docs/sample_core_datasheet.md']).toBe(
      defaultResult.generatedContents['docs/sample_core_datasheet.md']
    );
    expect(customResult.generatedContents['tb/sample_core_test.py']).toBe(
      defaultResult.generatedContents['tb/sample_core_test.py']
    );
  });

  describe('pack indentation defaults (issue #160)', () => {
    const inputPath = path.resolve(__dirname, '../../fixtures/sample-ipcore.yml');
    // Same template + entity_name the pack's rule renders inside generateAll (rtlCtx sets
    // entity_name from the IP core's vlnv.name; architecture_name is never set, so it's blank).
    const baselineContent = loader.render('architecture.vhdl.j2', { entity_name: 'sample_core' });
    const packDirs: string[] = [];

    function writeIndentPack(extra = ''): string {
      const packDir = fs2.mkdtempSync(path.join(os.tmpdir(), 'ipcraft-indent-pack-'));
      fs2.writeFileSync(
        path.join(packDir, 'scaffold.yml'),
        [
          'name: "indent-test-pack"',
          'files:',
          '  - source: "architecture.vhdl.j2"',
          '    target: "rtl/example.vhd"',
          extra,
        ].join('\n')
      );
      packDirs.push(packDir);
      return packDir;
    }

    afterEach(() => {
      while (packDirs.length > 0) {
        fs2.rmSync(packDirs.pop() as string, { recursive: true, force: true });
      }
    });

    it('applies the pack default when nothing else sets indentation', async () => {
      const packDir = writeIndentPack('generation:\n  indentation:\n    style: tab\n');
      const result = await scaffolder.generateAll(inputPath, '/tmp/pack-indent-only', {
        scaffoldPack: packDir,
        dryRun: true,
        targets: [],
        includeTestbench: false,
        includeDocs: false,
      });

      expect(result.success).toBe(true);
      expect(result.generatedContents['rtl/example.vhd']).toBe(
        reindentSource(baselineContent, '\t')
      );
    });

    it('lets an explicit run override beat the pack default', async () => {
      const packDir = writeIndentPack('generation:\n  indentation:\n    style: tab\n');
      const result = await scaffolder.generateAll(inputPath, '/tmp/pack-indent-explicit', {
        scaffoldPack: packDir,
        dryRun: true,
        targets: [],
        includeTestbench: false,
        includeDocs: false,
        indentStyle: 'spaces',
      });

      expect(result.success).toBe(true);
      expect(result.generatedContents['rtl/example.vhd']).toBe(baselineContent);
    });

    it('combines a workspace-sourced style with a pack-sourced size (independent per-field resolution)', async () => {
      // Pack declares only `size`; workspace declares only `style`. Neither source fully
      // determines the resolved indentation on its own — each field must be resolved from
      // whichever tier declares it (issue #160 acceptance criteria).
      const packDir = writeIndentPack('generation:\n  indentation:\n    size: 4\n');
      const result = await scaffolder.generateAll(inputPath, '/tmp/pack-indent-cross-tier', {
        scaffoldPack: packDir,
        dryRun: true,
        targets: [],
        includeTestbench: false,
        includeDocs: false,
        workspaceIndentation: { style: 'spaces' },
      });

      expect(result.success).toBe(true);
      // Style 'spaces' comes from workspace (pack doesn't declare it); size 4 comes from the
      // pack (workspace doesn't declare it).
      expect(result.generatedContents['rtl/example.vhd']).toBe(
        reindentSource(baselineContent, '    ')
      );
    });

    it('produces byte-for-byte unchanged output when the pack omits generation entirely', async () => {
      const packDir = writeIndentPack();
      const result = await scaffolder.generateAll(inputPath, '/tmp/pack-indent-none', {
        scaffoldPack: packDir,
        dryRun: true,
        targets: [],
        includeTestbench: false,
        includeDocs: false,
      });

      expect(result.success).toBe(true);
      expect(result.generatedContents['rtl/example.vhd']).toBe(baselineContent);
    });
  });

  it('generates a full project structure (builtin-ipcraft)', async () => {
    const inputPath = path.resolve(__dirname, '../../fixtures/sample-ipcore.yml');
    const outputDir = '/tmp/test-output';

    const result = await scaffolder.generateAll(inputPath, outputDir, {
      includeRegs: true,
      includeTestbench: true,
      targets: ['vivado', 'quartus'],
      scaffoldPack: 'builtin-ipcraft',
    });

    expect(result.success).toBe(true);
    expect(result.count).toBeGreaterThan(5);

    // Verify specific files were "written"
    const writtenFiles = (fs.writeFile as unknown as jest.Mock).mock.calls.map((call) =>
      posix(call[0])
    );
    expect(writtenFiles.some((f) => f.includes('rtl/sample_core.vhd'))).toBe(true);
    expect(writtenFiles.some((f) => f.includes('rtl/sample_core_regs.vhd'))).toBe(true);
    expect(writtenFiles.some((f) => f.includes('tb/Makefile'))).toBe(true);
    expect(writtenFiles.some((f) => f.includes('altera/sample_core_hw.tcl'))).toBe(true);
    expect(writtenFiles.some((f) => f.includes('xilinx/component.xml'))).toBe(true);

    // Verify content of one file
    const vhdlContent = (fs.writeFile as unknown as jest.Mock).mock.calls.find((call) =>
      posix(call[0]).includes('rtl/sample_core.vhd')
    )?.[1];
    expect(vhdlContent).toContain('entity sample_core is');

    // Verify altera hw.tcl maps bus interface types correctly (not 'unknown')
    const tclContent = (fs.writeFile as unknown as jest.Mock).mock.calls.find((call) =>
      posix(call[0]).includes('altera/sample_core_hw.tcl')
    )?.[1];
    expect(tclContent).toContain('add_interface S_AXI axi4lite');
    expect(tclContent).not.toContain('add_interface S_AXI unknown');
    expect(tclContent).toContain(
      'set_parameter_property DATA_WIDTH DESCRIPTION "Width of the data bus"'
    );
    expect(tclContent).toContain('set_parameter_property ADDR_WIDTH ALLOWED_RANGES 16:64');
    expect(tclContent).toContain('set_parameter_property DATA_WIDTH ALLOWED_RANGES { 8 16 32 64 }');
    const topLevelFilesetEntry =
      'add_fileset_file sample_core.vhd VHDL PATH ../rtl/sample_core.vhd TOP_LEVEL_FILE';
    expect(tclContent.match(new RegExp(topLevelFilesetEntry, 'g'))).toHaveLength(2);
    expect(tclContent).not.toContain('PATH [file join ..');

    // Verify Vivado component.xml contains parameter description and choices
    const xmlContent = (fs.writeFile as unknown as jest.Mock).mock.calls.find((call) =>
      posix(call[0]).includes('xilinx/component.xml')
    )?.[1];
    expect(xmlContent).toContain('<spirit:description>Width of the data bus</spirit:description>');
    expect(xmlContent).toContain('spirit:choiceRef="choice_DATA_WIDTH"');
    expect(xmlContent).toContain('<spirit:name>choice_DATA_WIDTH</spirit:name>');
    expect(xmlContent).toContain('<spirit:enumeration>32</spirit:enumeration>');

    // Vivado xGUI: parameter descriptions surface as customize-dialog tooltips
    const xguiContent = (fs.writeFile as unknown as jest.Mock).mock.calls.find((call) =>
      posix(call[0]).includes('xilinx/xgui/sample_core_v1_0_0.tcl')
    )?.[1];
    expect(xguiContent).toContain(
      'set DATA_WIDTH [ipgui::add_param $IPINST -name "DATA_WIDTH" -parent ${Page_Page_0}]'
    );
    expect(xguiContent).toContain('set_property tooltip {Width of the data bus} ${DATA_WIDTH}');
    expect(xguiContent).toContain('set_property tooltip {Vendor identifier} ${VENDOR_ID}');
    // Parameters without a description are added without a tooltip line
    expect(xguiContent).toContain('ipgui::add_param $IPINST -name "ADDR_WIDTH"');
    expect(xguiContent).not.toMatch(/set_property tooltip .* \$\{ADDR_WIDTH\}/);

    // String generics: VHDL must use quoted string literals
    expect(vhdlContent).toContain('VENDOR_ID : string := "ACME"');
    expect(vhdlContent).toContain('DEVICE_TAG : string := ""');

    // Integer generics with min/max must include VHDL range constraint (issue #55)
    expect(vhdlContent).toContain('ADDR_WIDTH : integer range 16 to 64 := 32');
    // Integer generics without min/max must not have a range clause
    expect(vhdlContent).toContain('DATA_WIDTH : integer := 32');

    // String generics: component.xml must use raw (unquoted) values
    expect(xmlContent).toContain('spirit:format="string"');
    const vendorIdValueMatch = xmlContent?.match(
      /PARAM_VALUE\.VENDOR_ID[^>]*>([^<]*)<\/spirit:value>/
    );
    expect(vendorIdValueMatch?.[1]).toBe('ACME');

    // String generics: Altera hw.tcl must use quoted string literals (valid TCL)
    expect(tclContent).toContain('add_parameter VENDOR_ID STRING "ACME"');
    expect(tclContent).toContain('add_parameter DEVICE_TAG STRING ""');
  });

  it('generates a single minimal stub by default (builtin-minimal)', async () => {
    const inputPath = path.resolve(__dirname, '../../fixtures/sample-ipcore.yml');
    const outputDir = '/tmp/test-minimal-output';

    const result = await scaffolder.generateAll(inputPath, outputDir, {
      includeRegs: true,
      includeTestbench: true,
      targets: ['vivado', 'quartus'],
      // builtin-minimal is the default
    });

    expect(result.success).toBe(true);

    const writtenFiles = (fs.writeFile as unknown as jest.Mock).mock.calls.map((call) =>
      posix(call[0])
    );

    // Only the single top-level stub should be present — no sub-module files
    expect(writtenFiles.some((f: string) => f.includes('rtl/sample_core.vhd'))).toBe(true);
    expect(writtenFiles.some((f: string) => f.includes('rtl/sample_core_pkg.vhd'))).toBe(false);
    expect(writtenFiles.some((f: string) => f.includes('rtl/sample_core_regs.vhd'))).toBe(false);
    expect(writtenFiles.some((f: string) => f.includes('rtl/sample_core_core.vhd'))).toBe(false);

    // A basic testbench is still generated, without MM semantic artifacts.
    expect(writtenFiles.some((f: string) => f.includes('tb/Makefile'))).toBe(true);
    expect(writtenFiles.some((f: string) => f.includes('tb/mm_loader.py'))).toBe(false);

    // EDA packaging still generated, referencing the single stub file
    expect(writtenFiles.some((f: string) => f.includes('altera/sample_core_hw.tcl'))).toBe(true);
    expect(writtenFiles.some((f: string) => f.includes('xilinx/component.xml'))).toBe(true);

    // The stub has an empty architecture (no submodule instantiations)
    const vhdlContent = (fs.writeFile as unknown as jest.Mock).mock.calls.find((call: string[]) =>
      posix(call[0]).includes('rtl/sample_core.vhd')
    )?.[1] as string;
    expect(vhdlContent).toContain('entity sample_core is');
    expect(vhdlContent).not.toContain('u_core');
    expect(vhdlContent).not.toContain('use work.sample_core_pkg.all');
  });

  it('emits secondary clocks/resets across VHDL, SystemVerilog, and Quartus hw.tcl', async () => {
    const inputPath = path.resolve(__dirname, '../../fixtures/multiclock-ipcore.yml');
    const writeMock = fs.writeFile as unknown as jest.Mock;
    const findContent = (needle: string): string =>
      writeMock.mock.calls.find((call) => posix(call[0]).includes(needle))?.[1] as string;

    // VHDL + Quartus hw.tcl
    const vhdlResult = await scaffolder.generateAll(inputPath, '/tmp/test-mc-vhdl', {
      includeTestbench: false,
      targets: ['quartus'],
      scaffoldPack: 'builtin-minimal',
    });
    expect(vhdlResult.success).toBe(true);
    const vhdl = findContent('rtl/mc_core.vhd');
    expect(vhdl).toContain('ddr_clk : in std_logic');
    expect(vhdl).toContain('ddr_rst_n : in std_logic');
    const tcl = findContent('altera/mc_core_hw.tcl');
    expect(tcl).toContain('add_interface ddr_clk clock end');
    expect(tcl).toContain('add_interface ddr_rst_n reset end');

    // SystemVerilog
    writeMock.mockClear();
    const svResult = await scaffolder.generateAll(inputPath, '/tmp/test-mc-sv', {
      includeTestbench: false,
      targets: [],
      scaffoldPack: 'builtin-minimal',
      hdlLanguage: 'systemverilog',
    });
    expect(svResult.success).toBe(true);
    const sv = findContent('rtl/mc_core.sv');
    expect(sv).toMatch(/input\s+logic\s+ddr_clk/);
    expect(sv).toMatch(/input\s+logic\s+ddr_rst_n/);
  });

  it('names the primary Quartus clock/reset interfaces after their ports to avoid name collisions', async () => {
    const inputPath = path.resolve(__dirname, '../../fixtures/clockcollision-ipcore.yml');
    const writeMock = fs.writeFile as unknown as jest.Mock;
    const findContent = (needle: string): string =>
      writeMock.mock.calls.find((call) => posix(call[0]).includes(needle))?.[1] as string;

    const result = await scaffolder.generateAll(inputPath, '/tmp/test-col', {
      includeTestbench: false,
      targets: ['quartus'],
      scaffoldPack: 'builtin-minimal',
    });
    expect(result.success).toBe(true);
    const tcl = findContent('altera/col_core_hw.tcl');

    // Primary clock/reset interfaces are named after their ports, so a secondary
    // clock/reset literally named "clk"/"reset" does not collide with them.
    expect(tcl).toContain('add_interface s_axi_aclk clock end');
    expect(tcl).toContain('add_interface clk clock end');
    expect(tcl).toContain('add_interface s_axi_aresetn reset end');
    expect(tcl).toContain('add_interface reset reset end');
    // Exactly one clock interface declaration per clock (no duplicate "clk").
    expect((tcl.match(/^add_interface clk clock end$/gm) ?? []).length).toBe(1);
    expect(tcl).toContain('associatedClock s_axi_aclk');
  });

  it('emits interrupt ports and their Altera associations', async () => {
    const inputPath = path.resolve(__dirname, '../../fixtures/interrupt-ipcore.yml');
    const writeMock = fs.writeFile as unknown as jest.Mock;
    const findContent = (needle: string): string =>
      writeMock.mock.calls.find((call) => posix(call[0]).includes(needle))?.[1] as string;

    const vhdlResult = await scaffolder.generateAll(inputPath, '/tmp/test-irq-vhdl', {
      includeTestbench: false,
      targets: [],
      scaffoldPack: 'builtin-ipcraft',
    });
    expect(vhdlResult.success).toBe(true);
    const vhdl = findContent('rtl/irq_core.vhd');
    expect(vhdl).toContain('-- Interrupts');
    expect(vhdl).toContain('irq : out std_logic');
    expect(vhdl).toContain('irq => irq');
    const vhdlCore = findContent('rtl/irq_core_core.vhd');
    expect(vhdlCore).toContain('-- Interrupts');
    expect(vhdlCore).toContain('irq : out std_logic');

    writeMock.mockClear();
    const svResult = await scaffolder.generateAll(inputPath, '/tmp/test-irq-sv', {
      includeTestbench: false,
      targets: [],
      scaffoldPack: 'builtin-ipcraft',
      hdlLanguage: 'systemverilog',
    });
    expect(svResult.success).toBe(true);
    const sv = findContent('rtl/irq_core.sv');
    expect(sv).toContain('// Interrupts');
    expect(sv).toMatch(/output\s+logic\s+irq/);
    expect(sv).toContain('.irq(irq)');
    const svCore = findContent('rtl/irq_core_core.sv');
    expect(svCore).toContain('// Interrupts');
    expect(svCore).toMatch(/output\s+logic\s+irq/);

    writeMock.mockClear();
    const quartusResult = await scaffolder.generateAll(inputPath, '/tmp/test-irq-quartus', {
      includeTestbench: false,
      targets: ['quartus'],
      scaffoldPack: 'builtin-minimal',
    });
    expect(quartusResult.success).toBe(true);
    const tcl = findContent('altera/irq_core_hw.tcl');
    expect(tcl).toContain('set_interface_property irq associatedAddressablePoint S_AXI');
    expect(tcl).toContain('set_interface_property irq associatedClock clk');
  });

  it('expands a clog2 port width across VHDL, SystemVerilog, Tcl, and IP-XACT', async () => {
    const inputPath = path.resolve(__dirname, '../../fixtures/clog2-ipcore.yml');
    const writeMock = fs.writeFile as unknown as jest.Mock;
    const findContent = (needle: string): string =>
      writeMock.mock.calls.find((call) => posix(call[0]).includes(needle))?.[1] as string;

    // VHDL run — also emits the vendor Tcl and IP-XACT packaging.
    const vhdlResult = await scaffolder.generateAll(inputPath, '/tmp/test-clog2-vhdl', {
      includeRegs: false,
      includeTestbench: false,
      targets: ['vivado', 'quartus'],
      scaffoldPack: 'builtin-ipcraft',
    });
    expect(vhdlResult.success).toBe(true);

    // VHDL: math_real expansion in the entity port, plus the conditional context clause.
    const vhdl = findContent('rtl/clog2_fifo.vhd');
    expect(vhdl).toContain('use ieee.math_real.all;');
    expect(vhdl).toContain('(integer(ceil(log2(real(FIFO_DEPTH)))))-1 downto 0');

    // Altera Tcl elaborate proc: natural-log clog2 expansion with get_parameter_value.
    const tcl = findContent('altera/clog2_fifo_hw.tcl');
    expect(tcl).toContain('int(ceil(log([get_parameter_value FIFO_DEPTH])/log(2)))');

    // Vivado IP-XACT: XPATH ceiling(log(2, ...)) dependency.
    const xml = findContent('xilinx/component.xml');
    expect(xml).toContain(
      'ceiling(log(2, spirit:decode(id(&apos;MODELPARAM_VALUE.FIFO_DEPTH&apos;))))'
    );

    // SystemVerilog run — $clog2 built-in.
    writeMock.mockClear();
    const svResult = await scaffolder.generateAll(inputPath, '/tmp/test-clog2-sv', {
      includeRegs: false,
      includeTestbench: false,
      targets: [],
      scaffoldPack: 'builtin-ipcraft',
      hdlLanguage: 'systemverilog',
    });
    expect(svResult.success).toBe(true);
    const sv = findContent('rtl/clog2_fifo.sv');
    expect(sv).toContain('($clog2(FIFO_DEPTH))-1:0');
  });

  it('honors the testbench engine option in the scaffolded Makefile', async () => {
    // Scaffold bundles the testbench; the simulator (engine) chosen in settings
    // must reach the generated Makefile, not silently fall back to the default.
    const inputPath = path.resolve(__dirname, '../../fixtures/sample-ipcore.yml');
    const outputDir = '/tmp/test-engine-output';

    const result = await scaffolder.generateAll(inputPath, outputDir, {
      includeRegs: true,
      includeTestbench: true,
      framework: 'cocotb',
      engine: 'questa',
      targets: [],
    });

    expect(result.success).toBe(true);

    const makefile = (fs.writeFile as unknown as jest.Mock).mock.calls.find((call: string[]) =>
      posix(call[0]).includes('tb/Makefile')
    )?.[1] as string;
    expect(makefile).toContain('SIM ?= questa');
    expect(makefile).not.toContain('SIM ?= ghdl');
  });

  it('uses the active scaffold pack to override built-in CocoTB and vendor templates', async () => {
    // Issue #3: a custom scaffold pack's cocotb_test.py.j2 must shadow the built-in
    // template, the same way pack templates already shadow built-in RTL templates.
    // Vendor toolchain templates (e.g. _hw.tcl) must be equally overridable.
    const tmp = fs2.mkdtempSync(path.join(os.tmpdir(), 'ipcraft-scaffolder-pack-'));
    const workspaceRoot = path.join(tmp, 'workspace');
    const packDir = path.join(workspaceRoot, '.vscode', 'ipcraft', 'packs', 'my-pack');
    fs2.mkdirSync(packDir, { recursive: true });
    fs2.writeFileSync(
      path.join(packDir, 'scaffold.yml'),
      'name: "my-pack"\nfullGeneration: true\nfiles: []\n'
    );
    fs2.writeFileSync(path.join(packDir, 'cocotb_test.py.j2'), '# CUSTOM OVERRIDE\n');
    fs2.writeFileSync(path.join(packDir, 'altera_hw_tcl.j2'), '# CUSTOM HW TCL OVERRIDE\n');

    const originalWorkspaceFolders = (vscode.workspace as any).workspaceFolders;
    (vscode.workspace as any).workspaceFolders = [{ uri: { fsPath: workspaceRoot } }];

    try {
      const inputPath = path.resolve(__dirname, '../../fixtures/sample-ipcore.yml');
      const outputDir = '/tmp/test-pack-override-output';

      const result = await scaffolder.generateAll(inputPath, outputDir, {
        includeRegs: true,
        includeTestbench: true,
        framework: 'cocotb',
        engine: 'ghdl',
        targets: ['quartus'],
        scaffoldPack: 'my-pack',
      });

      expect(result.success).toBe(true);

      const testFile = (fs.writeFile as unknown as jest.Mock).mock.calls.find((call: string[]) =>
        call[0].includes('_test.py')
      )?.[1] as string;
      expect(testFile).toContain('CUSTOM OVERRIDE');

      const hwTcl = (fs.writeFile as unknown as jest.Mock).mock.calls.find((call: string[]) =>
        call[0].includes('_hw.tcl')
      )?.[1] as string;
      expect(hwTcl).toContain('CUSTOM HW TCL OVERRIDE');
    } finally {
      (vscode.workspace as any).workspaceFolders = originalWorkspaceFolders;
      fs2.rmSync(tmp, { recursive: true, force: true });
    }
  });

  it('suppresses framework testbench files when the pack sets generateFrameworkTestbench: false (issue #151)', async () => {
    const tmp = fs2.mkdtempSync(path.join(os.tmpdir(), 'ipcraft-scaffolder-notb-'));
    const packDir = path.join(tmp, 'full-gen-pack');
    fs2.mkdirSync(packDir, { recursive: true });
    fs2.writeFileSync(
      path.join(packDir, 'scaffold.yml'),
      [
        'name: "full-gen-pack"',
        'fullGeneration: true',
        'generateFrameworkTestbench: false',
        'files:',
        '  - source: custom_tb.vhd.j2',
        '    target: sim/custom_tb.vhd',
      ].join('\n')
    );
    fs2.writeFileSync(path.join(packDir, 'custom_tb.vhd.j2'), '-- custom testbench\n');

    try {
      const inputPath = path.resolve(__dirname, '../../fixtures/sample-ipcore.yml');
      const result = await scaffolder.generateAll(inputPath, path.join(tmp, 'output'), {
        includeTestbench: true,
        targets: [],
        scaffoldPack: packDir,
        dryRun: true,
      });

      expect(result.success).toBe(true);
      const generatedPaths = Object.keys(result.generatedContents ?? {});
      expect(generatedPaths).toContain('sim/custom_tb.vhd');
      expect(generatedPaths.some((p) => p.startsWith('tb/'))).toBe(false);
      expect(generatedPaths).not.toContain('.vscode/settings.json');
    } finally {
      fs2.rmSync(tmp, { recursive: true, force: true });
    }
  });

  it('limits an inferred full-generation owner to its pack-declared tree (issue #156)', async () => {
    const tmp = fs2.mkdtempSync(path.join(os.tmpdir(), 'ipcraft-scaffolder-owned-sim-'));
    const packDir = path.join(tmp, 'owned-sim-pack');
    fs2.mkdirSync(packDir, { recursive: true });
    fs2.writeFileSync(
      path.join(packDir, 'scaffold.yml'),
      [
        'name: "owned-sim-pack"',
        'fullGeneration: true',
        'files:',
        '  - source: custom_tb.vhd.j2',
        '    target: sim/custom_tb.vhd',
        '  - source: Makefile.j2',
        '    target: sim/Makefile',
        '  - source: readme.md.j2',
        '    target: doc/readme.md',
        '  - source: project.tcl.j2',
        '    target: syn/project.tcl',
      ].join('\n')
    );
    fs2.writeFileSync(path.join(packDir, 'custom_tb.vhd.j2'), '-- custom testbench\n');
    fs2.writeFileSync(path.join(packDir, 'Makefile.j2'), 'run:\n\t@echo custom\n');
    fs2.writeFileSync(path.join(packDir, 'readme.md.j2'), '# Custom documentation\n');
    fs2.writeFileSync(path.join(packDir, 'project.tcl.j2'), '# Custom synthesis project\n');

    try {
      const inputPath = path.resolve(__dirname, '../../fixtures/sample-ipcore.yml');
      const result = await scaffolder.generateAll(inputPath, path.join(tmp, 'output'), {
        includeTestbench: true,
        includeDocs: true,
        includeVivadoProject: true,
        includeQuartusProject: true,
        targets: ['vivado', 'quartus'],
        scaffoldPack: packDir,
        dryRun: true,
      });

      expect(result.success).toBe(true);
      expect(Object.keys(result.generatedContents ?? {}).sort()).toEqual([
        'doc/readme.md',
        'sim/Makefile',
        'sim/custom_tb.vhd',
        'syn/project.tcl',
      ]);
      expect(result.frameworkTestbenchPaths).toEqual([]);
    } finally {
      fs2.rmSync(tmp, { recursive: true, force: true });
    }
  });

  it('still emits framework testbench files by default when a pack omits generateFrameworkTestbench', async () => {
    const inputPath = path.resolve(__dirname, '../../fixtures/sample-ipcore.yml');
    const result = await scaffolder.generateAll(inputPath, '/tmp/test-default-tb-output', {
      includeTestbench: true,
      targets: [],
      scaffoldPack: 'builtin-ipcraft',
      dryRun: true,
    });

    expect(result.success).toBe(true);
    const generatedPaths = Object.keys(result.generatedContents ?? {});
    expect(generatedPaths.some((p) => p.startsWith('tb/'))).toBe(true);
    expect(generatedPaths).toContain('.vscode/settings.json');
    expect(result.frameworkTestbenchPaths).toContain('tb/Makefile');
  });

  it('warns when a pack already renders its own sim-like output but never declares generateFrameworkTestbench (issue #156)', async () => {
    const tmp = fs2.mkdtempSync(path.join(os.tmpdir(), 'ipcraft-scaffolder-tbwarn-'));
    const packDir = path.join(tmp, 'own-sim-pack');
    fs2.mkdirSync(packDir, { recursive: true });
    fs2.writeFileSync(
      path.join(packDir, 'scaffold.yml'),
      [
        'name: "own-sim-pack"',
        'fullGeneration: true',
        'files:',
        '  - source: custom_tb.vhd.j2',
        '    target: sim/custom_tb.vhd',
      ].join('\n')
    );
    fs2.writeFileSync(path.join(packDir, 'custom_tb.vhd.j2'), '-- custom testbench\n');

    try {
      const inputPath = path.resolve(__dirname, '../../fixtures/sample-ipcore.yml');
      const result = await scaffolder.generateAll(inputPath, path.join(tmp, 'output'), {
        includeTestbench: true,
        targets: [],
        scaffoldPack: packDir,
        dryRun: true,
      });

      expect(result.success).toBe(true);
      // Framework testbench is still generated (default-true behavior preserved)...
      const generatedPaths = Object.keys(result.generatedContents ?? {});
      expect(generatedPaths.some((p) => p.startsWith('tb/'))).toBe(true);
      expect(result.frameworkTestbenchPaths?.length).toBeGreaterThan(0);
      // ...but the ambiguity is now surfaced as a warning.
      expect(result.warnings).toHaveLength(1);
      expect(result.warnings?.[0]).toContain('own-sim-pack');
      expect(result.warnings?.[0]).toContain('generateFrameworkTestbench');
    } finally {
      fs2.rmSync(tmp, { recursive: true, force: true });
    }
  });

  it('does not warn when a pack explicitly declares generateFrameworkTestbench, even if it renders sim-like output', async () => {
    const tmp = fs2.mkdtempSync(path.join(os.tmpdir(), 'ipcraft-scaffolder-tbwarn-declared-'));
    const packDir = path.join(tmp, 'own-sim-pack-declared');
    fs2.mkdirSync(packDir, { recursive: true });
    fs2.writeFileSync(
      path.join(packDir, 'scaffold.yml'),
      [
        'name: "own-sim-pack-declared"',
        'fullGeneration: true',
        'generateFrameworkTestbench: true',
        'files:',
        '  - source: custom_tb.vhd.j2',
        '    target: sim/custom_tb.vhd',
      ].join('\n')
    );
    fs2.writeFileSync(path.join(packDir, 'custom_tb.vhd.j2'), '-- custom testbench\n');

    try {
      const inputPath = path.resolve(__dirname, '../../fixtures/sample-ipcore.yml');
      const result = await scaffolder.generateAll(inputPath, path.join(tmp, 'output'), {
        includeTestbench: true,
        targets: [],
        scaffoldPack: packDir,
        dryRun: true,
      });

      expect(result.success).toBe(true);
      expect(result.warnings).toEqual([]);
    } finally {
      fs2.rmSync(tmp, { recursive: true, force: true });
    }
  });

  it('does not warn for a pack that only renders RTL under rtl/ (issue #156 — no false positive)', async () => {
    const inputPath = path.resolve(__dirname, '../../fixtures/sample-ipcore.yml');
    const result = await scaffolder.generateAll(inputPath, '/tmp/test-no-warning-output', {
      includeTestbench: true,
      targets: [],
      scaffoldPack: 'builtin-ipcraft',
      dryRun: true,
    });

    expect(result.success).toBe(true);
    expect(result.warnings).toEqual([]);
  });

  it('renders big-endian for-generate loops in Quartus-compatible Verilog-2001 form, not inline SV genvar', async () => {
    // comprehensive_avalon has a parameterized big-endian data port (aso_data), which is
    // exactly what regressed Quartus Analysis & Synthesis with "genvar" is a reserved keyword"
    // (Error 10170) — Quartus's parser rejects `for (genvar i = ...)`, even inside
    // generate/endgenerate; it requires `genvar i;` declared as its own statement beforehand.
    // Needs the real Avalon-MM/Avalon-ST bus definitions (not the AXI4L-only mock the rest of
    // this suite uses) so the endian-swap port actually resolves. Read them directly rather
    // than going through the real BusLibraryService, which depends on vscode.workspace.fs
    // (not implemented by the fs shape the vscode mock provides).
    const busDir = resourceRoots.busDefinitionsDir;
    const mergedBusLibrary: Record<string, unknown> = {};
    for (const fileName of fs2.readdirSync(busDir).filter((f) => f.endsWith('.yml'))) {
      Object.assign(
        mergedBusLibrary,
        yaml.load(fs2.readFileSync(path.join(busDir, fileName), 'utf8')) as object
      );
    }
    (BusLibraryService as jest.Mock).mockImplementation(() =>
      createBusLibraryServiceMock(mergedBusLibrary)
    );
    scaffolder = new IpCoreScaffolder(logger, loader, resourceRoots);

    const inputPath = path.resolve(
      repoRoot,
      'ipcraft-spec/examples/comprehensive_avalon/comprehensive_avalon.ip.yml'
    );
    const result = await scaffolder.generateAll(inputPath, '/tmp/test-endian-swap-output', {
      includeRegs: true,
      includeTestbench: false,
      targets: [],
      hdlLanguage: 'systemverilog',
      dryRun: true,
    });

    expect(result.success).toBe(true);
    const topSv = result.generatedContents?.['rtl/comprehensive_avalon.sv'];
    expect(topSv).toBeDefined();
    expect(topSv).not.toMatch(/for\s*\(\s*genvar\b/);
    expect(topSv).toMatch(/genvar lane_idx_aso_data;\s*\n\s*generate/);
    expect(topSv).toContain(
      'for (lane_idx_aso_data = 0; lane_idx_aso_data < $bits(aso_data) / 8; ' +
        'lane_idx_aso_data = lane_idx_aso_data + 1) begin : gen_swap_aso_data'
    );
  });

  it('reports the executable: true target in executablePaths without affecting other rules (issue #153)', async () => {
    const tmp = fs2.mkdtempSync(path.join(os.tmpdir(), 'ipcraft-scaffolder-executable-'));
    const packDir = path.join(tmp, 'exec-pack');
    fs2.mkdirSync(packDir, { recursive: true });
    fs2.writeFileSync(
      path.join(packDir, 'scaffold.yml'),
      [
        'name: "exec-pack"',
        'fullGeneration: true',
        'files:',
        '  - source: top.vhdl.j2',
        '    target: "rtl/{{ name }}.vhd"',
        '    condition: "not is_systemverilog"',
        '  - source: top.sv.j2',
        '    target: "rtl/{{ name }}.sv"',
        '    condition: "is_systemverilog"',
        '  - source: helper_sh.j2',
        '    target: "scripts/{{ name }}_gen.sh"',
        '    executable: true',
      ].join('\n')
    );
    fs2.writeFileSync(path.join(packDir, 'helper_sh.j2'), '#!/bin/sh\necho {{ name }}\n');

    try {
      const inputPath = path.resolve(__dirname, '../../fixtures/sample-ipcore.yml');
      const result = await scaffolder.generateAll(inputPath, path.join(tmp, 'output'), {
        includeTestbench: false,
        targets: [],
        scaffoldPack: packDir,
        hdlLanguage: 'vhdl',
        dryRun: true,
      });

      expect(result.success).toBe(true);
      expect(result.executablePaths).toEqual(['scripts/sample_core_gen.sh']);
      expect(Object.keys(result.generatedContents ?? {})).toContain('rtl/sample_core.vhd');
    } finally {
      fs2.rmSync(tmp, { recursive: true, force: true });
    }
  });

  it('sets the executable bit on disk for a scaffold rule with executable: true (issue #153)', async () => {
    const tmp = fs2.mkdtempSync(path.join(os.tmpdir(), 'ipcraft-scaffolder-executable-write-'));
    const packDir = path.join(tmp, 'exec-pack');
    fs2.mkdirSync(packDir, { recursive: true });
    fs2.writeFileSync(
      path.join(packDir, 'scaffold.yml'),
      [
        'name: "exec-pack"',
        'fullGeneration: true',
        'files:',
        '  - source: helper_sh.j2',
        '    target: "scripts/{{ name }}_gen.sh"',
        '    executable: true',
      ].join('\n')
    );
    fs2.writeFileSync(path.join(packDir, 'helper_sh.j2'), '#!/bin/sh\necho {{ name }}\n');

    const actualFsPromises = jest.requireActual('fs/promises');
    (fs.mkdir as unknown as jest.Mock).mockImplementation((...args: unknown[]) =>
      actualFsPromises.mkdir(...args)
    );
    (fs.writeFile as unknown as jest.Mock).mockImplementation((...args: unknown[]) =>
      actualFsPromises.writeFile(...args)
    );

    try {
      const inputPath = path.resolve(__dirname, '../../fixtures/sample-ipcore.yml');
      const outputDir = path.join(tmp, 'output');
      const result = await scaffolder.generateAll(inputPath, outputDir, {
        includeTestbench: false,
        targets: [],
        scaffoldPack: packDir,
        hdlLanguage: 'vhdl',
      });

      expect(result.success).toBe(true);
      const scriptPath = path.join(outputDir, 'scripts', 'sample_core_gen.sh');
      const mode = fs2.statSync(scriptPath).mode;
      // Windows has no executable bit.
      if (process.platform !== 'win32') {
        expect(mode & 0o111).toBe(0o111);
      }
    } finally {
      fs2.rmSync(tmp, { recursive: true, force: true });
    }
  });

  it('rejects an AXI4-Lite IP core against an Avalon-MM-only pack requirements block (issue #152)', async () => {
    const tmp = fs2.mkdtempSync(path.join(os.tmpdir(), 'ipcraft-pack-requirements-'));
    const packDir = path.join(tmp, 'avalon-only-pack');
    fs2.mkdirSync(packDir, { recursive: true });
    fs2.writeFileSync(
      path.join(packDir, 'scaffold.yml'),
      [
        'name: "avalon-only-pack"',
        'fullGeneration: true',
        'requirements:',
        '  busTypes:',
        '    - avmm',
        '  logicalPorts:',
        '    - address',
        '    - read',
        '    - write',
        '    - writedata',
        '    - readdata',
        'files: []',
      ].join('\n')
    );

    try {
      // sample-ipcore.yml declares an AXI4L slave — incompatible with an Avalon-MM-only pack.
      const inputPath = path.resolve(__dirname, '../../fixtures/sample-ipcore.yml');
      const result = await scaffolder.generateAll(inputPath, path.join(tmp, 'output'), {
        includeTestbench: false,
        targets: [],
        scaffoldPack: packDir,
      });

      expect(result.success).toBe(false);
      expect(result.error).toContain("Scaffold pack 'avalon-only-pack' is incompatible");
      expect(result.error).toContain(
        "requires bus type [avmm], but the IP core's primary slave interface is 'axil'"
      );
      // No partial/misleading output: the check runs before any file is rendered or written.
      expect(fs.mkdir).not.toHaveBeenCalled();
      expect(fs.writeFile).not.toHaveBeenCalled();
    } finally {
      fs2.rmSync(tmp, { recursive: true, force: true });
    }
  });

  it('rejects an Avalon-MM core with no active optional ports against a logicalPorts requirement (issue #152)', async () => {
    const tmp = fs2.mkdtempSync(path.join(os.tmpdir(), 'ipcraft-pack-requirements-avmm-'));
    const packDir = path.join(tmp, 'avmm-regfile-pack');
    fs2.mkdirSync(packDir, { recursive: true });
    fs2.writeFileSync(
      path.join(packDir, 'scaffold.yml'),
      [
        'name: "avmm-regfile-pack"',
        'fullGeneration: true',
        'requirements:',
        '  logicalPorts:',
        '    - address',
        '    - read',
        '    - write',
        'files: []',
      ].join('\n')
    );

    try {
      // Every avalon_mm port is presence:optional, so with no useOptionalPorts declared this
      // interface renders with zero active bus signals (see the fixture's own doc comment).
      const inputPath = path.resolve(__dirname, '../../fixtures/avmm-no-optional-ports.ip.yml');
      const result = await scaffolder.generateAll(inputPath, path.join(tmp, 'output'), {
        includeTestbench: false,
        targets: [],
        scaffoldPack: packDir,
      });

      expect(result.success).toBe(false);
      expect(result.error).toContain(
        'requires logical ports [address, read, write], but the primary bus interface is missing: address, read, write'
      );
    } finally {
      fs2.rmSync(tmp, { recursive: true, force: true });
    }
  });

  it('accepts an AXI4-Lite IP core matching an AXI4-Lite pack requirements block', async () => {
    const tmp = fs2.mkdtempSync(path.join(os.tmpdir(), 'ipcraft-pack-requirements-ok-'));
    const packDir = path.join(tmp, 'axil-pack');
    fs2.mkdirSync(packDir, { recursive: true });
    fs2.writeFileSync(
      path.join(packDir, 'scaffold.yml'),
      [
        'name: "axil-pack"',
        'fullGeneration: true',
        'requirements:',
        '  hdlLanguages:',
        '    - vhdl',
        '  busTypes:',
        '    - axil',
        '  memoryMappedSlave: required',
        'files: []',
      ].join('\n')
    );

    try {
      const inputPath = path.resolve(__dirname, '../../fixtures/sample-ipcore.yml');
      const result = await scaffolder.generateAll(inputPath, path.join(tmp, 'output'), {
        includeTestbench: false,
        targets: [],
        scaffoldPack: packDir,
        dryRun: true,
      });

      expect(result.success).toBe(true);
    } finally {
      fs2.rmSync(tmp, { recursive: true, force: true });
    }
  });

  it('rejects a rendered traversal target before writing any scaffold file', async () => {
    const tmp = fs2.mkdtempSync(path.join(os.tmpdir(), 'ipcraft-pack-traversal-'));
    const packDir = path.join(tmp, 'unsafe-pack');
    fs2.mkdirSync(packDir, { recursive: true });
    fs2.writeFileSync(
      path.join(packDir, 'scaffold.yml'),
      [
        'name: unsafe-pack',
        "apiVersion: '^1.0'",
        'files:',
        '  - source: top.vhdl.j2',
        '    target: rtl/{{ name }}.vhd',
        '  - source: top.vhdl.j2',
        '    target: rtl/{{ name }}/../../../outside.vhd',
      ].join('\n')
    );

    try {
      const inputPath = path.resolve(__dirname, '../../fixtures/sample-ipcore.yml');
      const result = await scaffolder.generateAll(inputPath, path.join(tmp, 'output'), {
        includeTestbench: false,
        targets: [],
        scaffoldPack: packDir,
      });

      expect(result.success).toBe(false);
      expect(result.error).toContain('rtl/sample_core/../../../outside.vhd');
      expect(result.error).toContain('path traversal');
      expect(fs.mkdir).not.toHaveBeenCalled();
      expect(fs.writeFile).not.toHaveBeenCalled();
    } finally {
      fs2.rmSync(tmp, { recursive: true, force: true });
    }
  });

  it('lets a scaffold pack override Vivado component.xml generation (issue #4)', async () => {
    // component.xml is built programmatically (VivadoComponentXmlGenerator), not from a
    // .j2 template, so it can't be shadowed by the usual same-named-template convention.
    // A pack-supplied component.xml.j2 should fully replace the generated file instead.
    const tmp = fs2.mkdtempSync(path.join(os.tmpdir(), 'ipcraft-scaffolder-pack-'));
    const workspaceRoot = path.join(tmp, 'workspace');
    const packDir = path.join(workspaceRoot, '.vscode', 'ipcraft', 'packs', 'my-vivado-pack');
    fs2.mkdirSync(packDir, { recursive: true });
    fs2.writeFileSync(
      path.join(packDir, 'scaffold.yml'),
      'name: "my-vivado-pack"\nfullGeneration: true\nfiles: []\n'
    );
    fs2.writeFileSync(
      path.join(packDir, 'component.xml.j2'),
      '<?xml version="1.0"?>\n<!-- CUSTOM COMPONENT XML OVERRIDE for {{ name }} -->\n'
    );

    const originalWorkspaceFolders = (vscode.workspace as any).workspaceFolders;
    (vscode.workspace as any).workspaceFolders = [{ uri: { fsPath: workspaceRoot } }];

    try {
      const inputPath = path.resolve(__dirname, '../../fixtures/sample-ipcore.yml');
      const outputDir = '/tmp/test-pack-override-vivado-output';

      const result = await scaffolder.generateAll(inputPath, outputDir, {
        includeRegs: true,
        includeTestbench: false,
        targets: ['vivado'],
        scaffoldPack: 'my-vivado-pack',
      });

      expect(result.success).toBe(true);

      const componentXml = (fs.writeFile as unknown as jest.Mock).mock.calls.find(
        (call: string[]) => posix(call[0]).includes('xilinx/component.xml')
      )?.[1] as string;
      expect(componentXml).toContain('CUSTOM COMPONENT XML OVERRIDE');
      expect(componentXml).not.toContain('spirit:busInterfaces');
    } finally {
      (vscode.workspace as any).workspaceFolders = originalWorkspaceFolders;
      fs2.rmSync(tmp, { recursive: true, force: true });
    }
  });

  it('does not add simulation sources to Vivado/Quartus project TCLs', async () => {
    // When includeVhdl: false, collectRtlFiles falls back to reading fileSets.
    // Simulation files (in tb/) must be excluded even when their type is vhdl/sv.
    const inputPath = path.resolve(__dirname, '../../fixtures/import-ipcore.yml');
    const outputDir = '/tmp/test-import-output';

    const result = await scaffolder.generateAll(inputPath, outputDir, {
      includeVhdl: false,
      includeRegs: false,
      includeTestbench: false,
      includeVivadoProject: true,
      includeQuartusProject: true,
      targets: ['vivado', 'quartus'],
    });

    expect(result.success).toBe(true);

    const writtenFiles = (fs.writeFile as unknown as jest.Mock).mock.calls;

    const vivadoProjectCall = writtenFiles.find((call) =>
      posix(call[0]).includes('xilinx/import_core_project.tcl')
    );
    expect(vivadoProjectCall).toBeDefined();
    const vivadoContent: string = vivadoProjectCall![1];
    expect(vivadoContent).not.toContain('tb/');
    expect(vivadoContent).not.toContain('import_core_tb');
    // verification/ path is in Simulation_Resources but not under a sim prefix — must be excluded by fileset name
    expect(vivadoContent).not.toContain('verification/');
    expect(vivadoContent).toContain('rtl/import_core_pkg.vhd');
    expect(vivadoContent).toContain('rtl/import_core.vhd');
    // SV file from the same RTL_Sources fileset must also be included
    expect(vivadoContent).toContain('rtl/import_core.sv');

    const quartusProjectCall = writtenFiles.find((call) =>
      posix(call[0]).includes('altera/import_core_project.tcl')
    );
    expect(quartusProjectCall).toBeDefined();
    const quartusContent: string = quartusProjectCall![1];
    expect(quartusContent).not.toContain('tb/');
    expect(quartusContent).not.toContain('import_core_tb');
    // verification/ path is in Simulation_Resources but not under a sim prefix — must be excluded by fileset name
    expect(quartusContent).not.toContain('verification/');
    expect(quartusContent).toContain('rtl/import_core_pkg.vhd');
    expect(quartusContent).toContain('rtl/import_core.vhd');
    // SV file from the same RTL_Sources fileset must also be included
    expect(quartusContent).toContain('rtl/import_core.sv');

    // hw.tcl file-set section must also read from ip.yml RTL_Sources (not hardcode entity_name pattern)
    const hwTclCall = writtenFiles.find((call) =>
      posix(call[0]).includes('altera/import_core_hw.tcl')
    );
    expect(hwTclCall).toBeDefined();
    const hwTclContent: string = hwTclCall![1];
    // Simulation sources must not appear in the hw.tcl fileset
    expect(hwTclContent).not.toContain('tb/');
    expect(hwTclContent).not.toContain('import_core_tb');
    expect(hwTclContent).not.toContain('verification/');
    // All three RTL_Sources files must appear in the hw.tcl fileset
    const hwLines = hwTclContent.split('\n');
    const pkgLine = hwLines.find((l) =>
      l.includes('add_fileset_file import_core_pkg.vhd VHDL PATH')
    );
    const vhdLine = hwLines.find((l) => l.includes('add_fileset_file import_core.vhd VHDL PATH'));
    const svLine = hwLines.find((l) =>
      l.includes('add_fileset_file import_core.sv SYSTEM_VERILOG PATH')
    );
    expect(pkgLine).toBeDefined();
    expect(vhdLine).toBeDefined();
    expect(svLine).toBeDefined();
    // Only import_core.vhd (the VHDL entity file) should be marked as TOP_LEVEL_FILE
    expect(pkgLine).not.toContain('TOP_LEVEL_FILE');
    expect(vhdLine).toContain('TOP_LEVEL_FILE');
    expect(svLine).not.toContain('TOP_LEVEL_FILE');
  });

  it('includes hand-authored fileSets RTL files in component.xml on re-scaffold (issue #43)', async () => {
    // Repro: (1) scaffold, (2) user implements their own logic in a separate file and
    // declares it in .ip.yml's fileSets (managed: false so it is never overwritten),
    // (3) scaffold again. The custom file must still be referenced in component.xml —
    // previously collectRtlFiles() returned early as soon as the scaffold pack itself
    // had generated any rtl/ file, silently dropping every fileSets-only entry.
    const tmp = fs2.mkdtempSync(path.join(os.tmpdir(), 'ipcraft-scaffolder-userfile-'));
    try {
      fs2.mkdirSync(path.join(tmp, 'rtl'), { recursive: true });
      fs2.writeFileSync(
        path.join(tmp, 'rtl', 'my_custom_logic.vhd'),
        [
          'entity my_custom_logic is',
          'end entity my_custom_logic;',
          'architecture rtl of my_custom_logic is',
          'begin',
          'end architecture rtl;',
        ].join('\n')
      );

      const inputPath = path.join(tmp, 'user_core.ip.yml');
      fs2.writeFileSync(
        inputPath,
        [
          'vlnv:',
          '  vendor: test',
          '  library: lib',
          '  name: user_core',
          '  version: 1.0.0',
          'clocks:',
          '  - name: clk',
          '    direction: in',
          'busInterfaces: []',
          'fileSets:',
          '  - name: RTL_Sources',
          '    files:',
          '      - path: rtl/my_custom_logic.vhd',
          '        type: vhdl',
          '        managed: false',
        ].join('\n')
      );

      const outputDir = '/tmp/test-output-userfile';
      const result = await scaffolder.generateAll(inputPath, outputDir, {
        includeRegs: false,
        includeTestbench: false,
        targets: ['vivado'],
      });

      expect(result.success).toBe(true);

      const componentXml = (fs.writeFile as unknown as jest.Mock).mock.calls.find((call) =>
        posix(call[0]).includes('xilinx/component.xml')
      )?.[1] as string;
      expect(componentXml).toBeDefined();
      expect(componentXml).toContain('rtl/my_custom_logic.vhd');
      // The scaffold-pack-generated entity file must still be present alongside it.
      expect(componentXml).toContain('rtl/user_core.vhd');
    } finally {
      fs2.rmSync(tmp, { recursive: true, force: true });
    }
  });

  it('surfaces a fileSets HDL entry the pack has no rule for in generatedContents, protected (issue #93)', async () => {
    // Repro: a user adds an extra hand-authored module directly to fileSets (no `managed`
    // flag — the schema default is managed: true) that the scaffold pack itself never
    // generates. Previously it never appeared in `files` at all — invisible to the
    // Scaffold/Regenerate review list, indistinguishable from the list having dropped it.
    const tmp = fs2.mkdtempSync(path.join(os.tmpdir(), 'ipcraft-scaffolder-extra-file-'));
    try {
      fs2.mkdirSync(path.join(tmp, 'rtl'), { recursive: true });
      fs2.writeFileSync(path.join(tmp, 'rtl', 'test.vhd'), '');

      const inputPath = path.join(tmp, 'user_core.ip.yml');
      fs2.writeFileSync(
        inputPath,
        [
          'vlnv:',
          '  vendor: test',
          '  library: lib',
          '  name: user_core',
          '  version: 1.0.0',
          'clocks:',
          '  - name: clk',
          '    direction: in',
          'busInterfaces: []',
          'fileSets:',
          '  - name: RTL_Sources',
          '    files:',
          '      - path: rtl/test.vhd',
          '        type: vhdl',
        ].join('\n')
      );

      // Regenerating in place (outputDir === the .ip.yml's own directory) is what makes the
      // extra file visible — it's read verbatim from where it actually lives.
      const result = await scaffolder.generateAll(inputPath, tmp, {
        includeRegs: false,
        includeTestbench: false,
        targets: [],
        dryRun: true,
      });

      expect(result.success).toBe(true);
      expect(result.generatedContents?.['rtl/test.vhd']).toBe('');
      expect(result.protectedPaths).toContain('rtl/test.vhd');
    } finally {
      fs2.rmSync(tmp, { recursive: true, force: true });
    }
  });

  it('generates in place when a fileSets entry points outside the .ip.yml directory (issue #204)', async () => {
    // Repro: a Qsys/Platform Designer-style layout keeps the .ip.yml in its own directory
    // (e.g. qsys/) while sources live in a sibling src/. The extras pass previously read this
    // parent-relative path successfully and inserted it into the scaffold *output* map, where
    // resolveScaffoldOutputPath's containment check rejected it and aborted the whole run —
    // even though the path was never going to be written, only read.
    const tmp = fs2.mkdtempSync(path.join(os.tmpdir(), 'ipcraft-scaffolder-parent-relative-'));
    try {
      fs2.mkdirSync(path.join(tmp, 'src'), { recursive: true });
      fs2.mkdirSync(path.join(tmp, 'qsys'), { recursive: true });
      fs2.writeFileSync(path.join(tmp, 'src', 'rsa_core_pkg.vhd'), '-- shared package\n');

      const inputPath = path.join(tmp, 'qsys', 'rsa_core.ip.yml');
      fs2.writeFileSync(
        inputPath,
        [
          'vlnv:',
          '  vendor: cip',
          '  library: ip',
          '  name: rsa_core',
          '  version: 1.0.0',
          'clocks:',
          '  - name: clk_i',
          '    direction: in',
          'busInterfaces: []',
          'fileSets:',
          '  - name: RTL_Sources',
          '    files:',
          '      - path: ../src/rsa_core_pkg.vhd',
          '        type: vhdl',
          '        managed: false',
        ].join('\n')
      );

      // Default output directory: the .ip.yml's own directory.
      const outputDir = path.join(tmp, 'qsys');
      const result = await scaffolder.generateAll(inputPath, outputDir, {
        includeRegs: false,
        includeTestbench: false,
        targets: [],
        dryRun: true,
      });

      expect(result.success).toBe(true);
      // The out-of-tree source is never a scaffold output target, so it must not be surfaced
      // in the output map at all.
      expect(result.generatedContents?.['../src/rsa_core_pkg.vhd']).toBeUndefined();
      expect(result.protectedPaths ?? []).not.toContain('../src/rsa_core_pkg.vhd');
    } finally {
      fs2.rmSync(tmp, { recursive: true, force: true });
    }
  });

  it('still references a parent-relative fileSets source in component.xml (issue #204)', async () => {
    const tmp = fs2.mkdtempSync(path.join(os.tmpdir(), 'ipcraft-scaffolder-parent-relative-xml-'));
    try {
      fs2.mkdirSync(path.join(tmp, 'src'), { recursive: true });
      fs2.mkdirSync(path.join(tmp, 'qsys'), { recursive: true });
      fs2.writeFileSync(path.join(tmp, 'src', 'rsa_core_pkg.vhd'), '-- shared package\n');

      const inputPath = path.join(tmp, 'qsys', 'rsa_core.ip.yml');
      fs2.writeFileSync(
        inputPath,
        [
          'vlnv:',
          '  vendor: cip',
          '  library: ip',
          '  name: rsa_core',
          '  version: 1.0.0',
          'clocks:',
          '  - name: clk_i',
          '    direction: in',
          'busInterfaces: []',
          'fileSets:',
          '  - name: RTL_Sources',
          '    files:',
          '      - path: ../src/rsa_core_pkg.vhd',
          '        type: vhdl',
          '        managed: false',
        ].join('\n')
      );

      const outputDir = path.join(tmp, 'qsys');
      const result = await scaffolder.generateAll(inputPath, outputDir, {
        includeRegs: false,
        includeTestbench: false,
        targets: ['vivado'],
      });

      expect(result.success).toBe(true);
      const componentXml = (fs.writeFile as unknown as jest.Mock).mock.calls.find((call) =>
        posix(call[0]).includes('xilinx/component.xml')
      )?.[1] as string;
      expect(componentXml).toBeDefined();
      expect(componentXml).toContain('../src/rsa_core_pkg.vhd');
    } finally {
      fs2.rmSync(tmp, { recursive: true, force: true });
    }
  });

  it('does not treat a fileSets entry the pack DID generate this run as a duplicate extra', async () => {
    // fileSets can (redundantly) list the same top-level file the pack itself renders. The
    // "extra" pass must skip it — otherwise it would clobber the freshly rendered template
    // content with whatever stale content already happens to sit on disk, and wrongly mark
    // a pack-generated, freely-regeneratable file as protected.
    const tmp = fs2.mkdtempSync(path.join(os.tmpdir(), 'ipcraft-scaffolder-extra-duplicate-'));
    try {
      fs2.mkdirSync(path.join(tmp, 'rtl'), { recursive: true });
      fs2.writeFileSync(path.join(tmp, 'rtl', 'user_core.vhd'), '-- stale on-disk content\n');

      const inputPath = path.join(tmp, 'user_core.ip.yml');
      fs2.writeFileSync(
        inputPath,
        [
          'vlnv:',
          '  vendor: test',
          '  library: lib',
          '  name: user_core',
          '  version: 1.0.0',
          'clocks:',
          '  - name: clk',
          '    direction: in',
          'busInterfaces: []',
          'fileSets:',
          '  - name: RTL_Sources',
          '    files:',
          '      - path: rtl/user_core.vhd',
          '        type: vhdl',
        ].join('\n')
      );

      const result = await scaffolder.generateAll(inputPath, tmp, {
        includeRegs: false,
        includeTestbench: false,
        targets: [],
        dryRun: true,
      });

      expect(result.success).toBe(true);
      expect(result.generatedContents?.['rtl/user_core.vhd']).not.toBe(
        '-- stale on-disk content\n'
      );
      expect(result.protectedPaths ?? []).not.toContain('rtl/user_core.vhd');
    } finally {
      fs2.rmSync(tmp, { recursive: true, force: true });
    }
  });

  it('orders generated RTL after named-library fileSet dependencies', async () => {
    const tmp = fs2.mkdtempSync(path.join(os.tmpdir(), 'ipcraft-scaffolder-library-order-'));
    try {
      const packagePath = path.join(tmp, 'rtl', 'types.vhd');
      fs2.mkdirSync(path.dirname(packagePath), { recursive: true });
      fs2.writeFileSync(packagePath, 'package types is\nend package;\n');

      const outputDir = path.join(tmp, 'generated');
      const generatedConsumerPath = path.join(outputDir, 'rtl', 'consumer.vhd');
      const result = await collectRtlAbsPaths(
        {
          'rtl/consumer.vhd': [
            'library liba;',
            'use liba.types.all;',
            'entity consumer is',
            'end entity;',
          ].join('\n'),
        },
        {
          fileSets: [
            {
              name: 'RTL_Sources',
              files: [{ path: 'rtl/types.vhd', type: 'vhdl', logicalName: 'liba' }],
            },
          ],
        } as any,
        path.join(tmp, 'core.ip.yml'),
        outputDir
      );

      expect(result).toEqual([packagePath, generatedConsumerPath]);
    } finally {
      fs2.rmSync(tmp, { recursive: true, force: true });
    }
  });

  it('does not surface an extra file when regenerating into a different output directory', async () => {
    const tmp = fs2.mkdtempSync(path.join(os.tmpdir(), 'ipcraft-scaffolder-extra-elsewhere-'));
    try {
      fs2.mkdirSync(path.join(tmp, 'rtl'), { recursive: true });
      fs2.writeFileSync(path.join(tmp, 'rtl', 'test.vhd'), '');

      const inputPath = path.join(tmp, 'user_core.ip.yml');
      fs2.writeFileSync(
        inputPath,
        [
          'vlnv:',
          '  vendor: test',
          '  library: lib',
          '  name: user_core',
          '  version: 1.0.0',
          'clocks:',
          '  - name: clk',
          '    direction: in',
          'busInterfaces: []',
          'fileSets:',
          '  - name: RTL_Sources',
          '    files:',
          '      - path: rtl/test.vhd',
          '        type: vhdl',
        ].join('\n')
      );

      const result = await scaffolder.generateAll(inputPath, '/tmp/test-output-elsewhere', {
        includeRegs: false,
        includeTestbench: false,
        targets: [],
        dryRun: true,
      });

      expect(result.success).toBe(true);
      expect(result.generatedContents?.['rtl/test.vhd']).toBeUndefined();
    } finally {
      fs2.rmSync(tmp, { recursive: true, force: true });
    }
  });

  it('never emits the top-level stub for a no-bus IP whose top is declared managed:false (issue #75)', async () => {
    // A no-bus IP whose real top-level logic is hand-authored must never have its scaffold
    // target (rtl/<name>.sv, matching builtin-minimal's top rule) stubbed out — not even on
    // the very first generation, before the user has created the file on disk. This differs
    // from the existing managed:false-on-disk check (which only protects files that already
    // exist), and from pack-declared managed:false rules (e.g. `_core.vhd`), which are meant
    // to seed a first-time stub for the user to take over.
    const tmp = fs2.mkdtempSync(path.join(os.tmpdir(), 'ipcraft-scaffolder-managed-top-'));
    try {
      const inputPath = path.join(tmp, 'blinker.ip.yml');
      fs2.writeFileSync(
        inputPath,
        [
          'vlnv:',
          '  vendor: test',
          '  library: lib',
          '  name: blinker',
          '  version: 1.0.0',
          'apiVersion: "1.0"',
          'scaffold_pack: builtin-minimal',
          'clocks:',
          '  - name: clk',
          '    direction: in',
          'busInterfaces: []',
          'fileSets:',
          '  - name: RTL_Sources',
          '    files:',
          '      - path: rtl/blinker.sv',
          '        type: systemverilog',
          '        managed: false',
        ].join('\n')
      );

      const outputDir = path.join(tmp, 'out');
      const result = await scaffolder.generateAll(inputPath, outputDir, {
        includeRegs: false,
        includeTestbench: false,
        targets: [],
        hdlLanguage: 'systemverilog',
      });

      expect(result.success).toBe(true);
      // The stub must not even be generated in memory, let alone written to disk.
      expect(result.generatedContents?.['rtl/blinker.sv']).toBeUndefined();
      expect(
        (fs.writeFile as unknown as jest.Mock).mock.calls.some((call) =>
          String(call[0]).endsWith(path.join('rtl', 'blinker.sv'))
        )
      ).toBe(false);
    } finally {
      fs2.rmSync(tmp, { recursive: true, force: true });
    }
  });

  it('protects a managed:false file whose fileSets path was saved with backslashes', async () => {
    const tmp = fs2.mkdtempSync(path.join(os.tmpdir(), 'ipcraft-scaffolder-backslash-'));
    try {
      fs2.mkdirSync(path.join(tmp, 'rtl'));
      fs2.writeFileSync(path.join(tmp, 'rtl', 'blinker.sv'), '// hand-authored\n');
      const inputPath = path.join(tmp, 'blinker.ip.yml');
      fs2.writeFileSync(
        inputPath,
        [
          'vlnv: { vendor: test, library: lib, name: blinker, version: 1.0.0 }',
          'apiVersion: "1.0"',
          'fileSets:',
          '  - name: RTL_Sources',
          '    files:',
          "      - { path: 'rtl\\blinker.sv', type: systemverilog, managed: false }",
        ].join('\n')
      );

      const result = await scaffolder.generateAll(inputPath, tmp, {
        includeTestbench: false,
        targets: [],
        scaffoldPack: 'builtin-minimal',
        hdlLanguage: 'systemverilog',
      });

      expect(result.success).toBe(true);
      const written = (fs.writeFile as unknown as jest.Mock).mock.calls.map((c) => posix(c[0]));
      expect(written.filter((file) => file.endsWith('/rtl/blinker.sv'))).toEqual([]);
    } finally {
      fs2.rmSync(tmp, { recursive: true, force: true });
    }
  });

  describe('fileSets managed:false file that already exists on disk', () => {
    const setup = (): { tmp: string; inputPath: string; corePath: string } => {
      const tmp = fs2.mkdtempSync(path.join(os.tmpdir(), 'ipcraft-scaffolder-locked-'));
      fs2.mkdirSync(path.join(tmp, 'rtl'), { recursive: true });
      const corePath = path.join(tmp, 'rtl', 'locked.vhd');
      fs2.writeFileSync(corePath, '-- hand-authored\n');
      const inputPath = path.join(tmp, 'locked.ip.yml');
      fs2.writeFileSync(
        inputPath,
        [
          'vlnv:',
          '  vendor: test',
          '  library: lib',
          '  name: locked',
          '  version: 1.0.0',
          'apiVersion: "1.0"',
          'clocks:',
          '  - name: clk',
          '    direction: in',
          'busInterfaces: []',
          'fileSets:',
          '  - name: RTL_Sources',
          '    files:',
          '      - path: rtl/locked.vhd',
          '        type: vhdl',
          '        managed: false',
        ].join('\n')
      );
      return { tmp, inputPath, corePath };
    };

    it('renders it for staging comparison and reports it as protected on a dry run', async () => {
      const { tmp, inputPath } = setup();
      try {
        const result = await scaffolder.generateAll(inputPath, tmp, {
          includeRegs: false,
          includeTestbench: false,
          targets: [],
          hdlLanguage: 'vhdl',
          dryRun: true,
        });

        expect(result.success).toBe(true);
        const rendered = result.generatedContents?.['rtl/locked.vhd'];
        expect(rendered).toBeDefined();
        expect(rendered).not.toBe('-- hand-authored\n');
        expect(result.protectedPaths).toContain('rtl/locked.vhd');
      } finally {
        fs2.rmSync(tmp, { recursive: true, force: true });
      }
    });

    it('never writes it without an explicit staging choice', async () => {
      const { tmp, inputPath, corePath } = setup();
      try {
        const writeFileMock = fs.writeFile as unknown as jest.Mock;
        writeFileMock.mockClear();
        const result = await scaffolder.generateAll(inputPath, tmp, {
          includeRegs: false,
          includeTestbench: false,
          targets: [],
          hdlLanguage: 'vhdl',
        });

        expect(result.success).toBe(true);
        expect(result.files?.['rtl/locked.vhd']).toBeUndefined();
        expect(writeFileMock.mock.calls.some((call) => String(call[0]) === corePath)).toBe(false);
        expect(fs2.readFileSync(corePath, 'utf8')).toBe('-- hand-authored\n');
      } finally {
        fs2.rmSync(tmp, { recursive: true, force: true });
      }
    });
  });

  it('records generation baselines for written files only, not skipped protected files (issue #236)', async () => {
    const tmp = fs2.mkdtempSync(path.join(os.tmpdir(), 'ipcraft-scaffolder-baseline-'));
    try {
      fs2.mkdirSync(path.join(tmp, 'rtl'), { recursive: true });
      fs2.writeFileSync(path.join(tmp, 'rtl', 'extra.vhd'), '-- hand-authored\n');
      const inputPath = path.join(tmp, 'base.ip.yml');
      fs2.writeFileSync(
        inputPath,
        [
          'vlnv:',
          '  vendor: test',
          '  library: lib',
          '  name: base',
          '  version: 1.0.0',
          'apiVersion: "1.0"',
          'clocks:',
          '  - name: clk',
          '    direction: in',
          'busInterfaces: []',
          'fileSets:',
          '  - name: RTL_Sources',
          '    files:',
          '      - path: rtl/extra.vhd',
          '        type: vhdl',
        ].join('\n')
      );

      const writeFileMock = fs.writeFile as unknown as jest.Mock;
      writeFileMock.mockClear();
      // In-place run: rtl/extra.vhd is read verbatim, protected, and already on disk.
      const result = await scaffolder.generateAll(inputPath, tmp, {
        includeRegs: false,
        includeTestbench: false,
        targets: [],
        hdlLanguage: 'vhdl',
      });

      expect(result.success).toBe(true);
      expect(result.generatedContents?.['rtl/extra.vhd']).toBeDefined();
      expect(result.files?.['rtl/extra.vhd']).toBeUndefined();
      const written = Object.keys(result.files ?? {});
      expect(written.length).toBeGreaterThan(0);

      const baselineRoot = path.join(tmp, '.ipcraft', 'baseline');
      const baselineWrites = writeFileMock.mock.calls.filter((call) =>
        String(call[0]).startsWith(baselineRoot + path.sep)
      );
      const baselined = baselineWrites.map((call) =>
        path.relative(baselineRoot, String(call[0])).split(path.sep).join('/')
      );
      expect([...baselined].sort()).toEqual([...written].sort());
      for (const call of baselineWrites) {
        const rel = path.relative(baselineRoot, String(call[0])).split(path.sep).join('/');
        expect(call[1]).toBe(result.generatedContents?.[rel]);
      }
      expect(written.some((p) => p.includes('.ipcraft'))).toBe(false);
    } finally {
      fs2.rmSync(tmp, { recursive: true, force: true });
    }
  });

  it('logs and survives a baseline-write failure (issue #236)', async () => {
    const tmp = fs2.mkdtempSync(path.join(os.tmpdir(), 'ipcraft-scaffolder-baseline-fail-'));
    const writeFileMock = fs.writeFile as unknown as jest.Mock;
    try {
      const inputPath = path.join(tmp, 'base.ip.yml');
      fs2.writeFileSync(
        inputPath,
        [
          'vlnv:',
          '  vendor: test',
          '  library: lib',
          '  name: base',
          '  version: 1.0.0',
          'apiVersion: "1.0"',
          'clocks:',
          '  - name: clk',
          '    direction: in',
          'busInterfaces: []',
        ].join('\n')
      );
      const baselineRoot = path.join(tmp, '.ipcraft', 'baseline');
      writeFileMock.mockImplementation(async (target: unknown) => {
        if (String(target).startsWith(baselineRoot + path.sep)) {
          throw new Error('disk full');
        }
      });
      (logger.warn as jest.Mock).mockClear();

      const result = await scaffolder.generateAll(inputPath, tmp, {
        includeRegs: false,
        includeTestbench: false,
        targets: [],
        hdlLanguage: 'vhdl',
      });

      expect(result.success).toBe(true);
      expect(logger.warn).toHaveBeenCalledWith(
        expect.stringContaining('Failed to write generation baselines: disk full')
      );
    } finally {
      writeFileMock.mockReset();
      writeFileMock.mockResolvedValue(undefined);
      fs2.rmSync(tmp, { recursive: true, force: true });
    }
  });

  it('still references a managed-top file in vendor packaging RTL file lists (issue #75)', async () => {
    // Even though the top is never scaffolded, vendor packaging (component.xml, hw.tcl,
    // project TCLs) must still pick it up from fileSets so the hand-authored top is part of
    // the compile order and referenced as the top-level entity.
    const tmp = fs2.mkdtempSync(path.join(os.tmpdir(), 'ipcraft-scaffolder-managed-top-pkg-'));
    try {
      fs2.mkdirSync(path.join(tmp, 'rtl'), { recursive: true });
      fs2.writeFileSync(
        path.join(tmp, 'rtl', 'blinker.sv'),
        ['module blinker(input logic clk);', 'endmodule'].join('\n')
      );
      const inputPath = path.join(tmp, 'blinker.ip.yml');
      fs2.writeFileSync(
        inputPath,
        [
          'vlnv:',
          '  vendor: test',
          '  library: lib',
          '  name: blinker',
          '  version: 1.0.0',
          'apiVersion: "1.0"',
          'scaffold_pack: builtin-minimal',
          'clocks:',
          '  - name: clk',
          '    direction: in',
          'busInterfaces: []',
          'fileSets:',
          '  - name: RTL_Sources',
          '    files:',
          '      - path: rtl/blinker.sv',
          '        type: systemverilog',
          '        managed: false',
        ].join('\n')
      );

      const outputDir = tmp;
      const result = await scaffolder.generateAll(inputPath, outputDir, {
        includeRegs: false,
        includeTestbench: false,
        targets: ['vivado'],
        hdlLanguage: 'systemverilog',
      });

      expect(result.success).toBe(true);
      const componentXml = (fs.writeFile as unknown as jest.Mock).mock.calls.find((call) =>
        posix(call[0]).includes('xilinx/component.xml')
      )?.[1] as string;
      expect(componentXml).toBeDefined();
      expect(componentXml).toContain('rtl/blinker.sv');
    } finally {
      fs2.rmSync(tmp, { recursive: true, force: true });
    }
  });

  it('honours simulation.topLevel to target a board wrapper in the generated cocotb Makefile (issue #78)', async () => {
    const tmp = fs2.mkdtempSync(path.join(os.tmpdir(), 'ipcraft-scaffolder-sim-toplevel-'));
    try {
      const inputPath = path.join(tmp, 'led_blink.ip.yml');
      fs2.writeFileSync(
        inputPath,
        [
          'vlnv:',
          '  vendor: test',
          '  library: lib',
          '  name: led_blink',
          '  version: 1.0.0',
          'apiVersion: "1.0"',
          'scaffold_pack: builtin-minimal',
          'clocks:',
          '  - name: clk',
          '    direction: in',
          'busInterfaces: []',
          'simulation:',
          '  topLevel: de10_nano_top',
        ].join('\n')
      );

      const outputDir = path.join(tmp, 'out');
      const result = await scaffolder.generateAll(inputPath, outputDir, {
        includeRegs: false,
        includeTestbench: true,
        targets: [],
      });

      expect(result.success).toBe(true);
      const makefile = result.generatedContents?.['tb/Makefile'];
      expect(makefile).toBeDefined();
      expect(makefile).toContain('TOPLEVEL = de10_nano_top');
    } finally {
      fs2.rmSync(tmp, { recursive: true, force: true });
    }
  });

  it('defaults the cocotb Makefile TOPLEVEL to the IP core name without simulation.topLevel (issue #78)', async () => {
    const tmp = fs2.mkdtempSync(path.join(os.tmpdir(), 'ipcraft-scaffolder-sim-toplevel-default-'));
    try {
      const inputPath = path.join(tmp, 'led_blink.ip.yml');
      fs2.writeFileSync(
        inputPath,
        [
          'vlnv:',
          '  vendor: test',
          '  library: lib',
          '  name: led_blink',
          '  version: 1.0.0',
          'apiVersion: "1.0"',
          'scaffold_pack: builtin-minimal',
          'clocks:',
          '  - name: clk',
          '    direction: in',
          'busInterfaces: []',
        ].join('\n')
      );

      const outputDir = path.join(tmp, 'out');
      const result = await scaffolder.generateAll(inputPath, outputDir, {
        includeRegs: false,
        includeTestbench: true,
        targets: [],
      });

      expect(result.success).toBe(true);
      const makefile = result.generatedContents?.['tb/Makefile'];
      expect(makefile).toBeDefined();
      expect(makefile).toContain('TOPLEVEL = led_blink');
    } finally {
      fs2.rmSync(tmp, { recursive: true, force: true });
    }
  });

  it('includes hand-authored fileSets RTL files in the testbench Makefile alongside generated ones', async () => {
    // Same class of bug as issue #43, but in the cocotb Makefile: cocotb_makefile.j2's
    // {% if rtl_source_files %} / {% else %} was all-or-nothing, so declaring even one
    // custom file in fileSets (without also re-listing every generated file) used to make
    // the Makefile drop the scaffold-pack-generated sources from the simulation build.
    const tmp = fs2.mkdtempSync(path.join(os.tmpdir(), 'ipcraft-scaffolder-tb-userfile-'));
    try {
      fs2.mkdirSync(path.join(tmp, 'rtl'), { recursive: true });
      fs2.writeFileSync(
        path.join(tmp, 'rtl', 'my_custom_logic.vhd'),
        [
          'entity my_custom_logic is',
          'end entity my_custom_logic;',
          'architecture rtl of my_custom_logic is',
          'begin',
          'end architecture rtl;',
        ].join('\n')
      );

      const inputPath = path.join(tmp, 'tb_user_core.ip.yml');
      fs2.writeFileSync(
        inputPath,
        [
          'vlnv:',
          '  vendor: test',
          '  library: lib',
          '  name: tb_user_core',
          '  version: 1.0.0',
          'clocks:',
          '  - name: clk',
          '    direction: in',
          'busInterfaces: []',
          'fileSets:',
          '  - name: RTL_Sources',
          '    files:',
          '      - path: rtl/my_custom_logic.vhd',
          '        type: vhdl',
          '        managed: false',
        ].join('\n')
      );

      // Scaffold into the same directory the .ip.yml and rtl/ live in (the common layout),
      // so the fileSets-declared custom file's path is a simple sibling of the generated one.
      const outputDir = tmp;
      const result = await scaffolder.generateAll(inputPath, outputDir, {
        includeRegs: false,
        includeTestbench: true,
        targets: [],
      });

      expect(result.success).toBe(true);

      const makefile = (fs.writeFile as unknown as jest.Mock).mock.calls.find((call) =>
        posix(call[0]).includes('tb/Makefile')
      )?.[1] as string;
      expect(makefile).toBeDefined();
      expect(makefile).toContain('VHDL_SOURCES += $(BASE_DIR)/rtl/my_custom_logic.vhd');
      expect(makefile).toContain('VHDL_SOURCES += $(BASE_DIR)/rtl/tb_user_core.vhd');
    } finally {
      fs2.rmSync(tmp, { recursive: true, force: true });
    }
  });

  it('does not compile board-level HDL declared in the Integration file set', async () => {
    const inputPath = '/workspace/example/core.ip.yml';
    const outputDir = '/workspace/example';
    const paths = await collectRtlAbsPaths(
      { 'rtl/core.vhd': '' },
      {
        fileSets: [
          {
            name: 'RTL_Sources',
            files: [{ path: 'rtl/user_logic.vhd', type: 'vhdl', managed: false }],
          },
          {
            name: 'Integration',
            files: [{ path: 'altera/hdl/board_top.vhd', type: 'vhdl', managed: false }],
          },
        ],
      },
      inputPath,
      outputDir
    );

    expect(paths).toContain(path.resolve('/workspace/example/rtl/core.vhd'));
    expect(paths).toContain(path.resolve('/workspace/example/rtl/user_logic.vhd'));
    expect(paths).not.toContain(path.resolve('/workspace/example/altera/hdl/board_top.vhd'));
  });

  it('handles generation failure gracefully', async () => {
    // Force an error by passing a non-existent input path
    const result = await scaffolder.generateAll('/non/existent.yml', '/out');

    expect(result.success).toBe(false);
    expect(result.error).toBeDefined();
    expect(logger.error).toHaveBeenCalled();
  });

  it('emits syntactically valid VHDL for an Avalon-MM slave with no useOptionalPorts (regression)', async () => {
    // Every port in avalon_mm.yml is presence:optional (no mandatory ports), so
    // omitting useOptionalPorts entirely yields an empty bus_ports list for the
    // template context. bus_avmm.vhdl.j2 used `{% if bus_ports %}` to guard the
    // port-list block; Nunjucks treats an empty array as truthy (JS semantics,
    // unlike Jinja2/Python), so the guard fired anyway, the for-loop rendered
    // nothing, and the block's static trailing `;` was emitted with no port
    // declarations before it -- invalid VHDL (a bare `;` inside the entity's
    // port list).
    const inputPath = path.resolve(__dirname, '../../fixtures/avmm-no-optional-ports.ip.yml');
    const outputDir = '/tmp/test-output-avmm-no-optional-ports';

    const result = await scaffolder.generateAll(inputPath, outputDir, {
      includeRegs: true,
      includeTestbench: false,
      targets: [],
      hdlLanguage: 'vhdl',
      scaffoldPack: 'builtin-ipcraft',
    });

    expect(result.success).toBe(true);

    const vhdlContent = (fs.writeFile as unknown as jest.Mock).mock.calls.find((call) =>
      call[0].includes('_avmm.vhd')
    )?.[1];
    expect(vhdlContent).toBeDefined();
    // No line may consist solely of a semicolon -- the exact shape of the bug.
    expect(vhdlContent).not.toMatch(/^\s*;\s*$/m);
    // With zero bus ports the whole guarded block (including its header
    // comment) must be suppressed, not just the for-loop body.
    expect(vhdlContent).not.toContain('-- Avalon-MM Slave Interface');
  });

  it('generates a cocotb verification manifest from the normalized memory map', async () => {
    const inputPath = path.resolve(__dirname, '../../fixtures/sample-ipcore.yml');
    const outputDir = '/tmp/test-output-verification-manifest';

    const result = await scaffolder.generateAll(inputPath, outputDir, {
      includeRegs: true,
      includeTestbench: true,
      targets: [],
      scaffoldPack: 'builtin-ipcraft',
    });

    expect(result.success).toBe(true);

    const manifestContent = (fs.writeFile as unknown as jest.Mock).mock.calls.find((call) =>
      call[0].includes('verification_manifest.json')
    )?.[1];
    expect(manifestContent).toBeDefined();
    const manifest = JSON.parse(manifestContent);
    expect(manifest.source).toEqual({
      model: 'normalizedMemoryMap',
      provenance: 'spec',
    });
    expect(manifest.registers.length).toBeGreaterThan(0);
    expect(manifest.registers[0]).toEqual(
      expect.objectContaining({
        name: expect.any(String),
        offset: expect.any(Number),
        resetValue: expect.any(Number),
        readableMask: expect.any(Number),
        writableMask: expect.any(Number),
      })
    );
  });

  it('generates a Quartus .sdc with create_clock on its own line (regression)', async () => {
    // quartus_sdc.j2's clock-comment line used an inline
    // `{% if clock.frequency %} — {{ clock.frequency }}{% endif %}` whose
    // trailing `{% endif %}` had its newline consumed by trimBlocks: true
    // (this repo's own documented gotcha, see AGENTS.md) -- the following
    // `create_clock ...` line was merged onto the same (comment) line and
    // silently swallowed as part of the Tcl comment, so the constraint was
    // never actually applied. Confirmed on a real Quartus 25.1std run: the
    // affected project reported "Design is not fully constrained for setup
    // requirements" and negative timing slack.
    const tmpPath = require('path').join(
      require('os').tmpdir(),
      `ipcraft_sdc_test_${Date.now()}.ip.yml`
    );
    const yaml = [
      'vlnv:',
      '  vendor: test',
      '  library: lib',
      '  name: sdc_core',
      '  version: 1.0.0',
      'clocks:',
      '  - name: clk',
      '    direction: in',
      '    frequency: 50MHz',
    ].join('\n');

    const realFs = jest.requireActual('fs/promises') as typeof import('fs/promises');
    await realFs.writeFile(tmpPath, yaml, 'utf-8');

    try {
      const result = await scaffolder.generateAll(tmpPath, '/tmp/test-output-sdc', {
        targets: ['quartus'],
        includeQuartusProject: true,
        quartusDevice: '5CSEBA6U23I7',
      });
      expect(result.success).toBe(true);

      const sdcContent = (fs.writeFile as unknown as jest.Mock).mock.calls.find((call) =>
        call[0].endsWith('.sdc')
      )?.[1];
      expect(sdcContent).toBeDefined();
      expect(sdcContent).toMatch(/^create_clock -period 20\.000 -name clk/m);
      expect(sdcContent).not.toContain('50MHzcreate_clock');

      // Second, related bug: IPCraft's Build runs the project Tcl with cwd
      // altera/build/, so the QSF is created in build/ while the .sdc is
      // written one level up in altera/. A bare `SDC_FILE sdc_core.sdc` made
      // Quartus report "Synopsys Design Constraints File file not found" and
      // constrain clk at the 1 GHz default; the path must climb out of build/.
      const projectTclContent = (fs.writeFile as unknown as jest.Mock).mock.calls.find((call) =>
        call[0].endsWith('_project.tcl')
      )?.[1];
      expect(projectTclContent).toBeDefined();
      expect(projectTclContent).toContain(
        'set_global_assignment -name SDC_FILE [file join .. sdc_core.sdc]'
      );
      // Without this the reports land in altera/build/ instead of the
      // altera/build/output_files/ that ReportParser reads.
      expect(projectTclContent).toContain(
        'set_global_assignment -name PROJECT_OUTPUT_DIRECTORY output_files'
      );
    } finally {
      await realFs.unlink(tmpPath).catch(() => {});
    }
  });

  it('gates HDL input-version assignments on the actual RTL languages (issue #76)', async () => {
    // quartus_project.tcl.j2 unconditionally emitted VHDL_INPUT_VERSION VHDL_2008
    // even for a pure-SystemVerilog design. The Quartus toolchain now derives
    // has_vhdl / has_sv from rtl_files (with a fallback to is_systemverilog when
    // rtl_files is empty) so an SV project emits VERILOG_INPUT_VERSION
    // SYSTEMVERILOG_2005, a VHDL project keeps VHDL_INPUT_VERSION VHDL_2008, and
    // a mixed-language project sets both. Note: the issue proposed
    // SYSTEMVERILOG_INPUT_VERSION SYSTEMVERILOG_2012, but Quartus 23.1std rejects
    // that assignment name ("Illegal assignment"); the legal equivalent is
    // VERILOG_INPUT_VERSION SYSTEMVERILOG_2005.
    const baseYaml = [
      'vlnv:',
      '  vendor: test',
      '  library: lib',
      '  name: hdlver_core',
      '  version: 1.0.0',
      'clocks:',
      '  - name: clk',
      '    direction: in',
    ].join('\n');

    const runFor = async (hdlLanguage: 'vhdl' | 'systemverilog') => {
      const tmpPath = path.join(os.tmpdir(), `ipcraft_hdlver_${hdlLanguage}_${Date.now()}.ip.yml`);
      await (jest.requireActual('fs/promises') as typeof import('fs/promises')).writeFile(
        tmpPath,
        baseYaml,
        'utf-8'
      );
      try {
        const result = await scaffolder.generateAll(tmpPath, '/tmp/test-output-hdlver', {
          targets: ['quartus'],
          includeQuartusProject: true,
          quartusDevice: '5CSEBA6U23I7',
          hdlLanguage,
        });
        expect(result.success).toBe(true);
        return (fs.writeFile as unknown as jest.Mock).mock.calls
          .filter((call) => String(call[0]).endsWith('_project.tcl'))
          .pop()?.[1] as string;
      } finally {
        await (jest.requireActual('fs/promises') as typeof import('fs/promises'))
          .unlink(tmpPath)
          .catch(() => {});
      }
    };

    const svTcl = await runFor('systemverilog');
    expect(svTcl).toBeDefined();
    expect(svTcl).toContain('set_global_assignment -name VERILOG_INPUT_VERSION SYSTEMVERILOG_2005');
    expect(svTcl).not.toContain('VHDL_INPUT_VERSION');

    const vhdlTcl = await runFor('vhdl');
    expect(vhdlTcl).toBeDefined();
    expect(vhdlTcl).toContain('set_global_assignment -name VHDL_INPUT_VERSION VHDL_2008');
    expect(vhdlTcl).not.toContain('VERILOG_INPUT_VERSION');

    // Mixed-language: SV top (generated by the scaffold pack) plus a hand-authored
    // VHDL file declared in .ip.yml fileSets with managed: false. collectRtlFiles
    // merges generated + fileSets entries, so rtl_files contains both a .sv and a
    // .vhd — the project must therefore emit BOTH input-version assignments.
    const mixedTmp = fs2.mkdtempSync(path.join(os.tmpdir(), 'ipcraft-mixed-'));
    try {
      fs2.mkdirSync(path.join(mixedTmp, 'rtl'), { recursive: true });
      fs2.writeFileSync(
        path.join(mixedTmp, 'rtl', 'mixed_helper.vhd'),
        [
          'entity mixed_helper is',
          'end entity mixed_helper;',
          'architecture rtl of mixed_helper is',
          'begin',
          'end architecture rtl;',
        ].join('\n')
      );
      const mixedYaml = [
        ...baseYaml.split('\n'),
        'busInterfaces: []',
        'fileSets:',
        '  - name: RTL_Sources',
        '    files:',
        '      - path: rtl/mixed_helper.vhd',
        '        type: vhdl',
        '        managed: false',
      ].join('\n');
      const mixedPath = path.join(mixedTmp, 'mixed_core.ip.yml');
      fs2.writeFileSync(mixedPath, mixedYaml, 'utf-8');

      const mixedResult = await scaffolder.generateAll(mixedPath, mixedTmp, {
        targets: ['quartus'],
        includeQuartusProject: true,
        quartusDevice: '5CSEBA6U23I7',
        hdlLanguage: 'systemverilog',
      });
      expect(mixedResult.success).toBe(true);

      const mixedTcl = (fs.writeFile as unknown as jest.Mock).mock.calls
        .filter((call) => String(call[0]).endsWith('_project.tcl'))
        .pop()?.[1] as string;
      expect(mixedTcl).toBeDefined();
      expect(mixedTcl).toContain('set_global_assignment -name VHDL_INPUT_VERSION VHDL_2008');
      expect(mixedTcl).toContain(
        'set_global_assignment -name VERILOG_INPUT_VERSION SYSTEMVERILOG_2005'
      );
      // Both RTL files are listed under their correct HDL_FILE/SYSTEMVERILOG_FILE assignment.
      expect(mixedTcl).toContain('SYSTEMVERILOG_FILE');
      expect(mixedTcl).toContain('VHDL_FILE');
    } finally {
      fs2.rmSync(mixedTmp, { recursive: true, force: true });
    }
  });

  it('drops Avalon-MM header clause for bus-less IPs and gates derive_pll_clocks (issue #77)', async () => {
    // altera_hw_tcl.j2 unconditionally printed the header comment
    // "Provides component integration ... with Avalon-MM slave interface for
    // register access." even for components with no memory-mapped slave (e.g.
    // a design with only a clock, a reset, and one LED conduit). The header
    // is now gated on `has_memory_mapped_slave` so bus-less components drop
    // the Avalon-MM clause. Separately, quartus_sdc.j2 emitted
    // `derive_pll_clocks -create_base_clocks` on every design even when no PLL
    // was instantiated (Quartus then warns: "derive_pll_clocks is ignored
    // because no PLLs were found"). The SDC template now gates the command
    // behind `has_pll`, derived by detectPll() from any RTL/fileset path
    // containing "pll" (case-insensitive) — a no-PLL design's SDC no longer
    // carries the command.
    const tmpPath = path.join(os.tmpdir(), `ipcraft_issue77_${Date.now()}.ip.yml`);
    const yaml = [
      'vlnv:',
      '  vendor: test',
      '  library: lib',
      '  name: busless_core',
      '  version: 1.0.0',
      'clocks:',
      '  - name: clk',
      '    direction: in',
      '    frequency: 50MHz',
      'resets:',
      '  - name: rst',
      '    direction: in',
      '    polarity: activeHigh',
      'ports:',
      '  - name: led',
      '    direction: out',
    ].join('\n');

    const realFs = jest.requireActual('fs/promises') as typeof import('fs/promises');
    await realFs.writeFile(tmpPath, yaml, 'utf-8');

    try {
      const result = await scaffolder.generateAll(tmpPath, '/tmp/test-output-issue77', {
        targets: ['quartus'],
        includeQuartusProject: true,
        quartusDevice: '5CSEBA6U23I7',
      });
      expect(result.success).toBe(true);

      const findContent = (suffix: string) =>
        (fs.writeFile as unknown as jest.Mock).mock.calls
          .filter((call) => String(call[0]).endsWith(suffix))
          .pop()?.[1] as string | undefined;

      // Acceptance criterion 1: bus-less _hw.tcl header drops the Avalon-MM clause.
      const hwTcl = findContent('_hw.tcl');
      expect(hwTcl).toBeDefined();
      expect(hwTcl).toContain(
        '# Provides component integration for Altera Quartus Platform Designer (Qsys)'
      );
      expect(hwTcl).not.toContain('Avalon-MM slave');
      expect(hwTcl).not.toContain('register access');

      // Acceptance criterion 2: no-PLL design's SDC does not emit derive_pll_clocks.
      const sdc = findContent('.sdc');
      expect(sdc).toBeDefined();
      expect(sdc).not.toContain('derive_pll_clocks');
      // derive_clock_uncertainty is unconditional and remains.
      expect(sdc).toContain('derive_clock_uncertainty');
      // The create_clock constraint is still applied (regression guard).
      expect(sdc).toMatch(/create_clock -period 20\.000 -name clk/);
    } finally {
      await realFs.unlink(tmpPath).catch(() => {});
    }
  });

  it('emits derive_pll_clocks only when an RTL path contains "pll" (issue #77)', async () => {
    // detectPll() walks opts.rtlFiles + ipCoreData.fileSets for any path
    // matching /pll/i. A design that declares a `pll_clock_gen.sv` source
    // under fileSets (managed: false, hand-authored) must keep
    // `derive_pll_clocks -create_base_clocks` in the generated SDC; a sibling
    // design with no PLL-typed source must not.
    const baseYaml = [
      'vlnv:',
      '  vendor: test',
      '  library: lib',
      '  name: pll_core',
      '  version: 1.0.0',
      'clocks:',
      '  - name: clk',
      '    direction: in',
      '    frequency: 50MHz',
    ].join('\n');

    const tmpDir = fs2.mkdtempSync(path.join(os.tmpdir(), 'ipcraft-pll-'));
    try {
      fs2.mkdirSync(path.join(tmpDir, 'rtl'), { recursive: true });
      fs2.writeFileSync(
        path.join(tmpDir, 'rtl', 'my_pll.sv'),
        [
          '// Fake PLL wrapper — file name triggers detectPll() heuristic.',
          'module my_pll(input clk, output pll_clk);',
          'endmodule',
        ].join('\n')
      );
      const yaml = [
        ...baseYaml.split('\n'),
        'fileSets:',
        '  - name: RTL_Sources',
        '    files:',
        '      - path: rtl/my_pll.sv',
        '        type: systemverilog',
        '        managed: false',
      ].join('\n');
      const yamlPath = path.join(tmpDir, 'pll_core.ip.yml');
      fs2.writeFileSync(yamlPath, yaml, 'utf-8');

      const result = await scaffolder.generateAll(yamlPath, tmpDir, {
        targets: ['quartus'],
        includeQuartusProject: true,
        quartusDevice: '5CSEBA6U23I7',
        hdlLanguage: 'systemverilog',
      });
      expect(result.success).toBe(true);

      const sdc = (fs.writeFile as unknown as jest.Mock).mock.calls
        .filter((call) => String(call[0]).endsWith('.sdc'))
        .pop()?.[1] as string | undefined;
      expect(sdc).toBeDefined();
      // Acceptance criterion 3: PLL case keeps the command (existing behavior).
      expect(sdc).toContain('derive_pll_clocks -create_base_clocks');
    } finally {
      fs2.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it('surfaces ajv schema error when simulation.engine is invalid', async () => {
    // Write a temp fixture with an invalid simulation.engine value
    const tmpPath = require('path').join(
      require('os').tmpdir(),
      `ipcraft_schema_test_${Date.now()}.ip.yml`
    );
    const badYaml = [
      'vlnv:',
      '  vendor: test',
      '  library: lib',
      '  name: bad_core',
      '  version: 1.0.0',
      'simulation:',
      '  engine: typo',
    ].join('\n');

    const realFs = jest.requireActual('fs/promises') as typeof import('fs/promises');
    await realFs.writeFile(tmpPath, badYaml, 'utf-8');

    try {
      const result = await scaffolder.generateAll(tmpPath, '/tmp/bad-out');
      expect(result.success).toBe(false);
      expect(result.error).toContain('simulation.engine');
    } finally {
      await realFs.unlink(tmpPath).catch(() => {});
    }
  });

  it('accepts hand-written HDL parameter types and emits them as natural (issue #24)', async () => {
    // A user-authored `dataType: positive` must not fail schema validation; it is
    // canonicalised to `natural` and surfaces as a `natural` VHDL generic.
    const tmpPath = path.join(os.tmpdir(), `ipcraft_positive_${Date.now()}.ip.yml`);
    const yaml = [
      'vlnv:',
      '  vendor: test',
      '  library: lib',
      '  name: positive_core',
      '  version: 1.0.0',
      'parameters:',
      '  - name: PDA_DATA_WIDTH',
      '    dataType: positive',
      '    value: 64',
      'clocks:',
      '  - name: Clk',
      '    direction: in',
      'busInterfaces: []',
    ].join('\n');

    const realFs = jest.requireActual('fs/promises') as typeof import('fs/promises');
    await realFs.writeFile(tmpPath, yaml, 'utf-8');

    try {
      const result = await scaffolder.generateAll(tmpPath, '/tmp/positive-out', {
        includeRegs: false,
        includeTestbench: false,
        targets: [],
      });

      expect(result.success).toBe(true);

      const vhdlContent = (fs.writeFile as unknown as jest.Mock).mock.calls.find((call) =>
        posix(call[0]).includes('rtl/positive_core.vhd')
      )?.[1] as string;
      expect(vhdlContent).toContain('PDA_DATA_WIDTH : natural := 64');
    } finally {
      await realFs.unlink(tmpPath).catch(() => {});
    }
  });

  it('emits an Author header line and Platform Designer AUTHOR property when author is set, and falls back to vendor when unset (issue #86)', async () => {
    const writeMock = fs.writeFile as unknown as jest.Mock;
    const findContent = (needle: string): string =>
      writeMock.mock.calls.find((call) => posix(call[0]).includes(needle))?.[1] as string;

    const realFs = jest.requireActual('fs/promises') as typeof import('fs/promises');
    const tmpWithAuthor = path.join(os.tmpdir(), `ipcraft_author_${Date.now()}.ip.yml`);
    const tmpWithoutAuthor = path.join(os.tmpdir(), `ipcraft_noauthor_${Date.now()}.ip.yml`);
    await realFs.writeFile(
      tmpWithAuthor,
      [
        'vlnv:',
        '  vendor: acme',
        '  library: lib',
        '  name: authored_core',
        '  version: 1.0.0',
        'author: Jane Doe',
        'busInterfaces: []',
      ].join('\n'),
      'utf-8'
    );
    await realFs.writeFile(
      tmpWithoutAuthor,
      [
        'vlnv:',
        '  vendor: acme',
        '  library: lib',
        '  name: unauthored_core',
        '  version: 1.0.0',
        'busInterfaces: []',
      ].join('\n'),
      'utf-8'
    );

    try {
      const withAuthorResult = await scaffolder.generateAll(tmpWithAuthor, '/tmp/author-out', {
        includeRegs: false,
        includeTestbench: false,
        targets: ['quartus'],
        scaffoldPack: 'builtin-minimal',
      });
      expect(withAuthorResult.success).toBe(true);

      expect(findContent('rtl/authored_core.vhd')).toContain('-- Author: Jane Doe');
      expect(findContent('authored_core_hw.tcl')).toContain(
        'set_module_property AUTHOR "Jane Doe"'
      );

      const withoutAuthorResult = await scaffolder.generateAll(
        tmpWithoutAuthor,
        '/tmp/noauthor-out',
        {
          includeRegs: false,
          includeTestbench: false,
          targets: ['quartus'],
          scaffoldPack: 'builtin-minimal',
        }
      );
      expect(withoutAuthorResult.success).toBe(true);

      expect(findContent('rtl/unauthored_core.vhd')).not.toContain('-- Author:');
      // Falls back to vendor when author is unset, preserving the pre-existing
      // Platform Designer AUTHOR-property behavior.
      expect(findContent('unauthored_core_hw.tcl')).toContain('set_module_property AUTHOR "acme"');
    } finally {
      await realFs.unlink(tmpWithAuthor).catch(() => {});
      await realFs.unlink(tmpWithoutAuthor).catch(() => {});
    }
  });

  it('generates _hw.tcl with parameterized conduit interfaces correctly', async () => {
    // BusLibraryService mock returns xcvr bus definition with string-width ports
    (BusLibraryService as jest.Mock).mockImplementation(() =>
      createBusLibraryServiceMock(
        {},
        {
          Xcvr: {
            busType: { vendor: 'user', library: 'busif', name: 'xcvr', version: '1.0' },
            ports: [
              { name: 'tx_data', presence: 'required', direction: 'out', width: 'XCVR_DW' },
              { name: 'tx_k', presence: 'required', direction: 'out', width: 'XCVR_KW' },
            ],
          },
        }
      )
    );
    scaffolder = new IpCoreScaffolder(logger, loader, resourceRoots);

    const inputPath = path.resolve(__dirname, '../../fixtures/xcvr-ipcore.yml');

    const result = await scaffolder.generateAll(inputPath, '/tmp/xcvr-gen', {
      targets: ['quartus'],
      includeVhdl: false,
      includeRegs: false,
      includeTestbench: false,
    });

    expect(result.success).toBe(true);

    const tclContent = (fs.writeFile as unknown as jest.Mock).mock.calls.find((call) =>
      String(call[0]).includes('xcvr_core_hw.tcl')
    )?.[1] as string | undefined;

    expect(tclContent).toBeDefined();

    // ELABORATION_CALLBACK must be registered at module level when parameterized ports exist
    expect(tclContent).toContain('set_module_property ELABORATION_CALLBACK elaborate');

    // Parameterized ports must NOT appear at global scope (only non-parameterized ports do)
    expect(tclContent).not.toMatch(/^add_interface_port xcvr_if_in xcvr_if_in_tx_data/m);
    expect(tclContent).not.toMatch(/^add_interface_port xcvr_if_out xcvr_if_out_tx_data/m);
    expect(tclContent).not.toMatch(/^add_interface_port o_data/m);

    // Bug 2 fix: conduit interfaces always use 'end', never 'start'
    expect(tclContent).toContain('add_interface xcvr_if_in conduit end');
    expect(tclContent).toContain('add_interface xcvr_if_out conduit end');
    expect(tclContent).not.toContain('conduit start');

    // elaborate proc uses add_interface_port (not deprecated set_port_property WIDTH)
    expect(tclContent).toContain('proc elaborate {');
    expect(tclContent).not.toContain('set_port_property');
    expect(tclContent).toContain(
      'add_interface_port xcvr_if_in xcvr_if_in_tx_data tx_data Input [get_parameter_value XCVR_DW]'
    );
    expect(tclContent).toContain(
      'add_interface_port xcvr_if_out xcvr_if_out_tx_data tx_data Output [get_parameter_value XCVR_DW]'
    );
    expect(tclContent).toContain(
      'add_interface_port xcvr_if_out xcvr_if_out_tx_k tx_k Output [get_parameter_value XCVR_KW]'
    );
    expect(tclContent).toContain(
      'add_interface_port o_data o_data o_data Output [get_parameter_value DATA_WIDTH]'
    );
  });

  it('writes lowercase Platform Designer roles for AXI ports in _hw.tcl', async () => {
    const inputPath = path.resolve(__dirname, '../../fixtures/sample-ipcore.yml');
    const result = await scaffolder.generateAll(inputPath, '/tmp/axi-roles', {
      targets: ['quartus'],
      includeRegs: false,
      includeTestbench: false,
    });

    expect(result).toMatchObject({ success: true });
    const tclContent = (fs.writeFile as unknown as jest.Mock).mock.calls.find((call) =>
      String(call[0]).endsWith('sample_core_hw.tcl')
    )?.[1] as string | undefined;
    expect(tclContent).toBeDefined();
    // Platform Designer only knows lowercase AXI roles; AWADDR is an "unknown type".
    expect(tclContent).toMatch(/^add_interface_port S_AXI s_axi_awaddr awaddr Input /m);
    expect(tclContent).toMatch(/^add_interface_port S_AXI s_axi_wdata wdata Input /m);
    expect(tclContent).not.toMatch(/^\s*add_interface_port S_AXI \S+ [A-Z]/m);
  });

  it('elaborates the derived Avalon-ST symbolsPerBeat from a parameterized data width in _hw.tcl', async () => {
    const tmpPath = path.join(os.tmpdir(), `ipcraft_avst_symbols_${Date.now()}.ip.yml`);
    const yaml = [
      'vlnv:',
      '  vendor: test',
      '  library: lib',
      '  name: avst_core',
      '  version: 1.0.0',
      'parameters:',
      '  - name: ST_DATA_W',
      '    dataType: integer',
      '    value: 64',
      'clocks:',
      '  - name: clk',
      '    direction: in',
      'resets:',
      '  - name: rst',
      '    direction: in',
      '    polarity: activeHigh',
      'busInterfaces:',
      '  - name: SRC_ST',
      '    type: ipcraft:busif:avalon_st:1.0',
      '    mode: source',
      '    physicalPrefix: src_st_',
      '    portWidthOverrides:',
      '      data: ST_DATA_W',
    ].join('\n');
    const realFs = jest.requireActual('fs/promises') as typeof import('fs/promises');
    await realFs.writeFile(tmpPath, yaml, 'utf-8');

    try {
      const result = await scaffolder.generateAll(tmpPath, '/tmp/avst-symbols', {
        targets: ['quartus'],
        includeVhdl: false,
        includeRegs: false,
        includeTestbench: false,
      });
      expect(result.success).toBe(true);

      const tclContent = (fs.writeFile as unknown as jest.Mock).mock.calls.find((call) =>
        String(call[0]).endsWith('avst_core_hw.tcl')
      )?.[1] as string | undefined;
      expect(tclContent).toBeDefined();
      expect(tclContent).toContain('set_module_property ELABORATION_CALLBACK elaborate');
      // Static value matches the default width (64 / 8-bit symbols).
      expect(tclContent).toContain('set_interface_property SRC_ST symbolsPerBeat 8');
      expect(tclContent).toContain(
        '    set_interface_property SRC_ST symbolsPerBeat [expr [get_parameter_value ST_DATA_W]/8]'
      );
    } finally {
      await realFs.unlink(tmpPath).catch(() => undefined);
    }
  });

  it('places arithmetic expression user ports in the elaborate proc (Rb_ByteEna pattern)', async () => {
    // No custom bus library needed — this IP has no bus interfaces.
    (BusLibraryService as jest.Mock).mockImplementation(() => createBusLibraryServiceMock());
    scaffolder = new IpCoreScaffolder(logger, loader, resourceRoots);

    const inputPath = path.resolve(__dirname, '../../fixtures/expr-ipcore.yml');

    const result = await scaffolder.generateAll(inputPath, '/tmp/expr-gen', {
      targets: ['quartus'],
      includeVhdl: false,
      includeRegs: false,
      includeTestbench: false,
    });

    expect(result.success).toBe(true);

    const tclContent = (fs.writeFile as unknown as jest.Mock).mock.calls.find((call) =>
      String(call[0]).includes('expr_core_hw.tcl')
    )?.[1] as string | undefined;

    expect(tclContent).toBeDefined();

    // ELABORATION_CALLBACK required because Rb_ByteEna width is parameterized
    expect(tclContent).toContain('set_module_property ELABORATION_CALLBACK elaborate');

    // Parameterized user port must NOT appear at global scope
    expect(tclContent).not.toMatch(/^add_interface_port Rb_ByteEna/m);

    // elaborate proc must contain add_interface_port with the TCL expression for width = N/8
    expect(tclContent).toContain('proc elaborate {');
    expect(tclContent).toContain(
      'add_interface_port Rb_ByteEna Rb_ByteEna Rb_ByteEna Output [expr [get_parameter_value AXIDATAWIDTH_G]/8]'
    );

    // Simple param reference: Rb_WrData width = AxiDataWidth_g → [get_parameter_value AXIDATAWIDTH_G]
    expect(tclContent).toContain(
      'add_interface_port Rb_WrData Rb_WrData Rb_WrData Output [get_parameter_value AXIDATAWIDTH_G]'
    );
  });

  it('merges in the cached Vivado interface catalog when it has been scanned', async () => {
    (vscode.workspace.getConfiguration as jest.Mock).mockReturnValue({
      get: (_key: string, defaultValue?: unknown) => defaultValue,
    });
    const loadFromUserPaths = jest.fn().mockResolvedValue({ sources: [], diagnostics: [] });
    (BusLibraryService as jest.Mock).mockImplementation(() =>
      createBusLibraryServiceMock({}, {}, loadFromUserPaths)
    );
    mockVivadoPathExists.mockResolvedValue(true);
    scaffolder = new IpCoreScaffolder(logger, loader, resourceRoots);

    const inputPath = path.resolve(__dirname, '../../fixtures/sample-ipcore.yml');
    await scaffolder.generateAll(inputPath, '/tmp/test-output', {
      includeRegs: false,
      includeTestbench: false,
      targets: ['vivado'],
    });

    expect(loadFromUserPaths).toHaveBeenCalledWith(
      expect.arrayContaining(['/fake/vivado/legacy/bus_definitions']),
      undefined
    );
  });

  it('loads the input-resource-pinned Vivado interface cache', async () => {
    (vscode.workspace.getConfiguration as jest.Mock).mockReturnValue({
      get: (key: string, defaultValue?: unknown) =>
        key === 'vivado.pinnedVersion' ? '2023.1' : defaultValue,
    });
    const loadFromUserPaths = jest.fn().mockResolvedValue({ sources: [], diagnostics: [] });
    (BusLibraryService as jest.Mock).mockImplementation(() =>
      createBusLibraryServiceMock({}, {}, loadFromUserPaths)
    );
    mockVivadoPathExists.mockResolvedValue(true);
    scaffolder = new IpCoreScaffolder(logger, loader, resourceRoots);
    const inputPath = path.resolve(__dirname, '../../fixtures/sample-ipcore.yml');

    await scaffolder.generateAll(inputPath, '/tmp/test-output', {
      includeRegs: false,
      includeTestbench: false,
      targets: ['vivado'],
    });

    expect(vscode.workspace.getConfiguration).toHaveBeenCalledWith(
      'ipcraft',
      expect.objectContaining({ fsPath: inputPath })
    );
    expect(mockGetVivadoInterfaceCacheDir).toHaveBeenCalledWith('2023.1');
    expect(loadFromUserPaths).toHaveBeenCalledWith(
      expect.arrayContaining(['/fake/vivado/2023.1/bus_definitions']),
      undefined
    );
  });

  it('does not include the Vivado interface cache when it has not been scanned', async () => {
    (vscode.workspace.getConfiguration as jest.Mock).mockReturnValue({
      get: (_key: string, defaultValue?: unknown) => defaultValue,
    });
    const loadFromUserPaths = jest.fn().mockResolvedValue({ sources: [], diagnostics: [] });
    (BusLibraryService as jest.Mock).mockImplementation(() =>
      createBusLibraryServiceMock({}, {}, loadFromUserPaths)
    );
    mockVivadoPathExists.mockResolvedValue(false);
    scaffolder = new IpCoreScaffolder(logger, loader, resourceRoots);

    const inputPath = path.resolve(__dirname, '../../fixtures/sample-ipcore.yml');
    await scaffolder.generateAll(inputPath, '/tmp/test-output', {
      includeRegs: false,
      includeTestbench: false,
      targets: ['vivado'],
    });

    expect(loadFromUserPaths).not.toHaveBeenCalled();
  });

  it('merges workspace bus definitions into component.xml port maps (issue #51)', async () => {
    // When WorkspaceBusDefinitionScanner returns a bus definition, ensureBusDefinitions
    // must include it in busDefinitions so renderBusInterface can emit spirit:portMaps.
    const tmp = fs2.mkdtempSync(path.join(os.tmpdir(), 'ipcraft-workspace-busdef-'));
    try {
      const inputPath = path.join(tmp, 'ws_core.ip.yml');
      fs2.writeFileSync(
        inputPath,
        [
          'vlnv:',
          '  vendor: test',
          '  library: lib',
          '  name: ws_core',
          '  version: 1.0.0',
          'clocks:',
          '  - name: clk',
          '    direction: in',
          'busInterfaces:',
          '  - name: stream_in',
          '    type: "acme.com:interface:my_proto:1.0"',
          '    mode: slave',
          '    physicalPrefix: "s_"',
          '    useOptionalPorts: []',
          '    portWidthOverrides: {}',
        ].join('\n')
      );

      const workspaceBusDef = {
        MY_PROTO: {
          busType: { vendor: 'acme.com', library: 'interface', name: 'my_proto', version: '1.0' },
          source: 'workspace' as const,
          ports: [
            { name: 'DATA', width: 32, direction: 'out' as const, presence: 'required' as const },
          ],
        },
      };
      mockWorkspaceScan.mockResolvedValue({ library: workspaceBusDef, files: [], count: 1 });

      (BusLibraryService as jest.Mock).mockImplementation(() => createBusLibraryServiceMock());
      scaffolder = new IpCoreScaffolder(logger, loader, resourceRoots);

      const result = await scaffolder.generateAll(inputPath, '/tmp/ws-bus-out', {
        includeRegs: false,
        includeTestbench: false,
        targets: ['vivado'],
      });

      expect(result.success).toBe(true);

      const componentXml = (fs.writeFile as unknown as jest.Mock).mock.calls.find((call) =>
        posix(call[0]).includes('xilinx/component.xml')
      )?.[1] as string;
      expect(componentXml).toBeDefined();
      // The bus interface must appear with port maps from the workspace bus definition
      expect(componentXml).toContain('<spirit:name>DATA</spirit:name>');
      // Workspace definitions go through the per-file loader, like the editor's
      // ImportResolver, so one invalid workspace file cannot drop the others.
      const service = (BusLibraryService as jest.Mock).mock.results.at(-1)?.value;
      expect(service.loadWorkspaceScan).toHaveBeenCalledWith(
        expect.objectContaining({ library: workspaceBusDef })
      );
    } finally {
      fs2.rmSync(tmp, { recursive: true, force: true });
    }
  });

  it('gives SLVERR priority over OKAY for unmapped reads on the AXI-Lite bus wrapper (issue #59)', async () => {
    const inputPath = path.resolve(__dirname, '../../fixtures/sample-ipcore.yml');
    const writeMock = fs.writeFile as unknown as jest.Mock;
    const findContent = (needle: string): string =>
      writeMock.mock.calls.find((call) => posix(call[0]).includes(needle))?.[1] as string;

    // rd_valid is asserted by the register bank for every rd_en, mapped or
    // not, so the read-response process must check rd_invalid_d ahead of
    // rd_valid — otherwise an unmapped read always returns OKAY instead of
    // SLVERR.
    const vhdlResult = await scaffolder.generateAll(inputPath, '/tmp/test-issue59-vhdl', {
      includeRegs: true,
      targets: ['vivado'],
      scaffoldPack: 'builtin-ipcraft',
      hdlLanguage: 'vhdl',
    });
    expect(vhdlResult.success).toBe(true);
    const vhdl = findContent('rtl/sample_core_axil.vhd');
    expect(vhdl).toBeDefined();
    const vhdlInvalidIdx = vhdl.indexOf("rd_invalid_d = '1'");
    const vhdlValidIdx = vhdl.indexOf("rd_valid = '1'");
    expect(vhdlInvalidIdx).toBeGreaterThan(-1);
    expect(vhdlValidIdx).toBeGreaterThan(-1);
    expect(vhdlInvalidIdx).toBeLessThan(vhdlValidIdx);

    writeMock.mockClear();
    const svResult = await scaffolder.generateAll(inputPath, '/tmp/test-issue59-sv', {
      includeRegs: true,
      targets: ['vivado'],
      scaffoldPack: 'builtin-ipcraft',
      hdlLanguage: 'systemverilog',
    });
    expect(svResult.success).toBe(true);
    const sv = findContent('rtl/sample_core_axil.sv');
    expect(sv).toBeDefined();
    const svInvalidIdx = sv.indexOf('if (rd_invalid_d)');
    const svValidIdx = sv.indexOf('if (rd_valid)');
    expect(svInvalidIdx).toBeGreaterThan(-1);
    expect(svValidIdx).toBeGreaterThan(-1);
    expect(svInvalidIdx).toBeLessThan(svValidIdx);
  });

  describe('documentation generation (issue #87)', () => {
    it('generates a Markdown datasheet with Overview/Parameters/Ports/Register Map sections when includeDocs is true', async () => {
      const tmp = fs2.mkdtempSync(path.join(os.tmpdir(), 'ipcraft-scaffolder-docs-'));
      try {
        const inputPath = path.join(tmp, 'docs_core.ip.yml');
        fs2.writeFileSync(
          inputPath,
          [
            "apiVersion: '1.0'",
            'vlnv:',
            '  vendor: acme',
            '  library: unit',
            '  name: docs_core',
            '  version: 1.0.0',
            'description: Fixture exercising the full IP datasheet generator',
            'author: Jane Doe',
            'clocks:',
            '- name: clk',
            '  direction: in',
            'resets:',
            '- name: rst',
            '  direction: in',
            '  polarity: activeHigh',
            'busInterfaces:',
            '- name: S_AXI',
            '  type: AXI4L',
            '  mode: slave',
            '  physicalPrefix: s_axi_',
            '  associatedClock: clk',
            '  associatedReset: rst',
            '  memoryMapRef: MAP',
            'memoryMaps:',
            '- name: MAP',
            '  addressBlocks:',
            '  - name: REGS',
            '    baseAddress: 0',
            '    usage: register',
            '    registers:',
            '    - name: CTRL',
            '      description: Control register',
            '      fields:',
            '      - name: ENABLE',
            "        bits: '[0:0]'",
            '        access: read-write',
            'parameters:',
            '- name: DATA_WIDTH',
            '  value: 32',
            '  dataType: integer',
            '  description: Width of the data bus',
            'ports:',
            '- name: led',
            '  direction: out',
            'interrupts:',
            '- name: irq',
            '  direction: out',
            '  sensitivity: LEVEL_HIGH',
          ].join('\n')
        );

        const outputDir = path.join(tmp, 'out');
        const result = await scaffolder.generateAll(inputPath, outputDir, {
          includeRegs: true,
          includeTestbench: false,
          includeDocs: true,
          targets: [],
          scaffoldPack: 'builtin-ipcraft',
        });

        expect(result.success).toBe(true);
        const datasheet = result.generatedContents?.['docs/docs_core_datasheet.md'];
        expect(datasheet).toBeDefined();

        expect(datasheet).toContain('# Docs Core — Datasheet');
        expect(datasheet).toContain('## Overview');
        expect(datasheet).toContain('acme');
        expect(datasheet).toContain('Jane Doe');

        expect(datasheet).toContain('## Parameters');
        expect(datasheet).toContain('DATA_WIDTH');

        expect(datasheet).toContain('## Ports');
        expect(datasheet).toContain('led');
        expect(datasheet).toContain('### Interrupts');
        expect(datasheet).toContain('irq');

        expect(datasheet).toContain('## Register Map');
        expect(datasheet).toContain('### Register Summary');
        expect(datasheet).toContain('CTRL');
        expect(datasheet).toContain('ENABLE');
      } finally {
        fs2.rmSync(tmp, { recursive: true, force: true });
      }
    });

    it('still generates a datasheet (without a register-map section) for a core with no memory-mapped slave', async () => {
      const tmp = fs2.mkdtempSync(path.join(os.tmpdir(), 'ipcraft-scaffolder-docs-nomm-'));
      try {
        const inputPath = path.join(tmp, 'nomm_core.ip.yml');
        fs2.writeFileSync(
          inputPath,
          [
            "apiVersion: '1.0'",
            'vlnv:',
            '  vendor: acme',
            '  library: unit',
            '  name: nomm_core',
            '  version: 1.0.0',
            'description: Fixture with no memory-mapped slave interface',
            'clocks:',
            '- name: clk',
            '  direction: in',
            'resets:',
            '- name: rst',
            '  direction: in',
            '  polarity: activeHigh',
            'busInterfaces: []',
            'parameters:',
            '- name: WIDTH',
            '  value: 8',
            '  dataType: integer',
            'ports:',
            '- name: led',
            '  direction: out',
          ].join('\n')
        );

        const outputDir = path.join(tmp, 'out');
        const result = await scaffolder.generateAll(inputPath, outputDir, {
          includeRegs: false,
          includeTestbench: false,
          includeDocs: true,
          targets: [],
          scaffoldPack: 'builtin-minimal',
        });

        expect(result.success).toBe(true);
        const datasheet = result.generatedContents?.['docs/nomm_core_datasheet.md'];
        expect(datasheet).toBeDefined();

        // Ports/parameters are still present for a register-less core.
        expect(datasheet).toContain('## Parameters');
        expect(datasheet).toContain('WIDTH');
        expect(datasheet).toContain('## Ports');
        expect(datasheet).toContain('led');

        // No register-map content.
        expect(datasheet).not.toContain('### Register Summary');
        expect(datasheet).toContain('no memory-mapped register interface');
      } finally {
        fs2.rmSync(tmp, { recursive: true, force: true });
      }
    });

    it('does not generate any docs/*.md file when includeDocs is absent or false (regression guard)', async () => {
      const inputPath = path.resolve(__dirname, '../../fixtures/sample-ipcore.yml');
      const outputDir = '/tmp/test-output-docs-off';

      const result = await scaffolder.generateAll(inputPath, outputDir, {
        includeRegs: true,
        includeTestbench: true,
        targets: [],
        scaffoldPack: 'builtin-ipcraft',
      });

      expect(result.success).toBe(true);
      const docFiles = Object.keys(result.generatedContents ?? {}).filter(
        (f) => f.startsWith('docs/') && f.endsWith('.md')
      );
      expect(docFiles).toEqual([]);
    });
  });
});
