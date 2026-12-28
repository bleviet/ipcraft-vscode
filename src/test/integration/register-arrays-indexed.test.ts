/**
 * Indexed register-array style (`registerArrayStyle: 'indexed'`, VHDL).
 *
 *   - Compile gate: every example core that has a register array is generated in the indexed
 *     style and analyzed, elaborated and synthesized with GHDL.
 *   - Behavior: the `array_regs` fixture (a group array whose element has read-write, read-only,
 *     W1C-with-pulse, self-clearing and change-of-state registers, plus flat arrays with and
 *     without fields) is simulated through the bus. The same testbench runs against both styles
 *     and both G_REG_WRITE settings: the bus-visible behavior must not depend on the style, only
 *     the accessors that touch regs_in / regs_out differ.
 *
 * Skip with SKIP_GHDL=1; self-skips when ghdl is not on PATH (see tier.ts).
 */

import * as path from 'path';
import * as fs from 'fs';
import * as os from 'os';
import { spawnSync } from 'child_process';
import type { RegisterArrayStyle } from '../../generator/types';
import { generateFixtures } from './generator';
import {
  generateRegs,
  parseChecks,
  runGhdl,
  simulateSv,
  type HdlLanguage,
} from './registerArraysHarness';
import { VERILATOR, guardTier1, toolOnPath } from './tier';

const FIXTURES_DIR = path.join(__dirname, '../fixtures/register-arrays');
const IP_YAML = path.join(FIXTURES_DIR, 'array_regs.ip.yml');
const OUTPUT_BASE = path.join(os.tmpdir(), `ipcraft-register-arrays-${process.pid}`);

afterAll(() => {
  fs.rmSync(OUTPUT_BASE, { recursive: true, force: true });
});

describe('indexed register arrays: GHDL compile of the example cores', () => {
  it('analyzes, elaborates and synthesizes every core that has a register array', async () => {
    if (guardTier1('ghdl', () => toolOnPath('ghdl'))) {
      return;
    }
    const fixtures = (await generateFixtures('indexed')).filter((f) => f.success);

    const withArrays = fixtures.filter((f) =>
      fs
        .readdirSync(path.join(f.outputDir, 'rtl'))
        .filter((file) => file.endsWith('_pkg.vhd'))
        .some((file) =>
          fs.readFileSync(path.join(f.outputDir, 'rtl', file), 'utf8').includes('C_ARR_')
        )
    );
    const names = withArrays.map((f) => f.name);
    expect(names).toEqual(
      expect.arrayContaining([
        'examples/comprehensive_axi_vhdl_indexed',
        'examples/comprehensive_avalon_vhdl_indexed',
        'examples/banked_channels_vhdl_indexed',
        'examples/daq_controller_vhdl_indexed',
      ])
    );

    const failures: string[] = [];
    for (const fixture of withArrays) {
      const ordered = fixture.rtlOrder.filter((f) => f.startsWith('rtl/') && f.endsWith('.vhd'));
      const isTopCandidate = (f: string) => !/_(pkg|regs|axil|avmm|axi4)\.vhd$/.test(f);
      const topFile =
        ordered.find((f) => isTopCandidate(f) && !f.endsWith('_core.vhd')) ??
        ordered.find(isTopCandidate);
      const top = path.basename(topFile ?? '', '.vhd');
      const workdir = fs.mkdtempSync(path.join(os.tmpdir(), 'ipcraft-ghdl-idx-'));
      try {
        for (const args of [
          ['-a', '--std=08', `--workdir=${workdir}`, ...ordered],
          ['-e', '--std=08', `--workdir=${workdir}`, top],
          ['--synth', '--std=08', `--workdir=${workdir}`, top],
        ]) {
          const { ok, output } = runGhdl(args, fixture.outputDir);
          if (!ok) {
            failures.push(`${fixture.name}: ghdl ${args[0]} failed\n${output}`);
            break;
          }
        }
      } finally {
        fs.rmSync(workdir, { recursive: true, force: true });
      }
    }
    expect(failures).toEqual([]);
  });
});

const generateArrayRegs = (
  style: RegisterArrayStyle,
  ipYaml: string = IP_YAML,
  name = 'array_regs',
  hdlLanguage: HdlLanguage = 'vhdl'
): Promise<string> => generateRegs(OUTPUT_BASE, style, ipYaml, name, hdlLanguage);

