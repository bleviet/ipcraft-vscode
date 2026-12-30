/**
 * @jest-environment node
 *
 * IPCraft must not invent a clock or a reset. If the .ip.yml declared none, the generated top level
 * and the _hw.tcl used to get the inputs `clk` and `rst`: Quartus rejected hand-written HDL without
 * them, and an output named `rst` was declared twice. A core with registers needs both, so
 * generation stops with an error then. undeclared-clock-reset-hdl.test.ts compiles such cores.
 */
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { buildCliScaffolder, runCliGenerate, type CliGenerateResult } from '../../../cli/generate';
import { BusLibraryService } from '../../../services/BusLibraryService';
import { devResourceRoots } from '../../../services/ResourceRoots';
import { Logger } from '../../../utils/Logger';
import { builtinBusLibrary } from '../../helpers/busLibrary';

jest.mock('../../../utils/Logger', () => ({ Logger: jest.fn() }));
jest.mock('../../../services/BusLibraryService', () => ({ BusLibraryService: jest.fn() }));

const roots = devResourceRoots(path.resolve(__dirname, '../../../..'));
const NAME = 'undeclared';

const CLOCK = 'clocks:\n  - { name: sys_clk, direction: in }';
const RESET = 'resets:\n  - { name: sys_rst_n, direction: in, polarity: activeLow }';
const LED = 'ports: [{ name: led, direction: out, width: 1 }]';
/** The top level swaps the bytes, so IPCraft generates a core without a memory-mapped slave. */
const BIG_ENDIAN_STREAM = `busInterfaces:
  - { name: video, type: "ipcraft:busif:axi_stream:1.0", mode: master, physicalPrefix: m_axis_, endianness: big }`;
const SLAVE = `busInterfaces:
  - { name: avs, type: "ipcraft:busif:avalon_mm:1.0", mode: slave, physicalPrefix: avs_, memoryMapRef: CSR,
      useOptionalPorts: [address, read, write, byteenable, writedata, readdata] }
memoryMaps: { import: csr.mm.yml }`;
const REGISTERS = `- name: CSR
  addressBlocks:
    - name: CSR
      baseAddress: 0
      usage: register
      defaultRegWidth: 32
      registers:
        - { name: R0, offset: 0, access: read-write, fields: [{ name: V, bits: "[31:0]", access: read-write }] }
        - { name: R1, offset: 4, access: read-only, fields: [{ name: V, bits: "[31:0]", access: read-only }] }
`;
const VUNIT = 'simulation: { framework: vunit }';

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
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ipcraft-undeclared-clock-reset-'));
});

afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

const namesIn = (text: string, pattern: RegExp) =>
  [...text.matchAll(pattern)].map((match) => match[1]);
const read = (file: string) => fs.readFileSync(path.join(dir, file), 'utf8');
const hwTcl = () => read(`altera/${NAME}_hw.tcl`);
const interfaces = () => namesIn(hwTcl(), /^add_interface (\w+ \w+)/gm);
const association = (name: string) =>
  namesIn(
    hwTcl(),
    new RegExp(`^set_interface_property ${name} (associated(?:Clock|Reset) .*)`, 'gm')
  );

/** Which signals the core declares, the .ip.yml lines for them, and their names */
const CASES: Array<[string, string[], string[]]> = [
  ['no reset', [CLOCK], ['sys_clk']],
  ['no clock', [RESET], ['sys_rst_n']],
  ['neither', [], []],
  ['guard: both', [CLOCK, RESET], ['sys_clk', 'sys_rst_n']],
];

