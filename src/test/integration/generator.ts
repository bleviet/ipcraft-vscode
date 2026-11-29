/**
 * Generates test fixtures from all template and example IP-core YAMLs.
 *
 * Sources:
 *   - ipcraft-spec/templates/   flat directory of *.ip.yml files
 *   - ipcraft-spec/examples/    one subdirectory per example, each containing
 *                               one or more *.ip.yml files
 *
 * Calls IpCoreScaffolder.generateAll with real bus definitions loaded from
 * dist/resources/bus_definitions/ and any per-IP useBusLibrary paths.
 * Outputs files to a stable directory under the repo root (.test-fixtures/,
 * gitignored) so subsequent calls within the same Jest run reuse the same
 * files, and so RTL files referenced relative to ipcraft-spec/ (e.g. via
 * fileSets) resolve to a machine-independent relative path.
 *
 * Output layout:
 *   <FIXTURE_BASE>/
 *     <template-name>/          # from ipcraft-spec/templates/
 *     examples/<subdir-name>/   # from ipcraft-spec/examples/<subdir>/
 */

import * as path from 'path';
import * as nodefs from 'fs';
import * as nodefsp from 'fs/promises';
import { IpCoreScaffolder, collectRtlAbsPaths } from '../../generator/IpCoreScaffolder';
import { TemplateLoader } from '../../generator/TemplateLoader';
import { Logger } from '../../utils/Logger';
import { loadIpCoreData } from '../../generator/loadIpCore';
import type { RegisterArrayStyle } from '../../generator/types';

import { devResourceRoots } from '../../services/ResourceRoots';

const REPO_ROOT = path.resolve(__dirname, '../../..');
const TEMPLATES_DIR = path.join(REPO_ROOT, 'ipcraft-spec/templates');
const EXAMPLES_DIR = path.join(REPO_ROOT, 'ipcraft-spec/examples');
const GENERATOR_TEMPLATES = path.join(REPO_ROOT, 'src/generator/templates');
// Per-process directory: Jest runs suites in parallel worker processes, each
// regenerating fixtures (rm -rf + rewrite). A shared path would let one worker
// delete files while another is feeding them to an external tool.
//
// Anchored under REPO_ROOT (not os.tmpdir()) so that RTL files referenced from
// fileSets — resolved relative to the .ip.yml's directory inside ipcraft-spec/ —
// sit a fixed, small number of directory levels away from this output dir on
// every machine. os.tmpdir() varies in depth by OS (deep on macOS, shallow on
// Linux), which would otherwise bake a machine-specific relative path (or even
// the absolute checkout path) into generated component.xml/hw.tcl/project.tcl
// content and the committed snapshot that compares against it.
export const FIXTURE_BASE = path.join(
  REPO_ROOT,
  '.test-fixtures',
  `integration-fixtures-${process.pid}`
);

export interface Fixture {
  name: string;
  yamlPath: string;
  outputDir: string;
  success: boolean;
  files: Record<string, string>;
  /**
   * Real, production-computed RTL compile order (relative to outputDir), from the same
   * collectRtlAbsPaths() the scaffolder itself uses — not a test-local reimplementation.
   * Empty when generation produced no RTL files.
   */
  rtlOrder: string[];
}

interface YamlSource {
  /** Human-readable fixture name, also used as the relative output path. */
  name: string;
  yamlPath: string;
}

/** Collect *.ip.yml files from the flat templates directory. */
function collectTemplateSources(): YamlSource[] {
  return nodefs
    .readdirSync(TEMPLATES_DIR)
    .filter((f) => f.endsWith('.ip.yml'))
    .sort()
    .map((f) => ({
      name: path.basename(f, '.ip.yml'),
      yamlPath: path.join(TEMPLATES_DIR, f),
    }));
}

/**
 * Collect *.ip.yml files from each subdirectory of the examples directory.
 * Fixture names are prefixed with "examples/<subdir>" to avoid collisions
 * with template fixture names.
 */
function collectExampleSources(): YamlSource[] {
  const sources: YamlSource[] = [];

  const subdirs = nodefs
    .readdirSync(EXAMPLES_DIR, { withFileTypes: true })
    .filter((e) => e.isDirectory())
    .map((e) => e.name)
    .sort();

  for (const subdir of subdirs) {
    const dirPath = path.join(EXAMPLES_DIR, subdir);
    const ipYamls = nodefs
      .readdirSync(dirPath)
      .filter((f) => f.endsWith('.ip.yml'))
      .sort();

    for (const f of ipYamls) {
      sources.push({
        name: `examples/${subdir}`,
        yamlPath: path.join(dirPath, f),
      });
    }
  }

  return sources;
}

const cache = new Map<RegisterArrayStyle, Fixture[]>();

