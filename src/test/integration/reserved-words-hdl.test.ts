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

// Names of methods of SystemVerilog types. They are legal, and Verilator accepts them, but Quartus
// does not assign to a field with such a name (bug 6). 8 fields have two bits, 16 have one.
const METHOD_NAMES = (
  'first last next prev num name len putc getc toupper tolower compare icompare substr atoi ' +
  'atohex atobin atoreal itoa octtoa bintoa realtoa sum product'
).split(' ');
const methodFields = (access: (index: number) => [access: string, monitorChangeOf?: string]) =>
  METHOD_NAMES.map((name, i) => {
    const bits = i < 8 ? `[${2 * i + 1}:${2 * i}]` : `[${i + 8}:${i + 8}]`;
    return field(name.toUpperCase(), bits, ...access(i));
  }).join(', ');

/** Every access type, scalar and in each kind of register array, and selectors with these names. */
function methodNamesMap(): string {
  const only = (access: string) => methodFields(() => [access]);
  const mixed = methodFields((i) =>
    i % 4 === 0
      ? ['read-only']
      : i % 4 === 1
        ? ['read-write']
        : i % 4 === 2
          ? ['read-write-1-to-clear', METHOD_NAMES[i - 2].toUpperCase()]
          : ['read-write-self-clearing']
  );
  const selectors = [field('NEXT', '[1:0]', 'read-write'), field('SUM', '[4:4]', 'read-write')];
  return `- name: CSR
  addressBlocks:
    - name: CSR
      baseAddress: 0
      usage: register
      access: read-write
      defaultRegWidth: 32
      registers:
        - { name: CTRL, offset: 0, fields: [${only('read-write')}] }
        - { name: STATUS, offset: 4, fields: [${only('read-only')}] }
        - { name: EVENTS, offset: 8, fields: [${only('write-1-to-clear')}] }
        - { name: START, offset: 12, fields: [${only('write-self-clearing')}] }
        - { name: NEXT, offset: 16, fields: [${mixed}] }
        - { name: FIRST, offset: 20, fields: [${selectors.join(', ')}] }
        - name: CHANNEL
          offset: 64
          count: 2
          stride: 16
          registers:
            - { name: LAST, offset: 0, fields: [${only('read-write')}] }
            - { name: PREV, offset: 4, fields: [${mixed}] }
            - { name: NUM, offset: 8, fields: [${only('read-only')}] }
        - name: BANK
          offset: 96
          count: 3
          stride: 16
          selector: FIRST.NEXT
          registers:
            - { name: LEN, offset: 0, fields: [${only('read-write')}] }
            - { name: NAME, offset: 4, fields: [${mixed}] }
        - { name: PRODUCT, offset: 128, count: 2, stride: 4, selector: FIRST.SUM, fields: [${only('read-write')}] }
        - { name: ITOA, offset: 136, count: 2, stride: 4, fields: [${only('read-only')}] }
`;
}

/** Generates the core and returns its RTL files in compile order. */
async function generate(
  dir: string,
  hdlLanguage: 'vhdl' | 'systemverilog',
  registerArrayStyle: 'flat' | 'indexed',
  mmYaml = memoryMap()
): Promise<string[]> {
  const ipYamlPath = path.join(dir, `${NAME}.ip.yml`);
  fs.writeFileSync(ipYamlPath, IP_YAML);
  fs.writeFileSync(path.join(dir, 'csr.mm.yml'), mmYaml);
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
    // On macOS, the linker that GHDL calls can warn about the version of the system.
    expect(elaborate.stderr.replace(/^ld: warning: .*\n/gm, '')).toBe('');
    expect(elaborate.status).toBe(0);
  });

  it('SystemVerilog: no field has the name of a method, and Verilator accepts the core', async () => {
    const files = await generate(dir, 'systemverilog', style, methodNamesMap());
    const words = METHOD_NAMES.join('|');
    const pkg = fs.readFileSync(files[0], 'utf8');
    // The structs declare only the new names, so Verilator rejects every use of an old one.
    expect(pkg).not.toMatch(new RegExp(`^ *logic.* (${words});`, 'm'));
    expect(pkg).toMatch(/^ *logic.* first_reg;/m);
    if (guardTier1('verilator', () => toolOnPath(VERILATOR))) {
      return;
    }
    const lint = spawnSync(VERILATOR, ['--lint-only', '--top-module', NAME, ...files], {
      encoding: 'utf8',
    });
    expect(lint.stderr).toBe('');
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