describe.each([
  ['vhdl', 'vhd'],
  ['systemverilog', 'sv'],
] as const)('a core without a declared clock or reset in %s', (language, ending) => {
  const writeYaml = (lines: string[], handWritten: string[]) => {
    const files = handWritten.map((file) => {
      fs.mkdirSync(path.dirname(path.join(dir, file)), { recursive: true });
      fs.writeFileSync(path.join(dir, file), 'hand-written\n');
      return `{ path: ${file}, type: ${language}, managed: false }`;
    });
    const ipYamlPath = path.join(dir, `${NAME}.ip.yml`);
    fs.writeFileSync(
      ipYamlPath,
      `apiVersion: "1.4"
vlnv: { vendor: ipcraft, library: test, name: ${NAME}, version: 1.0.0 }
${lines.join('\n')}
fileSets: [{ name: RTL, files: [${files.join(', ')}] }]
`
    );
    fs.writeFileSync(path.join(dir, 'csr.mm.yml'), REGISTERS);
    return ipYamlPath;
  };
  const generate = (
    lines: string[],
    handWritten: string[] = [],
    scaffoldPack = 'builtin-ipcraft'
  ): Promise<CliGenerateResult> =>
    runCliGenerate(
      {
        ipYamlPath: writeYaml(lines, handWritten),
        targets: ['quartus', 'vivado'],
        hdlLanguage: language,
        scaffoldPack,
      },
      roots
    );
  const hdlFile = (suffix = '') => `rtl/${NAME}${suffix}.${ending}`;
  const portsOf = (suffix = '') =>
    namesIn(
      read(hdlFile(suffix)),
      language === 'vhdl' ? /^ *(\w+) +: +(?:in|out) /gm : /^ *(?:input|output) .*?(\w+),?$/gm
    );
  const portsOfComponentXml = () =>
    namesIn(read('xilinx/component.xml'), /<spirit:port>\s*<spirit:name>(\w+)/g);

  describe.each(CASES)('%s', (_case, declared, names) => {
    it('the generated top level has only the declared ports, like component.xml', async () => {
      expect((await generate([...declared, LED])).error).toBeUndefined();
      expect(portsOf()).toEqual([...names, 'led']);
      expect(portsOfComponentXml()).toEqual(portsOf());
    });

    it.each([
      ['generated', []],
      ['hand-written', [hdlFile()]],
    ])('_hw.tcl of a %s top level has only the declared ports', async (_kind, handWritten) => {
      expect((await generate([...declared, LED], handWritten)).error).toBeUndefined();
      expect(namesIn(hwTcl(), /^add_interface_port (\w+)/gm)).toEqual([...names, 'led']);
      expect(interfaces()).toEqual([
        ...names.map((name) => `${name} ${name === 'sys_clk' ? 'clock' : 'reset'}`),
        'led conduit',
      ]);
      expect(association('led')).toEqual(
        names.map((name) => `associated${name === 'sys_clk' ? 'Clock' : 'Reset'} ${name}`)
      );
      expect(namesIn(read('altera/test.qsys'), /<interface .*internal="\w+\.(\w+)"/g)).toEqual(
        names
      );
    });

    it('a core without a memory-mapped slave gets only the declared ports', async () => {
      expect((await generate([...declared, BIG_ENDIAN_STREAM])).error).toBeUndefined();
      const stream = ['m_axis_tdata', 'm_axis_tvalid'];
      const sorted = (ports: string[]) => [...ports].sort();
      expect(sorted(portsOf())).toEqual(sorted([...names, ...stream]));
      const ownNames = names.map((name) => (name === 'sys_clk' ? 'clk' : 'rst'));
      expect(sorted(portsOf('_core'))).toEqual(sorted([...ownNames, ...stream]));
      const [instance] = /\bu_core\b[^;]*;/.exec(read(hdlFile())) ?? [''];
      expect(
        namesIn(instance, language === 'vhdl' ? /\b(clk|rst) +=>/g : /\.(clk|rst) *\(/g)
      ).toEqual(ownNames);
      const core = read(hdlFile('_core'));
      expect(/\brst\b/.test(core)).toBe(ownNames.includes('rst'));
      expect(/rising_edge\(clk\)|posedge clk/.test(core)).toBe(ownNames.includes('clk'));
      expect(association('video')).toEqual(
        names.map((name) => `associated${name === 'sys_clk' ? 'Clock' : 'Reset'} ${name}`)
      );
    });

    it.each([
      ['cocotb', ''],
      ['VUnit', VUNIT],
    ])('the %s test uses only the declared signals', async (framework, simulation) => {
      expect((await generate([...declared, LED, simulation])).error).toBeUndefined();
      if (framework === 'cocotb') {
        const test = read(`tb/${NAME}_test.py`);
        expect([...new Set(namesIn(test, /\bdut\.(\w+)/g))].filter((n) => n !== '_log')).toEqual(
          expect.arrayContaining(names)
        );
        expect(/\b(sys_)?clk\b/.test(test)).toBe(names.includes('sys_clk'));
        expect(/\brst|reset_dut/.test(test)).toBe(names.includes('sys_rst_n'));
        expect(test).not.toMatch(/dut\.(clk|rst)\b/);
      } else {
        const bench = read(`tb/${NAME}_tb.${ending}`);
        expect(/\bclk\b/.test(bench)).toBe(names.includes('sys_clk'));
        expect(/\brst\b/.test(bench)).toBe(names.includes('sys_rst_n'));
        expect(
          namesIn(bench, language === 'vhdl' ? /^ *(\w+) => \w+,?$/gm : /^ *\.(\w+)\(/gm)
        ).toEqual(names);
      }
    });

    it('the datasheet names only the declared signals', async () => {
      const result = await buildCliScaffolder(roots).generateAll(
        writeYaml([...declared, LED], []),
        dir,
        { hdlLanguage: language, includeDocs: true }
      );
      expect(result.error).toBeUndefined();
      const datasheet = read(`docs/${NAME}_datasheet.md`);
      expect(namesIn(datasheet, /^\| \*\*(?:Clock|Reset)\*\* \| (.*) \|$/gm)).toEqual([
        names.includes('sys_clk') ? '`sys_clk`' : '—',
        names.includes('sys_rst_n') ? '`sys_rst_n` (active-low)' : '—',
      ]);
    });
  });

  it('a top level without any port', async () => {
    expect((await generate([])).error).toBeUndefined();
    expect(portsOf()).toEqual([]);
    if (language === 'vhdl') {
      expect(read(hdlFile())).not.toMatch(/\bport\b/);
    }
  });

  it('further resets without a clock are associated with no clock', async () => {
    const resets = `resets:
  - { name: sys_rst_n, direction: in, polarity: activeLow }
  - { name: aux_rst, direction: in, polarity: activeHigh }`;
    expect((await generate([resets, LED])).error).toBeUndefined();
    expect(portsOf()).toEqual(['sys_rst_n', 'aux_rst', 'led']);
    expect(hwTcl()).not.toContain('associatedClock');
    expect(namesIn(hwTcl(), /^set_interface_property (\w+ synchronousEdges \w+)/gm)).toEqual([
      'sys_rst_n synchronousEdges NONE',
      'aux_rst synchronousEdges NONE',
    ]);
  });

  it('an interrupt without a clock is associated with no clock', async () => {
    const interrupt = 'interrupts: [{ name: irq, direction: out }]';
    expect((await generate([RESET, interrupt])).error).toBeUndefined();
    expect(portsOf()).toEqual(['sys_rst_n', 'irq']);
    expect(hwTcl()).not.toContain('associatedClock');
  });

  it.each([
    ['rst', CLOCK, 'sys_clk'],
    ['clk', RESET, 'sys_rst_n'],
  ])('an output may be named %s if none is declared', async (name, declared, other) => {
    const output = `ports: [{ name: ${name}, direction: out, width: 1 }]`;
    for (const handWritten of [[], [hdlFile()]]) {
      expect((await generate([declared, output], handWritten)).error).toBeUndefined();
      expect(interfaces().filter((entry) => entry.startsWith(name))).toEqual([`${name} conduit`]);
      expect(portsOfComponentXml()).toEqual([other, name]);
    }
  });

  describe('with a memory-mapped slave', () => {
    const units = ['_pkg', '_regs', '_core', '_avmm', ''];
    const CLOCK_LINES = 'clocks: [{ name: clk, direction: in }]';
    const RESET_LINES = 'resets: [{ name: rst, direction: in, polarity: activeHigh }]';

    it.each([
      ['no reset', [CLOCK], 'declares no reset', [RESET_LINES], [CLOCK_LINES]],
      ['no clock', [RESET], 'declares no clock', [CLOCK_LINES], [RESET_LINES]],
      ['neither', [], 'declares no clock and no reset', [`${CLOCK_LINES}\n${RESET_LINES}`], []],
    ])('%s is an error', async (_case, declared, missing, shown, notShown) => {
      const { success, error } = await generate([...declared, SLAVE]);
      expect(success).toBe(false);
      expect(error).toContain(missing);
      expect(error).toContain('memory-mapped slave');
      shown.forEach((lines) => expect(error).toContain(lines));
      notShown.forEach((lines) => expect(error).not.toContain(lines));
      expect(fs.readdirSync(dir).sort()).toEqual(['csr.mm.yml', `${NAME}.ip.yml`]);
    });

    it('is an error if IPCraft generates only one of the files', async () => {
      const handWritten = units.filter((unit) => unit !== '_regs').map(hdlFile);
      expect((await generate([CLOCK, SLAVE], handWritten)).error).toContain('declares no reset');
      expect(fs.existsSync(path.join(dir, hdlFile('_regs')))).toBe(false);
    });

    // The snapshot is from the version that still invented the signals.
    it('with the lines of the error the HDL is as before', async () => {
      const { error = '' } = await generate([SLAVE]);
      const lines = /^clocks: .*\nresets: .*$/m.exec(error)?.[0] ?? '';
      expect((await generate([lines, SLAVE])).error).toBeUndefined();
      expect(read(hdlFile())).toMatchSnapshot('top level');
      expect(read(hdlFile('_core'))).toMatchSnapshot('core');
    });

    it.each(CASES)('hand-written HDL, %s: no error', async (_case, declared, names) => {
      expect((await generate([...declared, SLAVE, VUNIT], units.map(hdlFile))).error).toBe(
        undefined
      );
      const types = interfaces().map((entry) => entry.split(' ')[1]);
      expect(types).toEqual([
        ...names.map((name) => (name === 'sys_clk' ? 'clock' : 'reset')),
        'avalon',
      ]);
      expect(read(hdlFile())).toBe('hand-written\n');
    });

    it.each(CASES)('the pack builtin-minimal, %s: no error', async (_case, declared, names) => {
      expect((await generate([...declared, SLAVE], [], 'builtin-minimal')).error).toBeUndefined();
      expect(portsOf().filter((port) => !port.startsWith('avs_'))).toEqual(names);
      expect(portsOfComponentXml().sort()).toEqual(portsOf().sort());
    });

    it('the generated register test has no reset sequence without a reset', async () => {
      expect((await generate([CLOCK, SLAVE], units.map(hdlFile))).error).toBeUndefined();
      const test = read(`tb/${NAME}_test.py`);
      expect(test).toContain('test_register_semantics');
      expect(test).not.toMatch(/dut\.rst|_reset_dut|model\.reset/);
    });

    it('a core without a clock gets no register test, because the bus needs one', async () => {
      expect((await generate([RESET, SLAVE], units.map(hdlFile))).error).toBeUndefined();
      const test = read(`tb/${NAME}_test.py`);
      expect(test).toContain('test_basic_smoke');
      expect(test).not.toMatch(/RisingEdge|Clock\(|test_register_semantics/);
      expect(read(`tb/test_${NAME}_sim.py`)).toContain('sim_runner("test_basic_smoke")');
    });
  });
});
