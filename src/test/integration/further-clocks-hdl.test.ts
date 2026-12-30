/**
 * Every further clock and reset must reach the core, each at its own port. The top level used to
 * pass on only the first clock and the first reset.
 *
 * Bug E of docs/superpowers/specs/2026-12-29-systemverilog-hardware-results.md. Simulates a core
 * with logic for its third and fourth clock, and compiles the other kinds of cores: VHDL with GHDL,
 * SystemVerilog with Icarus Verilog. The names are tested in furtherClocks.node.test.ts.
 */
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { spawnSync } from 'child_process';
import { runCliGenerate } from '../../cli/generate';
import { devResourceRoots } from '../../services/ResourceRoots';
import { guardTier1, toolOnPath } from './tier';

type Language = 'vhdl' | 'systemverilog';

const NAME = 'further_clocks';
const roots = devResourceRoots(path.resolve(__dirname, '../../..'));

const CLOCKS = ['sys_clk', 'pix_clk', 'mem_clk', 'audio_clk'];
/** The first and the second reset are active-low. */
const RESETS = ['sys_rst_n', 'mem_rst_n', 'audio_rst'];

const SLAVE = `
  - { name: csr, type: "ipcraft:busif:avalon_mm:1.0", mode: slave, physicalPrefix: avs_,
      associatedClock: sys_clk, associatedReset: sys_rst_n, memoryMapRef: CSR,
      useOptionalPorts: [address, read, write, byteenable, writedata, readdata] }`;
const STREAM = `
  - { name: video, type: "ipcraft:busif:axi_stream:1.0", mode: master, physicalPrefix: m_axis_,
      associatedClock: sys_clk, associatedReset: sys_rst_n, endianness: ENDIANNESS }`;
const TOGGLES = `ports:
  - { name: mem_toggle, direction: out, width: 1 }
  - { name: audio_toggle, direction: out, width: 1 }`;
const INTERRUPT = 'interrupts: [{ name: o_irq, direction: out, sensitivity: LEVEL_HIGH }]';
const REGISTERS = `registers:
        - { name: R0, offset: 0, access: read-write, fields: [{ name: V, bits: "[31:0]", access: read-write }] }
        - { name: R1, offset: 4, access: read-only, fields: [{ name: V, bits: "[31:0]", access: read-only }] }`;

interface Core {
  clocks?: string[];
  resets?: string[];
  interfaces?: string[];
  /** Further lines of the .ip.yml */
  ports?: string[];
  registers?: string;
}

let dir: string;
beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ipcraft-further-clocks-hdl-'));
});
afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

function run(command: string, args: string[]): string {
  const result = spawnSync(command, args, { cwd: dir, encoding: 'utf8', timeout: 60_000 });
  const output = result.stdout + result.stderr;
  if (result.status !== 0) {
    throw new Error(`${command} ${args[0]} failed:\n${output}`);
  }
  return output;
}

/** Generates the core and returns its files in the order for the compiler. */
async function generate(language: Language, core: Core): Promise<string[]> {
  const { clocks = CLOCKS, resets = RESETS, interfaces = [SLAVE], ports = [] } = core;
  const signals = (names: string[]) =>
    names.map(
      (name) =>
        `{ name: ${name}, direction: in${name.includes('rst') ? `, polarity: ${name.endsWith('_n') ? 'activeLow' : 'activeHigh'}` : ''} }`
    );
  const ipYamlPath = path.join(dir, `${NAME}.ip.yml`);
  fs.writeFileSync(
    ipYamlPath,
    [
      'apiVersion: "1.4"',
      `vlnv: { vendor: ipcraft, library: test, name: ${NAME}, version: 1.0.0 }`,
      `clocks: [${signals(clocks).join(', ')}]`,
      `resets: [${signals(resets).join(', ')}]`,
      `busInterfaces:${interfaces.join('')}`,
      ...ports,
      interfaces.includes(SLAVE) ? 'memoryMaps: { import: csr.mm.yml }' : '',
    ].join('\n')
  );
  fs.writeFileSync(
    path.join(dir, 'csr.mm.yml'),
    `- name: CSR
  addressBlocks:
    - name: CSR
      baseAddress: 0
      usage: register
      defaultRegWidth: 32
      ${core.registers ?? REGISTERS}
`
  );
  const result = await runCliGenerate(
    { ipYamlPath, targets: [], hdlLanguage: language, scaffoldPack: 'builtin-ipcraft' },
    roots
  );
  if (!result.success) {
    throw new Error(result.error);
  }
  const ending = language === 'vhdl' ? 'vhd' : 'sv';
  return ['_pkg', '_regs', '_core', '_avmm', '']
    .map((unit) => path.join(dir, 'rtl', `${NAME}${unit}.${ending}`))
    .filter((file) => fs.existsSync(file));
}