/** The shared testbench with the hardware accessors of `style` spliced in at its marker. */
function writeTestbench(style: RegisterArrayStyle, dir: string): string {
  const tb = fs.readFileSync(path.join(FIXTURES_DIR, 'tb_array_regs.vhd'), 'utf8');
  const accessors = fs.readFileSync(path.join(FIXTURES_DIR, `accessors_${style}.vhd.inc`), 'utf8');
  const marker = '    -- @ACCESSORS@';
  expect(tb).toContain(marker);
  const out = path.join(dir, 'tb_array_regs.vhd');
  fs.writeFileSync(
    out,
    tb.replace(marker, () => accessors)
  );
  return out;
}

describe('register arrays: bus behavior is the same in both styles (GHDL simulation)', () => {
  const styles: RegisterArrayStyle[] = ['flat', 'indexed'];
  const regWriteSettings = [false, true];

  for (const style of styles) {
    for (const regWrite of regWriteSettings) {
      it(`${style} style, G_REG_WRITE=${regWrite}`, async () => {
        if (guardTier1('ghdl', () => toolOnPath('ghdl'))) {
          return;
        }
        const outputDir = await generateArrayRegs(style);
        const tb = writeTestbench(style, outputDir);
        const pkg = path.join(outputDir, 'rtl/array_regs_pkg.vhd');
        const regs = path.join(outputDir, 'rtl/array_regs_regs.vhd');

        const workdir = fs.mkdtempSync(path.join(os.tmpdir(), 'ipcraft-ghdl-arr-'));
        let output = '';
        try {
          for (const args of [
            ['-a', '--std=08', `--workdir=${workdir}`, pkg, regs, tb],
            ['-e', '--std=08', `--workdir=${workdir}`, 'tb_array_regs'],
          ]) {
            const { ok, output: log } = runGhdl(args);
            if (!ok) {
              throw new Error(`ghdl ${args[0]} failed:\n${log}`);
            }
          }
          output = runGhdl([
            '-r',
            '--std=08',
            `--workdir=${workdir}`,
            'tb_array_regs',
            `-gG_REG_WRITE=${regWrite}`,
            '--stop-time=100us',
          ]).output;
        } finally {
          fs.rmSync(workdir, { recursive: true, force: true });
        }

        const checks = parseChecks(output);
        const failed = Object.entries(checks).filter(([, status]) => status === 'FAIL');
        expect(failed).toEqual([]);
        expect(Object.keys(checks).length).toBeGreaterThan(60);
        expect(output).toContain('ARRAYS DONE: ALL PASS');
      });
    }
  }
});

/**
 * Layouts the indexed shape cannot describe (or has to name carefully). Each is generated in both
 * styles; a write sweep over every word address followed by a read sweep must read back the same
 * at every address, and the indexed core must compile.
 */
const rwRegister = (name: string, offset: number, extra = '') =>
  `    - name: ${name}\n      offset: ${offset}\n${extra}      fields:\n` +
  `      - { name: V, bits: '[31:0]', access: read-write }\n`;
const groupArray = (name: string, offset: number, stride: number, members: string) =>
  `    - name: ${name}\n      offset: ${offset}\n      count: 2\n      stride: ${stride}\n` +
  `      registers:\n${members.replace(/^(?=.)/gm, '    ')}`;

/** The sweep cases whose arrays stay indexed; the others must come out unrolled. */
const INDEXED_SWEEP_CASES = new Set(['groupNamedRegs', 'reservedWordMember']);

const SWEEP_CASES: Record<string, string> = {
  interleavedFlatArrays: ['A', 'B']
    .map(
      (n, i) =>
        `    - name: ${n}\n      offset: ${4 * i}\n      count: 4\n      stride: 8\n` +
        `      fields:\n      - { name: V, bits: '[31:0]', access: read-write }\n`
    )
    .join(''),
  scalarsInPadding:
    groupArray('CH', 0, 0x10, rwRegister('R', 0)) + rwRegister('S', 8) + rwRegister('T', 0x18),
  elementBeyondStride: groupArray('CH', 0, 4, rwRegister('R0', 0) + rwRegister('R1', 8)),
  groupNamedRegs: rwRegister('CTRL', 0) + groupArray('REGS', 0x10, 8, rwRegister('R', 0)),
  reservedWordMember:
    groupArray('CH', 0x10, 0x10, rwRegister('PARAMETER', 0) + rwRegister('MODE', 4)) +
    rwRegister('TAIL', 0x40),
};