/**
 * Generates fixtures once per process and caches the result.
 * Call from beforeAll() inside any integration test suite.
 *
 * With `registerArrayStyle` 'indexed' the fixtures are named `_vhdl_indexed` and `_sv_indexed`
 * so they never collide with the flat ones.
 */
export async function generateFixtures(
  registerArrayStyle: RegisterArrayStyle = 'flat'
): Promise<Fixture[]> {
  const cached = cache.get(registerArrayStyle);
  if (cached) {
    return cached;
  }
  const indexed = registerArrayStyle === 'indexed';

  const logger = {
    info: () => {},
    warn: () => {},
    error: () => {},
    debug: () => {},
  } as unknown as Logger;

  const loader = new TemplateLoader(logger, GENERATOR_TEMPLATES);
  const resourceRoots = devResourceRoots(REPO_ROOT);
  const scaffolder = new IpCoreScaffolder(logger, loader, resourceRoots);

  const sources: YamlSource[] = [...collectTemplateSources(), ...collectExampleSources()];

  await nodefsp.mkdir(FIXTURE_BASE, { recursive: true });

  const fixtures: Fixture[] = [];

  for (const { name, yamlPath } of sources) {
    for (const hdlLanguage of ['vhdl', 'systemverilog'] as const) {
      const isSv = hdlLanguage === 'systemverilog';
      const fixtureName = `${name}_${isSv ? 'sv' : 'vhdl'}${indexed ? '_indexed' : ''}`;
      const outputDir = path.join(FIXTURE_BASE, ...fixtureName.split('/'));
      await nodefsp.mkdir(path.dirname(outputDir), { recursive: true });

      // Fresh generation — remove stale files first
      await nodefsp.rm(outputDir, { recursive: true, force: true });
      await nodefsp.mkdir(outputDir, { recursive: true });

      const result = await scaffolder.generateAll(yamlPath, outputDir, {
        targets: ['vivado', 'quartus'],
        includeRegs: true,
        includeTestbench: true,
        includeVivadoProject: true,
        includeQuartusProject: true,
        hdlLanguage,
        registerArrayStyle,
      });

      // Real, production-computed compile order — the same function IpCoreScaffolder
      // itself uses to feed component.xml/hw.tcl/project TCL generation — so the HDL
      // integration suite validates the order actually shipped, not a reimplementation.
      //
      // Uses generatedContents, not files: `files` is relativePath -> fullPath for files
      // actually written to disk, built by writing all generated files concurrently
      // (Promise.all) and keying by completion order, which is not the pack's declared
      // compile order. `generatedContents` is the pre-write, in-memory relativePath ->
      // content map in true generation order — the same object collectRtlAbsPaths reads
      // from internally in generateAll() itself.
      let rtlOrder: string[] = [];
      if (result.success) {
        const ipCoreData = await loadIpCoreData(yamlPath, resourceRoots);
        const absPaths = await collectRtlAbsPaths(
          result.generatedContents ?? {},
          ipCoreData,
          yamlPath,
          outputDir
        );
        rtlOrder = absPaths.map((absPath) => path.relative(outputDir, absPath).replace(/\\/g, '/'));
      }

      fixtures.push({
        name: fixtureName,
        yamlPath,
        outputDir,
        success: result.success,
        files: result.files ?? {},
        rtlOrder,
      });

      if (!result.success) {
        console.warn(`[integration] Generation failed for ${fixtureName}: ${result.error}`);
      }
    }
  }

  cache.set(registerArrayStyle, fixtures);
  return fixtures;
}

/** Return all fixtures that produced a component.xml (Xilinx/Vivado output). */
export function xilinxFixtures(fixtures: Fixture[]): Fixture[] {
  return fixtures.filter((f) =>
    nodefs.existsSync(path.join(f.outputDir, 'xilinx', 'component.xml'))
  );
}

/** Return all fixtures that produced a hw.tcl (Altera/Quartus output). */
export function alteraFixtures(fixtures: Fixture[]): Fixture[] {
  return fixtures.filter((f) => {
    const alteraDir = path.join(f.outputDir, 'altera');
    return (
      nodefs.existsSync(alteraDir) &&
      nodefs.readdirSync(alteraDir).some((f) => f.endsWith('_hw.tcl'))
    );
  });
}

/** Return the full path to the generated hw.tcl files for a fixture. */
export function hwTclFiles(fixture: Fixture): string[] {
  const alteraDir = path.join(fixture.outputDir, 'altera');
  if (!nodefs.existsSync(alteraDir)) {
    return [];
  }
  return nodefs
    .readdirSync(alteraDir)
    .filter((f) => f.endsWith('_hw.tcl'))
    .map((f) => path.join(alteraDir, f));
}
