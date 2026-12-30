/**
 * @jest-environment node
 *
 * Every further clock and reset must reach the core. The top level has the ports, but used to pass
 * only the first clock and the first reset on: logic in the other clock domains had no clock.
 * further-clocks-hdl.test.ts compiles and simulates such a core.
 *
 * Bug E of docs/superpowers/specs/2026-12-29-systemverilog-hardware-results.md.
 */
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

const roots = devResourceRoots(path.resolve(__dirname, '../../../..'));
const NAME = 'many_clocks';
const POLARITY_COMMENT = 'Further resets keep their polarity';

const REGISTERS = `- name: CSR
  addressBlocks:
    - name: CSR
      baseAddress: 0
      usage: register
      defaultRegWidth: 32
      registers:
        - { name: R0, offset: 0, access: read-write, fields: [{ name: V, bits: "[31:0]", access: read-write }] }
`;

let dir: string;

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
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ipcraft-further-clocks-'));
});

afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

describe.each([
  ['vhdl', 'vhd'],
  ['systemverilog', 'sv'],
] as const)('a core with several clocks and resets in %s', (language, ending) => {
  /**
   * Generates a core with registers. The first clock is `sys_clk` and the first reset `sys_rst`.
   * A reset with a name that ends with `_n` is active-low.
   */
  const generate = (
    furtherClocks: string[],
    furtherResets: string[],
    handWritten: string[] = []
  ): Promise<CliGenerateResult> => {
    const clocks = ['sys_clk', ...furtherClocks].map((name) => `{ name: ${name}, direction: in }`);
    const resets = ['sys_rst', ...furtherResets].map(
      (name) =>
        `{ name: ${name}, direction: in, polarity: ${name.endsWith('_n') ? 'activeLow' : 'activeHigh'} }`
    );
    const files = handWritten.map((file) => `{ path: ${file}, type: ${language}, managed: false }`);
    const ipYamlPath = path.join(dir, `${NAME}.ip.yml`);
    fs.writeFileSync(
      ipYamlPath,
      `apiVersion: "1.4"
vlnv: { vendor: ipcraft, library: test, name: ${NAME}, version: 1.0.0 }
clocks: [${clocks.join(', ')}]
resets: [${resets.join(', ')}]
busInterfaces:
  - name: avs
    type: ipcraft:busif:avalon_mm:1.0
    mode: slave
    physicalPrefix: avs_
    associatedClock: sys_clk
    associatedReset: sys_rst
    memoryMapRef: CSR
memoryMaps: { import: csr.mm.yml }
fileSets: [{ name: RTL, files: [${files.join(', ')}] }]
`
    );
    fs.writeFileSync(path.join(dir, 'csr.mm.yml'), REGISTERS);
    return runCliGenerate(
      { ipYamlPath, targets: [], hdlLanguage: language, scaffoldPack: 'builtin-ipcraft' },
      roots
    );
  };
  const read = (unit: string) =>
    fs.readFileSync(path.join(dir, 'rtl', `${unit}.${ending}`), 'utf8');

  /** The names of the 1-bit inputs of the core, in their order */
  const inputsOfCore = () =>
    [
      ...read(`${NAME}_core`).matchAll(
        language === 'vhdl' ? /^ *(\w+) : in std_logic\b/gm : /^ *input +logic +(\w+)/gm
      ),
    ].map((match) => match[1]);

  /** What an instance in the top level connects to the ports of `wanted` */
  const connections = (instance: string, wanted: string[]) => {
    const [text] = new RegExp(`\\b${instance}\\b[^;]*;`).exec(read(NAME)) ?? [''];
    const pattern =
      language === 'vhdl' ? /\b(\w+) +=> +([\w ]*\w)/g : /\.(\w+) *\( *([^()]*?) *\)/g;
    return [...text.matchAll(pattern)]
      .map((match) => [match[1], match[2]])
      .filter(([port]) => wanted.includes(port));
  };

  it.each([
    ['clocks and resets', ['pix_clk', 'mem_clk', 'audio_clk'], ['mem_rst_n', 'audio_rst']],
    ['clocks only', ['pix_clk', 'mem_clk', 'audio_clk'], []],
    ['resets only', [], ['mem_rst_n', 'audio_rst']],
  ])('the core gets all further %s', async (_case, clocks, resets) => {
    expect((await generate(clocks, resets)).error).toBeUndefined();
    const further = [...clocks, ...resets];
    expect(inputsOfCore()).toEqual(['clk', 'rst', ...further]);
    expect(connections('u_core', ['clk', 'rst', ...further])).toEqual([
      ['clk', 'sys_clk'],
      ['rst', 'sys_rst'],
      ...further.map((name) => [name, name]),
    ]);
    expect(connections('u_avmm', further)).toEqual([]);
    expect(read(`${NAME}_core`).includes(POLARITY_COMMENT)).toBe(resets.length > 0);
  });

  it('guard: one clock and one reset', async () => {
    expect((await generate([], [])).error).toBeUndefined();
    expect(inputsOfCore()).toEqual(['clk', 'rst']);
    expect(read(`${NAME}_core`)).not.toContain(POLARITY_COMMENT);
  });

  const clash = (kind: 'clock' | 'reset', name: string, handWritten?: string[]) =>
    kind === 'clock' ? generate([name], [], handWritten) : generate([], [name], handWritten);

  it.each([
    ['clock', 'clk'],
    ['reset', 'rst'],
    ['clock', 'regs_in'],
  ] as const)('a further %s named %s, like a port of the core, is an error', async (kind, name) => {
    const result = await clash(kind, name);
    expect(result.error).toContain(`${kind} '${name}' is declared twice`);
    expect(result.error).toContain(
      'in the core, clk is always the first clock, rst the first reset'
    );
    expect(result.error).toContain('give the signal a prefix or another name');
    expect(result.error).toContain(`rtl/${NAME}_core.${ending}`);
    expect(fs.existsSync(path.join(dir, 'rtl'))).toBe(false);
  });

  // Such a core is not checked, but the top level that connects it is.
  it.each([
    ['clock', 'clk'],
    ['reset', 'rst'],
  ] as const)(
    'a further %s named %s is an error for a hand-written core, too',
    async (kind, name) => {
      const core = `rtl/${NAME}_core.${ending}`;
      fs.mkdirSync(path.join(dir, 'rtl'));
      fs.writeFileSync(path.join(dir, core), 'hand-written\n');
      const result = await clash(kind, name, [core]);
      expect(result.error).toContain(`${kind} '${name}' is declared twice`);
      expect(result.error).toContain('give the signal a prefix or another name');
      expect(result.error).toContain(`[rtl/${NAME}.${ending}]`);
      expect(fs.readdirSync(path.join(dir, 'rtl'))).toEqual([path.basename(core)]);
    }
  );

  it.each([
    ['clock', 'CLK'],
    ['reset', 'Rst'],
  ] as const)('only VHDL ignores the case of the further %s %s', async (kind, name) => {
    const result = await clash(kind, name);
    if (language === 'vhdl') {
      expect(result.error).toContain(`${kind} '${name}' is declared twice`);
    } else {
      expect(result.error).toBeUndefined();
    }
  });
});