function writeSweepCore(dir: string, registers: string): string {
  fs.mkdirSync(dir, { recursive: true });
  const ip = fs
    .readFileSync(IP_YAML, 'utf8')
    .replace(/array_regs/g, 'sweep_core')
    .replace(/AWADDR: 10/, 'AWADDR: 8')
    .replace(/ARADDR: 10/, 'ARADDR: 8');
  fs.writeFileSync(path.join(dir, 'sweep_core.ip.yml'), ip);
  fs.writeFileSync(
    path.join(dir, 'sweep_core.mm.yml'),
    `- name: CSR_MAP\n  addressBlocks:\n  - name: BLK\n    baseAddress: 0\n    usage: register\n    registers:\n${registers}`
  );
  return path.join(dir, 'sweep_core.ip.yml');
}

/** Write every word of the first 0x80 bytes, read every word back; the reads are the result. */
const SWEEP_TB = `library ieee;
use ieee.std_logic_1164.all;
use ieee.numeric_std.all;
use work.sweep_core_pkg.all;

entity tb_sweep is
  generic (G_REG_WRITE : boolean := false);
end entity;

architecture sim of tb_sweep is
  signal clk, rst, wr_en, rd_en, rd_valid : std_logic := '0';
  signal wr_addr, rd_addr : std_logic_vector(C_ADDR_WIDTH-1 downto 0) := (others => '0');
  signal wr_data, rd_data : std_logic_vector(31 downto 0) := (others => '0');
  signal wr_strb : std_logic_vector(3 downto 0) := (others => '0');
  signal regs_out : t_regs_sw2hw;
  signal done : boolean := false;
begin
  dut : entity work.sweep_core_regs
    generic map(G_REG_WRITE => G_REG_WRITE)
    port map(clk=>clk, rst=>rst, wr_en=>wr_en, wr_addr=>wr_addr, wr_data=>wr_data,
             wr_strb=>wr_strb, rd_en=>rd_en, rd_addr=>rd_addr, rd_data=>rd_data,
             rd_valid=>rd_valid, regs_out=>regs_out);
  clk <= not clk after 5 ns when not done else '0';
  stim : process
  begin
    rst <= '1';
    wait for 33 ns;
    wait until rising_edge(clk);
    rst <= '0';
    for k in 0 to 31 loop
      wait until rising_edge(clk);
      wr_en <= '1'; wr_addr <= std_logic_vector(to_unsigned(4 * k, C_ADDR_WIDTH));
      wr_data <= std_logic_vector(to_unsigned(16#A000# + 4 * k, 32)); wr_strb <= "1111";
      wait until rising_edge(clk);
      wr_en <= '0';
      wait until rising_edge(clk);
    end loop;
    for k in 0 to 31 loop
      wait until rising_edge(clk);
      rd_en <= '1'; rd_addr <= std_logic_vector(to_unsigned(4 * k, C_ADDR_WIDTH));
      wait until rising_edge(clk);
      rd_en <= '0';
      wait for 1 ns;
      report "RD " & integer'image(4 * k) & " = " & to_hstring(rd_data);
    end loop;
    done <= true;
    wait;
  end process;
end architecture;
`;

function simulateSweep(outputDir: string, regWrite: boolean): Record<string, string> {
  const tb = path.join(outputDir, 'tb_sweep.vhd');
  fs.writeFileSync(tb, SWEEP_TB);
  const workdir = fs.mkdtempSync(path.join(os.tmpdir(), 'ipcraft-ghdl-sweep-'));
  try {
    for (const args of [
      [
        '-a',
        '--std=08',
        `--workdir=${workdir}`,
        path.join(outputDir, 'rtl/sweep_core_pkg.vhd'),
        path.join(outputDir, 'rtl/sweep_core_regs.vhd'),
        tb,
      ],
      ['-e', '--std=08', `--workdir=${workdir}`, 'tb_sweep'],
    ]) {
      const { ok, output } = runGhdl(args);
      if (!ok) {
        throw new Error(`ghdl ${args[0]} failed:\n${output}`);
      }
    }
    const { output } = runGhdl([
      '-r',
      '--std=08',
      `--workdir=${workdir}`,
      'tb_sweep',
      `-gG_REG_WRITE=${regWrite}`,
      '--stop-time=100us',
    ]);
    const reads: Record<string, string> = {};
    for (const m of output.matchAll(/RD (\d+) = ([0-9A-F]+)/g)) {
      reads[m[1]] = m[2];
    }
    return reads;
  } finally {
    fs.rmSync(workdir, { recursive: true, force: true });
  }
}

