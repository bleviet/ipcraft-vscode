/** @jest-environment node */
// Bugs found with the real cores of cvsoc-ipcraft. Each `describe` is one bug of
// docs/superpowers/specs/2026-12-29-generator-bugs-from-cvsoc.md.
// Tests marked "guard" pass before the fix, too: they protect what must not change.
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { runCliGenerate, type CliGenerateResult } from '../../../cli/generate';
import { BusLibraryService } from '../../../services/BusLibraryService';
import { devResourceRoots } from '../../../services/ResourceRoots';
import { Logger } from '../../../utils/Logger';
import { builtinBusLibrary } from '../../helpers/busLibrary';

jest.mock('../../../utils/Logger', () => ({ Logger: jest.fn() }));
jest.mock('../../../services/BusLibraryService', () => ({ BusLibraryService: jest.fn() }));

type Lang = 'vhdl' | 'systemverilog';
const LANGS: Lang[] = ['vhdl', 'systemverilog'];
const roots = devResourceRoots(path.resolve(__dirname, '../../../..'));

let workspace: string;

beforeEach(() => {
  const emptySources = { sources: [], diagnostics: [] };
  (Logger as unknown as jest.Mock).mockImplementation(() => ({
    info: jest.fn(),
    error: jest.fn(),
    warn: jest.fn(),
    debug: jest.fn(),
  }));
  (BusLibraryService as jest.Mock).mockImplementation(() => ({
    loadDefaultSources: jest.fn().mockResolvedValue(emptySources),
    loadFromDirectories: jest.fn().mockResolvedValue(emptySources),
    normalizeSources: jest.fn(() => builtinBusLibrary()),
    clearCache: jest.fn(),
  }));
  workspace = fs.mkdtempSync(path.join(os.tmpdir(), 'ipcraft-regressions-'));
});

afterEach(() => {
  fs.rmSync(workspace, { recursive: true, force: true });
});

interface CoreOptions {
  name?: string;
  clock?: string;
  ports?: string;
  parameters?: string;
  interfaces?: string;
  /** One read-write register with one field. Adds an Avalon-MM slave. */
  register?: { name: string; field: string; offset?: number };
  scaffoldPack?: string;
}

const SLAVE = `
  - name: csr
    type: ipcraft:busif:avalon_mm:1.0
    mode: slave
    physicalPrefix: avs_
    associatedClock: CLOCK
    associatedReset: rst
    memoryMapRef: CSR
    useOptionalPorts: [address, read, write, byteenable, writedata, readdata]`;

const MASTER = `
  - name: mem
    type: ipcraft:busif:avalon_mm:1.0
    mode: master
    physicalPrefix: avm_
    associatedClock: clk
    associatedReset: rst
    useOptionalPorts: [address, read, readdata, waitrequest]`;

/** Writes the YAML of a core to <workspace>/ip/<name>/ and returns the path of its .ip.yml. */
function writeCore(options: CoreOptions): string {
  const { name = 'dut', clock = 'clk', register } = options;
  const dir = path.join(workspace, 'ip', name);
  fs.mkdirSync(dir, { recursive: true });
  const interfaces = (options.interfaces ?? '') + (register ? SLAVE.replace('CLOCK', clock) : '');
  const lines = [
    'apiVersion: "1.4"',
    `vlnv: { vendor: acme, library: demo, name: ${name}, version: 1.0.0 }`,
    options.scaffoldPack ? `scaffold_pack: ${options.scaffoldPack}` : '',
    `clocks: [{ name: ${clock}, direction: in }]`,
    `resets: [{ name: rst, direction: in, polarity: activeHigh, associatedClock: ${clock} }]`,
    options.ports ? `ports: [${options.ports}]` : '',
    options.parameters ? `parameters: [${options.parameters}]` : '',
    interfaces ? `busInterfaces:${interfaces}` : '',
    register ? 'memoryMaps: { import: csr.mm.yml }' : '',
  ];
  if (register) {
    fs.writeFileSync(
      path.join(dir, 'csr.mm.yml'),
      `- name: CSR
  addressBlocks:
    - name: CSR
      baseAddress: 0
      usage: register
      access: read-write
      defaultRegWidth: 32
      registers:
        - name: ${register.name}
          offset: ${register.offset ?? 0}
          access: read-write
          fields:
            - { name: ${register.field}, bits: "[0:0]", access: read-write, resetValue: 0 }
`
    );
  }
  const file = path.join(dir, `${name}.ip.yml`);
  fs.writeFileSync(file, lines.filter(Boolean).join('\n') + '\n');
  return file;
}

function outDir(ipYamlPath: string): string {
  return path.join(path.dirname(ipYamlPath), 'out');
}

function generate(
  ipYamlPath: string,
  hdlLanguage: Lang,
  scaffoldPack: string | undefined = 'builtin-ipcraft'
): Promise<CliGenerateResult> {
  return runCliGenerate(
    { ipYamlPath, outDir: outDir(ipYamlPath), targets: ['quartus'], hdlLanguage, scaffoldPack },
    roots
  );
}

async function generated(options: CoreOptions, lang: Lang, file: string): Promise<string> {
  const ipYamlPath = writeCore(options);
  const result = await generate(ipYamlPath, lang);
  expect(result.error).toBeUndefined();
  return fs.readFileSync(path.join(outDir(ipYamlPath), file), 'utf8');
}

describe('bug 2: address units of Platform Designer', () => {
  it.each(LANGS)('%s: a master with byte addresses has SYMBOLS', async (lang) => {
    const tcl = await generated({ interfaces: MASTER }, lang, 'altera/dut_hw.tcl');
    expect(tcl).toContain('set_interface_property mem addressUnits SYMBOLS\n');
  });

  it('a slave with byte addresses has SYMBOLS', async () => {
    const register = { name: 'CTRL', field: 'EN' };
    const tcl = await generated({ register }, 'vhdl', 'altera/dut_hw.tcl');
    expect(tcl).toContain('set_interface_property csr addressUnits SYMBOLS\n');
  });

  it('a master with an address narrower than the register map has SYMBOLS', async () => {
    const register = { name: 'CTRL', field: 'EN', offset: 4092 };
    const interfaces = `${MASTER}\n    portWidthOverrides: { address: 10 }`;
    const tcl = await generated({ register, interfaces }, 'vhdl', 'altera/dut_hw.tcl');
    expect(tcl).toContain('set_interface_property mem addressUnits SYMBOLS\n');
  });
});
