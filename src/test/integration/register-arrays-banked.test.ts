/**
 * Banked register arrays (`selector`): one address window whose instance a selector field chooses.
 *
 * The `banked_regs` fixture has a banked group array with every access idiom (read-write,
 * read-only, W1C with hardware pulse and priority, self-clearing, change of state), banked flat
 * arrays sharing a selector or selected by a single bit, a selector register shared with a
 * read-write and a read-only field, a selector field wider than needed (so values select
 * nothing), a direct array and scalars around them. One testbench per language runs against both
 * `registerArrayStyle` values (banked arrays are rendered with array types in both) and, for
 * VHDL, both `G_REG_WRITE` settings. The whole core is compiled as well.
 *
 * Skip with SKIP_GHDL=1 / SKIP_IVERILOG=1; each half self-skips when its tool is not on PATH.
 */
import * as path from 'path';
import * as fs from 'fs';
import * as os from 'os';
import { spawnSync } from 'child_process';
import type { RegisterArrayStyle } from '../../generator/types';
import { VERILATOR, cocotbAvailable, guardTier1, runCocotbMake, toolOnPath } from './tier';
import {
  generateRegs,
  parseChecks,
  runGhdl,
  simulateSv,
  simulateVhdl,
  type HdlLanguage,
} from './registerArraysHarness';

const FIXTURES_DIR = path.join(__dirname, '../fixtures/register-arrays');
const IP_YAML = path.join(FIXTURES_DIR, 'banked_regs.ip.yml');
const OUTPUT_BASE = path.join(os.tmpdir(), `ipcraft-register-arrays-banked-${process.pid}`);
const STYLES: RegisterArrayStyle[] = ['flat', 'indexed'];

afterAll(() => {
  fs.rmSync(OUTPUT_BASE, { recursive: true, force: true });
});

const generate = (style: RegisterArrayStyle, language: HdlLanguage): Promise<string> =>
  generateRegs(OUTPUT_BASE, style, IP_YAML, 'banked_regs', language);

/** The testbench of `language` with the accessors of `style` spliced in at its two markers. */
function writeTestbench(language: HdlLanguage, style: RegisterArrayStyle, dir: string): string {
  const extension = language === 'vhdl' ? 'vhd' : 'sv';
  const comment = language === 'vhdl' ? '--' : '//';
  const indent = language === 'vhdl' ? '    ' : '  ';
  const read = (name: string) => fs.readFileSync(path.join(FIXTURES_DIR, name), 'utf8');
  const tb = read(`tb_banked_regs.${extension}`)
    .replace(`${indent}${comment} @DIRECT_ACCESSORS@`, () =>
      read(`banked_direct_${style}.${extension === 'vhd' ? 'vhd' : 'sv'}.inc`)
    )
    .replace(`${indent}${comment} @BANKED_ACCESSORS@`, () =>
      read(`banked_accessors.${extension === 'vhd' ? 'vhd' : 'sv'}.inc`)
    );
  expect(tb).not.toContain('@DIRECT_ACCESSORS@');
  expect(tb).not.toContain('@BANKED_ACCESSORS@');
  const out = path.join(dir, `tb_banked_regs.${extension}`);
  fs.writeFileSync(out, tb);
  return out;
}

function expectAllPass(output: string): void {
  const checks = parseChecks(output);
  expect(Object.entries(checks).filter(([, status]) => status === 'FAIL')).toEqual([]);
  expect(Object.keys(checks).length).toBeGreaterThan(100);
  expect(output).toContain('BANKED DONE: ALL PASS');
}

describe('banked register arrays: select, access and out-of-range behavior (GHDL)', () => {
  for (const style of STYLES) {
    for (const regWrite of [false, true]) {
      it(`${style} style, G_REG_WRITE=${regWrite}`, async () => {
        if (guardTier1('ghdl', () => toolOnPath('ghdl'))) {
          return;
        }
        const dir = await generate(style, 'vhdl');
        const output = simulateVhdl(
          [
            path.join(dir, 'rtl/banked_regs_pkg.vhd'),
            path.join(dir, 'rtl/banked_regs_regs.vhd'),
            writeTestbench('vhdl', style, dir),
          ],
          'tb_banked_regs',
          { G_REG_WRITE: String(regWrite) }
        );
        expectAllPass(output);
      });
    }
  }
});