describe('layouts the indexed style leaves unrolled or names carefully (GHDL simulation)', () => {
  for (const [label, registers] of Object.entries(SWEEP_CASES)) {
    for (const regWrite of [false, true]) {
      it(`${label}: indexed reads back like flat, G_REG_WRITE=${regWrite}`, async () => {
        if (guardTier1('ghdl', () => toolOnPath('ghdl'))) {
          return;
        }
        const ipYaml = writeSweepCore(path.join(OUTPUT_BASE, 'src', label), registers);
        const flat = simulateSweep(await generateArrayRegs('flat', ipYaml, `${label}`), regWrite);
        const indexedDir = await generateArrayRegs('indexed', ipYaml, `${label}`);
        const indexed = simulateSweep(indexedDir, regWrite);

        // over-rejection must not pass silently: these cases really come out indexed
        const pkg = fs.readFileSync(path.join(indexedDir, 'rtl/sweep_core_pkg.vhd'), 'utf8');
        expect(pkg.includes('C_ARR_')).toBe(INDEXED_SWEEP_CASES.has(label));

        expect(Object.keys(flat)).toHaveLength(32);
        // the sweep reached registers: some address reads back what was written
        expect(Object.values(flat).some((v) => v !== '00000000')).toBe(true);
        expect(indexed).toEqual(flat);
      });
    }
  }
});

describe('indexed register arrays: SystemVerilog', () => {
  it('compiles every core that has a register array with iverilog and lints it with verilator', async () => {
    if (guardTier1('iverilog', () => toolOnPath('iverilog'))) {
      return;
    }
    const fixtures = (await generateFixtures('indexed')).filter(
      (f) => f.success && f.name.endsWith('_sv_indexed')
    );
    const withArrays = fixtures.filter((f) =>
      fs
        .readdirSync(path.join(f.outputDir, 'rtl'))
        .filter((file) => file.endsWith('_pkg.sv'))
        .some((file) =>
          fs.readFileSync(path.join(f.outputDir, 'rtl', file), 'utf8').includes('C_ARR_')
        )
    );
    expect(withArrays.map((f) => f.name)).toEqual(
      expect.arrayContaining([
        'examples/comprehensive_axi_sv_indexed',
        'examples/comprehensive_avalon_sv_indexed',
        'examples/banked_channels_sv_indexed',
        'examples/daq_controller_sv_indexed',
        'examples/multi_interface_accelerator_sv_indexed',
      ])
    );

    const failures: string[] = [];
    for (const fixture of withArrays) {
      const ordered = fixture.rtlOrder.filter((f) => f.startsWith('rtl/') && f.endsWith('.sv'));
      const isTopCandidate = (f: string) => !/_(pkg|regs|axil|avmm|axi4)\.sv$/.test(f);
      const topFile =
        ordered.find((f) => isTopCandidate(f) && !f.endsWith('_core.sv')) ??
        ordered.find(isTopCandidate);
      const top = path.basename(topFile ?? '', '.sv');

      const out = path.join(os.tmpdir(), `ipcraft-iverilog-idx-${process.pid}.vvp`);
      const compile = spawnSync('iverilog', ['-g2012', '-o', out, ...ordered], {
        cwd: fixture.outputDir,
        encoding: 'utf8',
        timeout: 120_000,
      });
      fs.rmSync(out, { force: true });
      if (compile.status !== 0) {
        failures.push(`${fixture.name}: iverilog failed\n${compile.stderr || compile.stdout}`);
      }
      if (toolOnPath(VERILATOR)) {
        const lint = spawnSync(VERILATOR, ['--lint-only', '--top-module', top, ...ordered], {
          cwd: fixture.outputDir,
          encoding: 'utf8',
          timeout: 120_000,
        });
        if (lint.status !== 0) {
          failures.push(`${fixture.name}: verilator failed\n${lint.stderr || lint.stdout}`);
        }
      }
    }
    expect(failures).toEqual([]);
  });
});

/** The shared SystemVerilog testbench with the accessors of `style` spliced in at its marker. */
function writeTestbenchSv(style: RegisterArrayStyle, dir: string): string {
  const tb = fs.readFileSync(path.join(FIXTURES_DIR, 'tb_array_regs.sv'), 'utf8');
  const accessors = fs.readFileSync(path.join(FIXTURES_DIR, `accessors_${style}.sv.inc`), 'utf8');
  const marker = '  // @ACCESSORS@';
  expect(tb).toContain(marker);
  const out = path.join(dir, 'tb_array_regs.sv');
  fs.writeFileSync(
    out,
    tb.replace(marker, () => accessors)
  );
  return out;
}

