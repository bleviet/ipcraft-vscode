/**
 * Fields and registers whose names are reserved words of VHDL or SystemVerilog: the generated
 * package, register file, bus wrapper, core stub and top must compile in both languages.
 * Bug 1 of docs/superpowers/specs/2026-12-29-generator-bugs-from-cvsoc.md.
 */
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { spawnSync } from 'child_process';
import { runCliGenerate } from '../../cli/generate';
import { devResourceRoots } from '../../services/ResourceRoots';
import { guardTier1, toolOnPath, VERILATOR } from './tier';

const roots = devResourceRoots(path.resolve(__dirname, '../../..'));
const NAME = 'reserved_words_ip';

const IP_YAML = `
apiVersion: "1.4"
vlnv: { vendor: ipcraft, library: test, name: ${NAME}, version: 1.0.0 }
clocks: [{ name: clk, direction: in }]
resets: [{ name: rst, direction: in, polarity: activeHigh, associatedClock: clk }]
busInterfaces:
  - name: csr
    type: ipcraft:busif:avalon_mm:1.0
    mode: slave
    physicalPrefix: avs_
    associatedClock: clk
    associatedReset: rst
    memoryMapRef: CSR
    useOptionalPorts: [address, read, write, byteenable, writedata, readdata]
memoryMaps: { import: csr.mm.yml }
`;

// Every access type has its own code in the register file. SELECT and LOGIC are register names.
const REGISTERS: Array<[string, string]> = [
  ['CTRL', 'read-write'],
  ['STATUS', 'read-only'],
  ['EVENTS', 'write-1-to-clear'],
  ['START', 'write-self-clearing'],
  ['SELECT', 'read-write'],
  ['LOGIC', 'read-only'],
];
// Reserved in VHDL (SIGNAL), in SystemVerilog (INPUT, INT) and in both (OR), one of them wide.
const FIELDS: Array<[string, string]> = [
  ['SIGNAL', '[0:0]'],
  ['INPUT', '[1:1]'],
  ['INT', '[2:2]'],
  ['OR', '[15:8]'],
];

// Registers with several access types, register arrays and selectors (one bit and wide). Names that
// both languages reserve cover the code of each language.
const field = (name: string, bits: string, access: string, monitorChangeOf?: string) =>
  `{ name: ${name}, bits: "${bits}", access: ${access}${
    monitorChangeOf ? `, monitorChangeOf: ${monitorChangeOf}` : ''
  } }`;
// Read-only fields mixed with others, and events that monitor reserved names (one bit and wide).
const MIXED_FIELDS = [
  field('SIGNAL', '[0:0]', 'read-only'),
  field('INPUT', '[1:1]', 'read-write'),
  field('INT', '[2:2]', 'read-write-1-to-clear', 'SIGNAL'),
  field('USE', '[3:3]', 'read-write-self-clearing'),
  field('OR', '[15:8]', 'read-only'),
  field('WAIT', '[19:16]', 'read-write-1-to-clear', 'OR'),
  field('OUTPUT', '[20:20]', 'read-only'),
  field('BUFFER', '[21:21]', 'read-write-1-to-clear', 'OUTPUT'),
  field('NEW', '[22:22]', 'read-write'),
  field('AND', '[31:28]', 'read-write'),
].join(', ');
const PLAIN_FIELDS = FIELDS.map(([name, bits]) => field(name, bits, 'read-write')).join(', ');
const SELECTOR_FIELDS = [
  field('USE', '[1:0]', 'read-write'),
  field('WITH', '[4:4]', 'read-write'),
].join(', ');
const MORE_REGISTERS = `
        - { name: RELEASE, offset: 24, fields: [${MIXED_FIELDS}] }
        - { name: CASE, offset: 28, fields: [${SELECTOR_FIELDS}] }
        - name: CHANNEL
          offset: 64
          count: 2
          stride: 16
          registers:
            - { name: SELECT, offset: 0, fields: [${PLAIN_FIELDS}] }
            - { name: LOGIC, offset: 4, fields: [${MIXED_FIELDS}] }
        - name: BANK
          offset: 96
          count: 3
          stride: 16
          selector: CASE.USE
          registers:
            - { name: PACKAGE, offset: 0, fields: [${PLAIN_FIELDS}] }
            - { name: EVENT, offset: 4, fields: [${MIXED_FIELDS}] }
        - { name: PAGE, offset: 128, count: 2, stride: 4, selector: CASE.WITH, fields: [${PLAIN_FIELDS}] }`;

function memoryMap(): string {
  const registers = REGISTERS.map(([name, access], i) => {
    const fields = FIELDS.map(
      ([field, bits]) => `            - { name: ${field}, bits: "${bits}", access: ${access} }`
    );
    return [
      `        - name: ${name}`,
      `          offset: ${i * 4}`,
      `          access: ${access}`,
      '          fields:',
      ...fields,
    ].join('\n');
  });
  return `- name: CSR
  addressBlocks:
    - name: CSR
      baseAddress: 0
      usage: register
      access: read-write
      defaultRegWidth: 32
      registers:
${registers.join('\n')}${MORE_REGISTERS}
`;
}

/** Generates the core and returns its RTL files in compile order. */
async function generate(
  dir: string,
  hdlLanguage: 'vhdl' | 'systemverilog',
  registerArrayStyle: 'flat' | 'indexed'
): Promise<string[]> {
  const ipYamlPath = path.join(dir, `${NAME}.ip.yml`);
  fs.writeFileSync(ipYamlPath, IP_YAML);
  fs.writeFileSync(path.join(dir, 'csr.mm.yml'), memoryMap());
  const result = await runCliGenerate(
    { ipYamlPath, targets: [], hdlLanguage, registerArrayStyle, scaffoldPack: 'builtin-ipcraft' },
    roots
  );
  expect(result.error).toBeUndefined();
  const ext = hdlLanguage === 'vhdl' ? 'vhd' : 'sv';
  return ['_pkg', '_regs', '_core', '_avmm', ''].map((unit) =>
    path.join(dir, 'rtl', `${NAME}${unit}.${ext}`)
  );
}

describe.each(['flat', 'indexed'] as const)('reserved words as names (%s arrays)', (style) => {
  let dir: string;

  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ipcraft-reserved-'));
  });
  afterEach(() => {
    fs.rmSync(dir, { recursive: true, force: true });
  });

  it('VHDL: GHDL compiles and elaborates the core', async () => {
    if (guardTier1('ghdl', () => toolOnPath('ghdl'))) {
      return;
    }
    const files = await generate(dir, 'vhdl', style);
    const flags = ['--std=08', `--workdir=${dir}`];
    const analyze = spawnSync('ghdl', ['-a', ...flags, ...files], { cwd: dir, encoding: 'utf8' });
    expect(analyze.stderr).toBe('');
    const elaborate = spawnSync('ghdl', ['-e', ...flags, NAME], { cwd: dir, encoding: 'utf8' });
    expect(elaborate.stderr).toBe('');
  });

  it('SystemVerilog: Verilator accepts the core', async () => {
    if (guardTier1('verilator', () => toolOnPath(VERILATOR))) {
      return;
    }
    const files = await generate(dir, 'systemverilog', style);
    const lint = spawnSync(VERILATOR, ['--lint-only', '--top-module', NAME, ...files], {
      encoding: 'utf8',
    });
    expect(lint.stderr).toBe('');
  });
});
