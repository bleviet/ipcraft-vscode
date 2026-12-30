/**
 * The generated HDL and tests of a core that declares no clock, no reset, or neither.
 *
 * Compiles the generated files, VHDL with GHDL and SystemVerilog with Icarus Verilog and Verilator,
 * and runs the generated cocotb test. The names are tested in
 * undeclaredClockReset.node.test.ts.
 */
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { spawnSync } from 'child_process';
import { runCliGenerate } from '../../cli/generate';
import { devResourceRoots } from '../../services/ResourceRoots';
import { cocotbAvailable, guardTier1, runCocotbMake, toolOnPath, VERILATOR } from './tier';

type Language = 'vhdl' | 'systemverilog';

const NAME = 'undeclared';
const roots = devResourceRoots(path.resolve(__dirname, '../../..'));

const CLOCK = 'clocks: [{ name: sys_clk, direction: in }]';
const CLOCKS = 'clocks: [{ name: sys_clk, direction: in }, { name: pix_clk, direction: in }]';
const RESET = 'resets: [{ name: sys_rst_n, direction: in, polarity: activeLow }]';
const RESETS =
  'resets: [{ name: sys_rst_n, direction: in, polarity: activeLow }, { name: aux_rst, direction: in, polarity: activeHigh }]';

const LED = 'ports: [{ name: led, direction: out, width: 1 }]';
const INTERRUPT = 'interrupts: [{ name: irq, direction: out }]';
const stream = (endianness: string) => `busInterfaces:
  - { name: video, type: "ipcraft:busif:axi_stream:1.0", mode: master, physicalPrefix: m_axis_, endianness: ${endianness} }`;
/** A port with swapped bytes, so IPCraft generates a core without a memory-mapped slave. */
const BIG_ENDIAN = stream('big');
const SLAVE = `busInterfaces:
  - { name: avs, type: "ipcraft:busif:avalon_mm:1.0", mode: slave, physicalPrefix: avs_,
      useOptionalPorts: [address, read, write, byteenable, writedata, readdata] }`;

/** Which signals are missing, the .ip.yml lines for the others, and names that an output can have */
const SIGNALS: Array<[string, string[], string[]]> = [
  ['no reset', [CLOCK], ['rst']],
  ['no reset, several clocks', [CLOCKS], ['rst']],
  ['no clock', [RESET], ['clk']],
  ['no clock, several resets', [RESETS], ['clk']],
  ['neither', [], ['clk', 'rst']],
];
const CONTENTS: Array<[string, string[]]> = [
  ['nothing else', []],
  ['a port', [LED]],
  ['an interrupt', [INTERRUPT]],
  ['an interface', [stream('little')]],
  ['all kinds of ports', [stream('little'), LED, INTERRUPT]],
  ['a core with big-endian data', [BIG_ENDIAN]],
  ['a core with all kinds of ports', [BIG_ENDIAN, LED, INTERRUPT]],
  ['a memory-mapped slave, if the core is not generated', [SLAVE, LED]],
];

let dir: string;
beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ipcraft-undeclared-clock-reset-hdl-'));
});
afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

function run(command: string, args: string[]): void {
  const result = spawnSync(command, args, { cwd: dir, encoding: 'utf8', timeout: 60_000 });
  if (result.status !== 0) {
    throw new Error(`${command} ${args[0]} failed:\n${result.stdout}${result.stderr}`);
  }
}

/** Generates the core and returns its files in the order for the compiler. */
async function generate(hdlLanguage: Language, lines: string[]): Promise<string[]> {
  // builtin-minimal generates only the top level.
  const scaffoldPack = lines.includes(SLAVE) ? 'builtin-minimal' : 'builtin-ipcraft';
  const ipYamlPath = path.join(dir, `${NAME}.ip.yml`);
  fs.writeFileSync(
    ipYamlPath,
    [
      'apiVersion: "1.4"',
      `vlnv: { vendor: ipcraft, library: test, name: ${NAME}, version: 1.0.0 }`,
      ...lines,
      '',
    ].join('\n')
  );
  const result = await runCliGenerate(
    { ipYamlPath, targets: [], hdlLanguage, scaffoldPack },
    roots
  );
  if (!result.success) {
    throw new Error(result.error);
  }
  return ['_pkg', '_core', '']
    .map((unit) => path.join('rtl', `${NAME}${unit}.${hdlLanguage === 'vhdl' ? 'vhd' : 'sv'}`))
    .filter((file) => fs.existsSync(path.join(dir, file)));
}

/** Generates and compiles the core in both languages. */
async function compile(lines: string[]): Promise<void> {
  const vhdl = await generate('vhdl', lines);
  run('ghdl', ['-a', '--std=08', ...vhdl]);
  run('ghdl', ['-e', '--std=08', NAME]);

  const sv = await generate('systemverilog', lines);
  expect(sv).toHaveLength(lines.includes(BIG_ENDIAN) ? 3 : 1);
  run('iverilog', ['-g2012', '-s', NAME, '-o', 'sim.vvp', ...sv]);
  run(VERILATOR, ['--lint-only', '--top-module', NAME, ...sv]);
}

const compilersMissing = () =>
  guardTier1('ghdl', () => toolOnPath('ghdl')) ||
  guardTier1('iverilog', () => toolOnPath('iverilog')) ||
  guardTier1('verilator', () => toolOnPath(VERILATOR));

describe.each(SIGNALS)('%s', (_signals, signals, freeNames) => {
  it.each(CONTENTS)('compiles with %s', async (_contents, contents) => {
    if (compilersMissing()) {
      return;
    }
    await compile([...signals, ...contents]);
  });

  it.each([
    ['without a core', []],
    ['with a core', [BIG_ENDIAN]],
  ])(`compiles %s if an output is named ${freeNames.join(' or ')}`, async (_core, contents) => {
    if (compilersMissing()) {
      return;
    }
    const outputs = freeNames.map((name) => `{ name: ${name}, direction: out, width: 1 }`);
    await compile([...signals, ...contents, `ports: [${outputs.join(', ')}]`]);
  });

  it.each<[Language, 'ghdl' | 'icarus', string]>([
    ['vhdl', 'ghdl', 'ghdl'],
    ['systemverilog', 'icarus', 'iverilog'],
  ])('the generated cocotb test passes in %s', async (language, sim, tool) => {
    if (guardTier1(tool, () => toolOnPath(tool)) || guardTier1('cocotb', cocotbAvailable)) {
      return;
    }
    await generate(language, [...signals, BIG_ENDIAN, LED]);
    const { status, stdout, stderr } = runCocotbMake(path.join(dir, 'tb'), sim);
    expect(stdout + stderr).toMatch(/TESTS=1 PASS=1 FAIL=0/);
    expect(status).toBe(0);
  });
});