describe('register arrays: bus behavior is the same in both styles (Icarus simulation)', () => {
  for (const style of ['flat', 'indexed'] as const) {
    it(`${style} style`, async () => {
      if (guardTier1('iverilog', () => toolOnPath('iverilog'))) {
        return;
      }
      const outputDir = await generateArrayRegs(
        style,
        path.join(FIXTURES_DIR, 'array_regs_sv.ip.yml'),
        'array_regs_sv',
        'systemverilog'
      );
      const tb = writeTestbenchSv(style, outputDir);
      const output = simulateSv([
        path.join(outputDir, 'rtl/array_regs_pkg.sv'),
        path.join(outputDir, 'rtl/array_regs_regs.sv'),
        tb,
      ]);

      const checks = parseChecks(output);
      expect(Object.entries(checks).filter(([, status]) => status === 'FAIL')).toEqual([]);
      expect(Object.keys(checks).length).toBeGreaterThan(60);
      expect(output).toContain('ARRAYS DONE: ALL PASS');
    });
  }
});

/** Write every word of the first 0x80 bytes, read every word back; the reads are the result. */
const SWEEP_TB_SV = `\`timescale 1ns/1ps
module tb_sweep;
  import sweep_core_pkg::*;
  logic clk = 0;
  logic rst;
  logic wr_en; logic [C_ADDR_WIDTH-1:0] wr_addr; logic [31:0] wr_data; logic [3:0] wr_strb;
  logic rd_en; logic [C_ADDR_WIDTH-1:0] rd_addr; logic [31:0] rd_data; logic rd_valid;
  regs_sw2hw_t regs_out;
  sweep_core_regs dut(.*);
  always #5 clk = ~clk;
  initial begin
    wr_en = 0; wr_addr = 0; wr_data = 0; wr_strb = 0; rd_en = 0; rd_addr = 0;
    rst = 1;
    repeat (3) @(posedge clk);
    @(posedge clk); rst = 0;
    for (int k = 0; k < 32; k++) begin
      @(posedge clk);
      wr_en = 1; wr_addr = C_ADDR_WIDTH'(4 * k); wr_data = 32'('hA000 + 4 * k); wr_strb = 4'hF;
      @(posedge clk);
      wr_en = 0;
      @(posedge clk);
    end
    for (int k = 0; k < 32; k++) begin
      @(posedge clk);
      rd_en = 1; rd_addr = C_ADDR_WIDTH'(4 * k);
      @(posedge clk);
      rd_en = 0;
      #1 $display("RD %0d = %08X", 4 * k, rd_data);
    end
    $finish;
  end
endmodule
`;

describe('layouts the indexed style leaves unrolled or names carefully (Icarus simulation)', () => {
  for (const [label, registers] of Object.entries(SWEEP_CASES)) {
    it(`${label}: indexed reads back like flat`, async () => {
      if (guardTier1('iverilog', () => toolOnPath('iverilog'))) {
        return;
      }
      const ipYaml = writeSweepCore(path.join(OUTPUT_BASE, 'src-sv', label), registers);
      const reads: Record<string, Record<string, string>> = {};
      for (const style of ['flat', 'indexed'] as const) {
        const outputDir = await generateArrayRegs(style, ipYaml, label, 'systemverilog');
        const tb = path.join(outputDir, 'tb_sweep.sv');
        fs.writeFileSync(tb, SWEEP_TB_SV);
        const output = simulateSv([
          path.join(outputDir, 'rtl/sweep_core_pkg.sv'),
          path.join(outputDir, 'rtl/sweep_core_regs.sv'),
          tb,
        ]);
        reads[style] = {};
        for (const m of output.matchAll(/RD (\d+) = ([0-9A-F]+)/g)) {
          reads[style][m[1]] = m[2];
        }
        if (style === 'indexed') {
          const pkg = fs.readFileSync(path.join(outputDir, 'rtl/sweep_core_pkg.sv'), 'utf8');
          expect(pkg.includes('C_ARR_')).toBe(INDEXED_SWEEP_CASES.has(label));
        }
      }
      expect(Object.keys(reads.flat)).toHaveLength(32);
      expect(Object.values(reads.flat).some((v) => v !== '00000000')).toBe(true);
      expect(Object.values(reads.flat).some((v) => /X/.test(v))).toBe(false);
      expect(reads.indexed).toEqual(reads.flat);
    });
  }
});