/** Compiles the files with `top` as the top level. */
function compile(language: Language, files: string[], top: string): void {
  if (language === 'vhdl') {
    run('ghdl', ['-a', '--std=08', ...files]);
    run('ghdl', ['-e', '--std=08', top]);
  } else {
    run('iverilog', ['-g2012', '-s', top, '-o', 'sim.vvp', ...files]);
  }
}

/** Adds a flip-flop in the third and one in the fourth clock domain to the generated core. */
function addToggles(language: Language): void {
  const file = path.join(dir, 'rtl', `${NAME}_core.${language === 'vhdl' ? 'vhd' : 'sv'}`);
  const source = fs.readFileSync(file, 'utf8');
  const [end, logic] =
    language === 'vhdl'
      ? [
          'end architecture',
          `  process (mem_clk) begin
    if rising_edge(mem_clk) then
      mem_toggle <= not mem_toggle when mem_rst_n = '1' else '0';
    end if;
  end process;
  process (audio_clk) begin
    if rising_edge(audio_clk) then
      audio_toggle <= not audio_toggle when audio_rst = '0' else '0';
    end if;
  end process;
`,
        ]
      : [
          'endmodule',
          `  always_ff @(posedge mem_clk) mem_toggle <= mem_rst_n ? ~mem_toggle : 1'b0;
  always_ff @(posedge audio_clk) audio_toggle <= audio_rst ? 1'b0 : ~audio_toggle;
`,
        ];
  expect(source.split(end)).toHaveLength(2);
  fs.writeFileSync(file, source.replace(end, logic + end));
}

/** Set a reset, or give one clock one pulse and then expect these values of the two outputs. */
type Step = { set: string; to: 0 | 1 } | { pulse: string; then?: '00' | '01' | '10' | '11' };

/** `then` is mem_toggle, audio_toggle. The first reset stays active: it must not hold the outputs. */
const STEPS: Step[] = [
  { set: 'sys_rst_n', to: 0 },
  // Both are held by their resets.
  { set: 'mem_rst_n', to: 0 },
  { set: 'audio_rst', to: 1 },
  { pulse: 'audio_clk' },
  { pulse: 'mem_clk', then: '00' },
  { pulse: 'audio_clk', then: '00' },
  // Only the third clock domain runs.
  { set: 'mem_rst_n', to: 1 },
  { pulse: 'mem_clk', then: '10' },
  { pulse: 'audio_clk', then: '10' },
  // Both run, each with its own clock only.
  { set: 'audio_rst', to: 0 },
  { pulse: 'audio_clk', then: '11' },
  { pulse: 'mem_clk', then: '01' },
  { pulse: 'sys_clk', then: '01' },
  { pulse: 'pix_clk', then: '01' },
  { pulse: 'mem_clk', then: '11' },
  // Only the fourth clock domain runs.
  { set: 'mem_rst_n', to: 0 },
  { pulse: 'mem_clk', then: '01' },
  { pulse: 'mem_clk', then: '01' },
  { pulse: 'audio_clk', then: '00' },
  { pulse: 'audio_clk', then: '01' },
];
const CHECKS = STEPS.filter((step) => 'pulse' in step && step.then).length;

function svTestbench(): string {
  const steps = STEPS.map((step, i) => {
    if ('set' in step) {
      return `    ${step.set} = ${step.to};`;
    }
    const pulse = `    #1 ${step.pulse} = 1; #1 ${step.pulse} = 0; #1;`;
    return step.then
      ? `${pulse} $display("%s step ${i} ${step.pulse}: %b", toggles === 2'b${step.then} ? "PASS" : "FAIL", toggles);`
      : pulse;
  });
  const inputs = [...CLOCKS, ...RESETS];
  return `\`timescale 1ns/1ps
module bench;
  logic ${inputs.map((name) => `${name} = 0`).join(', ')};
  logic [1:0] toggles;
  ${NAME} dut (${inputs.map((name) => `.${name}(${name})`).join(', ')},
    .mem_toggle(toggles[1]), .audio_toggle(toggles[0]),
    .avs_address('0), .avs_read(1'b0), .avs_write(1'b0), .avs_byteenable(4'd0),
    .avs_writedata(32'd0), .avs_readdata());
  initial begin
${steps.join('\n')}
    $finish;
  end
endmodule
`;
}

