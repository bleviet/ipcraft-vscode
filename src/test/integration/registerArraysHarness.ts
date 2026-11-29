/**
 * Shared helpers of the register-array HDL integration tests: generation of a core in one language
 * and register-array style, and the GHDL / Icarus runs of a testbench.
 */
import * as path from 'path';
import * as fs from 'fs';
import * as os from 'os';
import { spawnSync } from 'child_process';
import { IpCoreScaffolder } from '../../generator/IpCoreScaffolder';
import { TemplateLoader } from '../../generator/TemplateLoader';
import { Logger } from '../../utils/Logger';
import { devResourceRoots } from '../../services/ResourceRoots';
import type { RegisterArrayStyle } from '../../generator/types';

const REPO_ROOT = path.resolve(__dirname, '../../..');
const GENERATOR_TEMPLATES = path.join(REPO_ROOT, 'src/generator/templates');

export type HdlLanguage = 'vhdl' | 'systemverilog';

/** Generates `ipYaml` as `name` in `language` and `style` under `outputBase`; returns its folder.
 * With `includeTestbench` the folder also holds the generated cocotb testbench in `tb/`. */
export async function generateRegs(
  outputBase: string,
  style: RegisterArrayStyle,
  ipYaml: string,
  name: string,
  language: HdlLanguage,
  includeTestbench = false
): Promise<string> {
  const outputDir = path.join(outputBase, name, language, style);
  fs.rmSync(outputDir, { recursive: true, force: true });
  fs.mkdirSync(outputDir, { recursive: true });

  const logger = {
    info: () => {},
    warn: () => {},
    error: () => {},
    debug: () => {},
  } as unknown as Logger;
  const loader = new TemplateLoader(logger, GENERATOR_TEMPLATES);
  const scaffolder = new IpCoreScaffolder(logger, loader, devResourceRoots(REPO_ROOT));

  const result = await scaffolder.generateAll(ipYaml, outputDir, {
    targets: [],
    includeRegs: true,
    includeTestbench,
    includeVivadoProject: false,
    includeQuartusProject: false,
    hdlLanguage: language,
    registerArrayStyle: style,
  });
  if (!result.success) {
    throw new Error(`Generation failed for ${style}: ${result.error}`);
  }
  return outputDir;
}

export function runGhdl(args: string[], cwd?: string): { ok: boolean; output: string } {
  const result = spawnSync('ghdl', args, { cwd, encoding: 'utf8', timeout: 120_000 });
  return { ok: result.status === 0, output: `${result.stdout}${result.stderr}` };
}

/** `PASS <name>` / `FAIL <name>` lines of a simulation log. */
export function parseChecks(output: string): Record<string, 'PASS' | 'FAIL'> {
  const result: Record<string, 'PASS' | 'FAIL'> = {};
  const re = /\b(PASS|FAIL)\s+([A-Za-z0-9_]+)/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(output)) !== null) {
    result[m[2]] = m[1] as 'PASS' | 'FAIL';
  }
  return result;
}

/** Analyzes, elaborates and runs `top` with GHDL; returns the simulation output. */
export function simulateVhdl(
  files: string[],
  top: string,
  generics: Record<string, string> = {}
): string {
  const workdir = fs.mkdtempSync(path.join(os.tmpdir(), 'ipcraft-ghdl-arr-'));
  try {
    for (const args of [
      ['-a', '--std=08', `--workdir=${workdir}`, ...files],
      ['-e', '--std=08', `--workdir=${workdir}`, top],
    ]) {
      const { ok, output } = runGhdl(args);
      if (!ok) {
        throw new Error(`ghdl ${args[0]} failed:\n${output}`);
      }
    }
    return runGhdl([
      '-r',
      '--std=08',
      `--workdir=${workdir}`,
      top,
      ...Object.entries(generics).map(([name, value]) => `-g${name}=${value}`),
      '--stop-time=200us',
    ]).output;
  } finally {
    fs.rmSync(workdir, { recursive: true, force: true });
  }
}

/** Compiles `files` with iverilog and runs the testbench; returns the simulation output. */
export function simulateSv(files: string[]): string {
  const out = path.join(os.tmpdir(), `ipcraft-iverilog-arr-${process.pid}.vvp`);
  try {
    const compile = spawnSync('iverilog', ['-g2012', '-o', out, ...files], {
      encoding: 'utf8',
      timeout: 120_000,
    });
    if (compile.status !== 0) {
      throw new Error(`iverilog compile failed:\n${compile.stderr || compile.stdout}`);
    }
    const run = spawnSync('vvp', [out], { encoding: 'utf8', timeout: 120_000 });
    return `${run.stdout}${run.stderr}`;
  } finally {
    fs.rmSync(out, { force: true });
  }
}