describe('banked register arrays: select, access and out-of-range behavior (Icarus)', () => {
  for (const style of STYLES) {
    it(`${style} style`, async () => {
      if (guardTier1('iverilog', () => toolOnPath('iverilog'))) {
        return;
      }
      const dir = await generate(style, 'systemverilog');
      const output = simulateSv([
        path.join(dir, 'rtl/banked_regs_pkg.sv'),
        path.join(dir, 'rtl/banked_regs_regs.sv'),
        writeTestbench('systemverilog', style, dir),
      ]);
      expectAllPass(output);
    });
  }
});

/**
 * The generated cocotb testbench of the same core: `test_banked_register_arrays` selects each
 * instance and checks reset values, instance isolation and the selector values that select
 * nothing (SEL.INDEX is 4 bits wide for 3 instances, shared by CH and BK); PGA, 2 instances on a
 * 1-bit selector, adds selection and isolation only, since it has no unused values. banked_channels in testbench.test.ts has 16 instances on 4 bits, so
 * it never reaches the out-of-range checks.
 */
describe('banked register arrays: the generated cocotb testbench', () => {
  const cases = [
    { language: 'vhdl', sim: 'ghdl', tool: 'ghdl' },
    { language: 'systemverilog', sim: 'icarus', tool: 'iverilog' },
  ] as const;

  for (const { language, sim, tool } of cases) {
    for (const style of STYLES) {
      it(`passes with ${sim} for ${language} in ${style} style`, async () => {
        if (guardTier1(tool, () => toolOnPath(tool)) || guardTier1('cocotb', cocotbAvailable)) {
          return;
        }
        const dir = await generateRegs(
          OUTPUT_BASE,
          style,
          IP_YAML,
          'banked_regs_cocotb',
          language,
          true
        );
        const result = runCocotbMake(path.join(dir, 'tb'), sim);
        const output = `${result.stdout}${result.stderr}`;
        expect({ status: result.status, error: result.error?.message }).toEqual({
          status: 0,
          error: undefined,
        });
        expect(output).toMatch(/test_banked_register_arrays\s+PASS/);
      });
    }
  }
});

describe('banked register arrays: the whole core compiles', () => {
  const files = (extension: string) =>
    ['pkg', 'regs', 'core', 'axil']
      .map((part) => `rtl/banked_regs_${part}.${extension}`)
      .concat(`rtl/banked_regs.${extension}`);

  for (const style of STYLES) {
    it(`GHDL analyzes, elaborates and synthesizes the ${style} VHDL core`, async () => {
      if (guardTier1('ghdl', () => toolOnPath('ghdl'))) {
        return;
      }
      const dir = await generate(style, 'vhdl');
      const workdir = fs.mkdtempSync(path.join(os.tmpdir(), 'ipcraft-ghdl-banked-'));
      try {
        for (const args of [
          ['-a', '--std=08', `--workdir=${workdir}`, ...files('vhd')],
          ['-e', '--std=08', `--workdir=${workdir}`, 'banked_regs'],
          ['--synth', '--std=08', `--workdir=${workdir}`, 'banked_regs'],
        ]) {
          const { ok, output } = runGhdl(args, dir);
          expect({ step: args[0], ok, output: ok ? '' : output }).toEqual({
            step: args[0],
            ok: true,
            output: '',
          });
        }
      } finally {
        fs.rmSync(workdir, { recursive: true, force: true });
      }
    });

    it(`Icarus compiles and Verilator lints the ${style} SystemVerilog core`, async () => {
      if (guardTier1('iverilog', () => toolOnPath('iverilog'))) {
        return;
      }
      const dir = await generate(style, 'systemverilog');
      const out = path.join(os.tmpdir(), `ipcraft-iverilog-banked-${process.pid}.vvp`);
      const compile = spawnSync('iverilog', ['-g2012', '-o', out, ...files('sv')], {
        cwd: dir,
        encoding: 'utf8',
        timeout: 120_000,
      });
      fs.rmSync(out, { force: true });
      expect(compile.status).toBe(0);
      if (toolOnPath(VERILATOR)) {
        const lint = spawnSync(
          VERILATOR,
          ['--lint-only', '--top-module', 'banked_regs', ...files('sv')],
          { cwd: dir, encoding: 'utf8', timeout: 120_000 }
        );
        expect({ status: lint.status, output: lint.status === 0 ? '' : lint.stderr }).toEqual({
          status: 0,
          output: '',
        });
      }
    });
  }
});