function vhdlTestbench(): string {
  const steps = STEPS.map((step, i) => {
    if ('set' in step) {
      return `    ${step.set} <= '${step.to}';`;
    }
    const pulse = `    wait for 1 ns; ${step.pulse} <= '1'; wait for 1 ns; ${step.pulse} <= '0'; wait for 1 ns;`;
    return step.then ? `${pulse} check("${step.then}", "step ${i} ${step.pulse}");` : pulse;
  });
  const inputs = [...CLOCKS, ...RESETS];
  return `library ieee;
use ieee.std_logic_1164.all;
entity bench is end entity;
architecture sim of bench is
  signal ${inputs.join(', ')} : std_logic := '0';
  signal toggles : std_logic_vector(1 downto 0);
begin
  dut : entity work.${NAME} port map (${inputs.map((name) => `${name} => ${name}`).join(', ')},
    mem_toggle => toggles(1), audio_toggle => toggles(0),
    avs_address => (others => '0'), avs_read => '0', avs_write => '0',
    avs_byteenable => (others => '0'), avs_writedata => (others => '0'), avs_readdata => open);
  process
    procedure check(expected : std_logic_vector(1 downto 0); what : string) is
    begin
      if toggles = expected then report "PASS " & what;
      else report "FAIL " & what & ": " & to_string(toggles); end if;
    end procedure;
  begin
${steps.join('\n')}
    wait;
  end process;
end architecture;
`;
}

describe.each([
  ['vhdl', 'ghdl'],
  ['systemverilog', 'iverilog'],
] as Array<[Language, string]>)('further clocks and resets: %s', (language, tool) => {
  it('the third and the fourth clock work in the core, each with its own reset', async () => {
    if (guardTier1(tool, () => toolOnPath(tool))) {
      return;
    }
    const files = await generate(language, { ports: [TOGGLES] });
    addToggles(language);
    // Not `tb`: GHDL can write a program with this name, and the core has a folder tb.
    const testbench = path.join(dir, language === 'vhdl' ? 'bench.vhd' : 'bench.sv');
    fs.writeFileSync(testbench, language === 'vhdl' ? vhdlTestbench() : svTestbench());
    compile(language, [...files, testbench], 'bench');
    const output =
      language === 'vhdl' ? run('ghdl', ['-r', '--std=08', 'bench']) : run('vvp', ['sim.vvp']);
    const lines = [...output.matchAll(/\b(?:PASS|FAIL) [^\r\n]*/g)].map((match) => match[0]);
    expect(lines.filter((line) => !line.startsWith('PASS'))).toEqual([]);
    expect(lines).toHaveLength(CHECKS);
  });

  const little = STREAM.replace('ENDIANNESS', 'little');
  const big = STREAM.replace('ENDIANNESS', 'big');
  it.each<[string, Core]>([
    ['registers only', {}],
    ['registers, clocks only', { resets: RESETS.slice(0, 1) }],
    ['registers, resets only', { clocks: CLOCKS.slice(0, 1) }],
    ['no registers', { registers: 'registers: []' }],
    ['no registers, clocks only', { registers: 'registers: []', resets: RESETS.slice(0, 1) }],
    ['no registers, resets only', { registers: 'registers: []', clocks: CLOCKS.slice(0, 1) }],
    ['a second interface', { interfaces: [SLAVE, little] }],
    ['a second interface with big-endian data', { interfaces: [SLAVE, big] }],
    ['an interrupt', { ports: [INTERRUPT] }],
    ['all kinds of ports', { interfaces: [SLAVE, little], ports: [TOGGLES, INTERRUPT] }],
    ['no slave, but big-endian data', { interfaces: [big] }],
    ['no slave, but big-endian data, clocks only', { interfaces: [big], resets: ['sys_rst_n'] }],
    ['no slave, but big-endian data, resets only', { interfaces: [big], clocks: ['sys_clk'] }],
  ])('compiles with %s', async (_case, core) => {
    if (guardTier1(tool, () => toolOnPath(tool))) {
      return;
    }
    const files = await generate(language, core);
    expect(files.map((file) => path.parse(file).name)).toContain(`${NAME}_core`);
    compile(language, files, NAME);
  });
});
