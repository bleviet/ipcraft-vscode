import * as fs from 'fs/promises';
import * as path from 'path';
import * as vscode from 'vscode';
import { Logger } from '../utils/Logger';
import { ResourceRoots } from '../services/ResourceRoots';
import { BusLibraryService, type LoadedBusDefinitionSources } from '../services/BusLibraryService';
import { getVivadoInterfaceCacheDir, pathExists } from '../services/VivadoInterfaceScanner';
import { resolveVivadoCacheVersion } from '../services/VivadoCacheVersion';
import { getWorkspaceBusDefinitionScanner } from '../services/WorkspaceBusDefinitionScanner';
import { TemplateLoader } from './TemplateLoader';
import { writeBaselines } from './generationBaseline';
import {
  findWorkspacePackDirs,
  resolveScaffoldOutputPath,
  ScaffoldPackLoader,
  workspacePacksDir,
} from './ScaffoldPackLoader';
import {
  getBusTypeForTemplate,
  hasMemoryMappedConsumerInterface,
  loadMemoryMaps,
  prepareRegisters,
  resolveIpCoreVersionRefs,
  resolveMemoryMaps,
  projectMemoryMapsForTemplate,
} from './registerProcessor';
import {
  checkVersionRefsForGeneration,
  vendorVersionWarning,
} from './validation/versionDiagnostics';
import { checkSelectorsForGeneration } from './validation/selectorDiagnostics';
import { missingBusWrapperError } from './missingBusWrapper';
import { missingClockResetError } from './missingClockReset';
import { checkHdlNames } from './validation/reservedNames';
import { buildVersionTemplateContext, ipCoreVersionInfo } from './versionContext';
import { IpCoreSchemaValidationError, loadIpCoreData } from './loadIpCore';
import { sortByCompilationOrder, hdlLanguageFromPath } from '../utils/compilationOrder';
import { platformDesignerPortWarnings } from '../services/toolchains/platformDesignerPorts';
import { mapBusTypeToAltera } from '../services/toolchains/QuartusToolchain';
import { getToolchain } from '../services/toolchains/registry';
import { generateTestbenchFiles, DEFAULT_FRAMEWORK, DEFAULT_ENGINE } from './testbench';
import {
  assertValidContext,
  CONTRACT_VERSION,
  checkPackApiVersion,
  checkPackRequirements,
  packLanguageWarning,
} from './contract';
import type { TemplateContext } from './contract';
import { BUS_REGISTRY } from './buses/builtin';
import { clockResetResolver } from './resolvers/clockReset';
import { genericsResolver } from './resolvers/generics';
import { addressingResolver, resolveWordAddressing } from './resolvers/addressing';
import { busResolver } from './resolvers/bus';
import { shadowRegistersResolver } from './resolvers/shadowRegisters';
import { buildRegisterArrayModel } from './registerArrays';
import { hdlIdent } from './templateFilters';
import type { ResolverInput } from './resolvers/types';
import type { NormalizedMemoryMap } from '../domain/internal.types';
import type { NormalizedBusLibrary } from '../shared/busContracts';
import { blocksGeneration, checkBusConformance } from '../shared/busConformance';
import { CONFIG_KEY_IPCRAFT } from '../utils/configKeys';
import { fileExists } from '../utils/fsHelpers';
import type {
  BusDefinitions,
  GenerateOptions,
  GenerateResult,
  HdlLanguage,
  IpCoreData,
  RegisterArrayStyle,
} from './types';
import { packOwnsGeneratedTree, shouldGenerateFrameworkTestbench } from './scaffoldPackOwnership';
import { reindentGeneratedSources, resolveIndentationDefaults } from './reindent';

/**
 * Add the POSIX executable bits (owner/group/other +x) to a freshly written file, preserving
 * every other permission bit (issue #153). Filesystems that don't support POSIX permission bits
 * (e.g. some Windows/exFAT mounts) reject or ignore chmod; that's treated as a no-op rather than
 * a generation failure so the same manifest stays portable across platforms.
 */
export async function applyExecutableMode(fullPath: string, logger: Logger): Promise<void> {
  try {
    const stat = await fs.stat(fullPath);
    const modeWithExecute = stat.mode | 0o111;
    if (modeWithExecute !== stat.mode) {
      await fs.chmod(fullPath, modeWithExecute);
    }
  } catch (error) {
    logger.warn(`Could not set executable bit on ${fullPath}`, error);
  }
}

/**
 * Path prefixes IPCraft treats as "simulation content" — the same convention
 * `collectRtlAbsPaths` uses to exclude testbench sources from RTL compile order. Reused here to
 * detect when a scaffold pack's own file rules already render under one of these conventional
 * directories (issue #156).
 */
const SIM_PREFIXES = ['tb/', 'sim/', 'simulation/', 'testbench/', 'test/'];
const isSimulationPath = (p: string): boolean =>
  SIM_PREFIXES.some((prefix) => p.startsWith(prefix));

/** The rendered target of a rule, or the target as it is written if it cannot be rendered. */
function renderTarget(
  loader: TemplateLoader,
  target: string,
  context: Record<string, unknown>
): string {
  try {
    return loader.renderString(target, context);
  } catch {
    return target;
  }
}

export class IpCoreScaffolder {
  private readonly logger: Logger;
  private readonly templates: TemplateLoader;
  private readonly busLibraryService: BusLibraryService;
  private busDefinitions: BusDefinitions | null = null;
  private busLibrary: NormalizedBusLibrary | null = null;
  private busLibraryInputKey: string | null = null;
  private readonly resourceRoots: ResourceRoots;

  constructor(logger: Logger, templates: TemplateLoader, resourceRoots: ResourceRoots) {
    this.logger = logger;
    this.templates = templates;
    this.resourceRoots = resourceRoots;
    this.busLibraryService = new BusLibraryService(
      logger,
      resourceRoots.busDefinitionsDir,
      resourceRoots.busDefinitionSchemaPath
    );
  }

  async generateAll(
    inputPath: string,
    outputDir: string,
    options: GenerateOptions = {}
  ): Promise<GenerateResult> {
    try {
      const ipCoreData = await this.loadIpCore(inputPath, options.sourceText);
      await this.ensureBusDefinitions(inputPath, ipCoreData);
      // Load the memory maps once. `$version` references are checked on the authored maps (the
      // gate must see the authored access), then resolved once: the resolved maps are shared by
      // the template context (RTL/testbench/docs) and the vendor packaging step (component.xml
      // <spirit:memoryMaps>).
      const rawMemoryMaps = await loadMemoryMaps(ipCoreData, inputPath);
      const versionIssues = checkVersionRefsForGeneration(ipCoreData, rawMemoryMaps);
      if (versionIssues.some((issue) => issue.severity === 'error')) {
        return {
          success: false,
          error: 'Generation blocked by $version reference errors.',
          issues: versionIssues,
        };
      }
      const selectorIssues = checkSelectorsForGeneration(ipCoreData, rawMemoryMaps, [
        options.registerArrayStyle ?? 'flat',
      ]);
      if (selectorIssues.length > 0) {
        return {
          success: false,
          error: 'Generation blocked by register selector errors.',
          issues: selectorIssues,
        };
      }
      const warnings: string[] = versionIssues.map((issue) => issue.message);
      const resolvedMemoryMaps = resolveIpCoreVersionRefs(ipCoreData, rawMemoryMaps);
      const conformance = checkBusConformance(
        ipCoreData,
        this.busLibrary!,
        resolvedMemoryMaps.map((map) => map.name)
      );
      if (blocksGeneration(conformance)) {
        return {
          success: false,
          error: 'Generation blocked by bus interface conformance issues.',
          issues: conformance.issues,
        };
      }
      const ipCoreDir = path.dirname(inputPath);

      const busType = getBusTypeForTemplate(ipCoreData, this.busLibrary!);
      const hasMmSlave = hasMemoryMappedConsumerInterface(ipCoreData, this.busLibrary!);
      const context = await this.buildTemplateContext(
        ipCoreData,
        busType,
        inputPath,
        resolvedMemoryMaps,
        options.registerArrayStyle
      );
      context.has_memory_mapped_slave = hasMmSlave;
      const memmapRelpath = resolveMemmapRelpath(ipCoreData, inputPath, outputDir);
      if (memmapRelpath !== undefined) {
        context.memmap_relpath = memmapRelpath;
      }
      assertValidContext(context);
      const includeRegs = options.includeRegs !== false && hasMmSlave;
      const includeTestbench = options.includeTestbench !== false;
      const includeDocs = options.includeDocs === true;
      const targets = options.targets ?? [];
      // simulation.* in the YAML overrides the workspace-setting defaults
      const simCfg = ipCoreData.simulation;
      const framework = simCfg?.framework ?? options.framework ?? DEFAULT_FRAMEWORK;
      const engine = simCfg?.engine ?? options.engine ?? DEFAULT_ENGINE;
      const includeVhdl = options.includeVhdl !== false;
      const hdlLanguage: HdlLanguage = options.hdlLanguage ?? 'vhdl';
      const isSv = hdlLanguage === 'systemverilog';
      context.hdl_language = hdlLanguage;
      context.is_systemverilog = isSv;
      context.includeRegs = includeRegs;

      // ── Resolve scaffold pack ──────────────────────────────────────────────
      // Cascade: explicit option (settings/picker) > scaffold_pack in .ip.yml
      const packName =
        options.scaffoldPack ??
        (typeof ipCoreData.scaffold_pack === 'string' ? ipCoreData.scaffold_pack : undefined);
      const workspacePackDirs = this.resolveWorkspacePackDirs(inputPath);
      const scaffoldPackLoader = new ScaffoldPackLoader(this.resourceRoots.builtinPacksDir);
      const pack = packName
        ? scaffoldPackLoader.resolve(packName, workspacePackDirs)
        : scaffoldPackLoader.resolveDefault();
      checkPackApiVersion(pack);
      checkPackRequirements(pack, {
        hdlLanguage,
        busType,
        hasMemoryMappedSlave: hasMmSlave,
        activeBusPortNames: extractActiveBusPortNames(context),
      });
      const resolvedPackName = path.basename(pack.packDir);
      const packOwnsOutput = packOwnsGeneratedTree(pack);

      // Pack-level template loader: searches pack dir first (user overrides), then built-in templates.
      const packLoader = new TemplateLoader(this.logger, [
        pack.packDir,
        this.resourceRoots.templatesDir,
      ]);

      let files: Record<string, string> = {};
      const packManagedFalse = new Set<string>();
      const executableTargets = new Set<string>();
      const name = String(ipCoreData?.vlnv?.name ?? 'ip_core').toLowerCase();

      // User-declared managed:false paths (fileSets in the .ip.yml) that collide with a
      // scaffold-pack target — e.g. a no-bus IP whose hand-authored top lives at the same
      // path the pack would otherwise stub out (rtl/<name>.sv). Such a path is never
      // generated before the user creates the file (issue #75). Once it exists on disk it
      // is rendered for staging comparison only and never written without an explicit
      // staging choice (it is in protectedSet). Pack-declared managed:false rules (see
      // packManagedFalse below) differ: they seed a first-time stub for the user to take over.
      const userManagedPaths = collectUserManagedPaths(ipCoreData);
      const isAbsentUserManaged = async (relativePath: string): Promise<boolean> =>
        userManagedPaths.has(relativePath) &&
        !(await fileExists(resolveScaffoldOutputPath(outputDir, relativePath)));

      // ── RTL files — data-driven from scaffold pack ─────────────────────────
      // Minimal packs (fullGeneration: false) suppress bus/register context so the
      // top-level template renders an empty architecture regardless of bus detection.
      // Endianness reflow is suppressed too: it needs a generated core to wire through,
      // which a minimal pack never produces.
      const rtlCtx = pack.fullGeneration
        ? context
        : {
            ...context,
            has_memory_mapped_slave: false,
            has_endian_swap: false,
            endian_swap_ports: [],
            endian_swap_widths: [],
            has_boundary_transform: false,
            boundary_transform_ports: [],
          };

      if (includeVhdl) {
        const ruleTargets = pack.files.map((rule) => renderTarget(packLoader, rule.target, rtlCtx));
        const languageWarning = packLanguageWarning(
          pack,
          ruleTargets.filter((target) => !isSimulationPath(target)),
          hdlLanguage
        );
        if (languageWarning) {
          warnings.push(languageWarning);
        }
        for (const rule of pack.files) {
          if (!packLoader.evaluateCondition(rule.condition, rtlCtx)) {
            continue;
          }
          const sourceName = packLoader.renderString(rule.source, rtlCtx);
          const relativePath = packLoader.renderString(rule.target, rtlCtx);
          if (await isAbsentUserManaged(relativePath)) {
            this.logger.info(
              `Skipping scaffold target owned by fileSets managed:false: ${relativePath}`
            );
            continue;
          }
          const wrapperError = packLoader.hasTemplate(sourceName)
            ? undefined
            : missingBusWrapperError(rule.source, sourceName, ipCoreData, this.busLibrary!);
          if (wrapperError) {
            return { success: false, error: wrapperError };
          }
          files[relativePath] = packLoader.render(sourceName, rtlCtx);
          if (rule.managed === false) {
            packManagedFalse.add(relativePath);
          }
          if (rule.executable === true) {
            executableTargets.add(relativePath);
          }
        }
      }
      const ownFiles = Object.fromEntries(
        Object.entries(files).filter(([relativePath]) => !userManagedPaths.has(relativePath))
      );
      const clockResetError = missingClockResetError(
        rtlCtx,
        Object.keys(ownFiles).filter((relativePath) => !isSimulationPath(relativePath))
      );
      if (clockResetError) {
        return { success: false, error: clockResetError };
      }
      const nameError = checkHdlNames(ownFiles, hdlLanguage, rtlCtx, ipCoreData);
      if (nameError) {
        return { success: false, error: nameError };
      }

      // ── Testbench ──────────────────────────────────────────────────────────
      // Minimal packs (fullGeneration: false) suppress bus/register context in testbench
      // so the TB doesn't import a package that wasn't generated.
      const tbCtx = pack.fullGeneration ? context : { ...context, has_memory_mapped_slave: false };

      // Files the pack's own rules already rendered under a conventional simulation directory
      // (tb/, sim/, simulation/, testbench/, test/) — computed before the framework testbench is
      // merged in, so it reflects only what the pack itself owns (issue #156).
      const packOwnSimPaths = Object.keys(files).filter(isSimulationPath);
      let frameworkTestbenchPaths: string[] = [];

      if (includeTestbench && shouldGenerateFrameworkTestbench(pack)) {
        const tbFiles = generateTestbenchFiles(framework, engine, {
          name,
          templateContext: tbCtx,
          templates: packLoader,
          isSv,
          hasMmSlave: pack.fullGeneration ? hasMmSlave : false,
          memoryMaps: pack.fullGeneration ? resolvedMemoryMaps : [],
          topLevel: simCfg?.topLevel,
          extraCompileArgs: simCfg?.compileArgs,
          extraSimArgs: simCfg?.simArgs,
          extraEnv: simCfg?.env,
          fileSets: (ipCoreData as Record<string, unknown>).fileSets as
            | import('./testbench/Framework').FileSetEntry[]
            | undefined,
          rtlSourceFiles: await collectTestbenchRtlFiles(files, ipCoreData, inputPath, outputDir),
        });
        frameworkTestbenchPaths = Object.keys(tbFiles);
        Object.assign(files, tbFiles);

        // The pack already looks like it ships its own simulation environment, but never made
        // an explicit choice about IPCraft's framework testbench — flag it so the ambiguity is
        // visible before the output is staged/written, instead of silently blending a second,
        // unrelated simulation environment into the generated tree (issue #156). A pack that
        // explicitly set generateFrameworkTestbench (either value) made a deliberate choice and
        // never warrants this warning.
        if (!pack.generateFrameworkTestbenchDeclared && packOwnSimPaths.length > 0) {
          warnings.push(
            `Scaffold pack '${resolvedPackName}' renders its own simulation-looking output ` +
              `(e.g. ${packOwnSimPaths[0]}) but does not declare 'generateFrameworkTestbench' ` +
              `in scaffold.yml. IPCraft's default framework testbench (tb/*, .vscode/settings.json) ` +
              `will also be generated alongside it. If this pack owns its complete simulation ` +
              `environment, set 'generateFrameworkTestbench: false' in the pack manifest.`
          );
        }
      }

      // ── Documentation (datasheet) ──────────────────────────────────────────
      // IPCraft-owned output: rendered directly from the full context (not rtlCtx/tbCtx)
      // so ports/params/registers are present for packs that rely on IPCraft extras.
      // A pack inferred to own its complete tree must not receive a separate docs/ subtree.
      if (includeDocs && !packOwnsOutput) {
        const docTarget = `docs/${name}_datasheet.md`;
        if (!(await isAbsentUserManaged(docTarget))) {
          files[docTarget] = packLoader.render('ip_datasheet.md.j2', context);
        }
      }

      // Vendor packaging + optional project files — delegated to toolchain strategies.
      // rtlFiles are shared across targets so we compute them once lazily.
      let cachedRtlFiles: string[] | undefined;
      const getRtlFiles = async (): Promise<string[]> => {
        cachedRtlFiles ??= await collectRtlFiles(files, ipCoreData, inputPath, outputDir);
        return cachedRtlFiles;
      };

      for (const targetId of packOwnsOutput ? [] : targets) {
        const toolchain = getToolchain(targetId);
        if (!toolchain) {
          this.logger.warn(`Unknown target '${targetId}' — skipping`);
          continue;
        }
        const versionWarning = vendorVersionWarning(
          targetId,
          String(ipCoreData.vlnv?.version ?? '')
        );
        if (versionWarning) {
          warnings.push(versionWarning);
        }
        const isVivado = targetId === 'vivado';
        const isQuartus = targetId === 'quartus';
        if (isQuartus) {
          warnings.push(
            ...platformDesignerPortWarnings(context.expanded_bus_interfaces ?? [], (type) =>
              mapBusTypeToAltera(type, this.busLibrary!)
            )
          );
        }
        const includeProject =
          (isVivado && (options.includeVivadoProject ?? false)) ||
          (isQuartus && (options.includeQuartusProject ?? false));

        // Always resolve through collectRtlFiles so RTL files hand-authored by the user and
        // declared in fileSets (not generated by the scaffold pack this run) are still
        // included in the vendor packaging output, not just the generated ones.
        const scaffoldRtlFiles = await getRtlFiles();

        const vendorFiles = await toolchain.scaffold(
          {
            name,
            templateContext: context,
            templates: packLoader,
            ipCoreData,
            busDefinitions: this.busDefinitions ?? {},
            busLibrary: this.busLibrary!,
            isSv,
            memoryMaps: resolvedMemoryMaps,
            ipCoreDir,
          },
          {
            includeProject,
            rtlFiles: scaffoldRtlFiles.length > 0 ? scaffoldRtlFiles : undefined,
            targetPart: options.targetPart,
            quartusDevice: options.quartusDevice,
          }
        );

        for (const [relPath, content] of Object.entries(vendorFiles)) {
          files[relPath] = content;
        }
      }

      const { style: indentStyle, size: indentSize } = resolveIndentationDefaults(
        { style: options.indentStyle, size: options.indentSize },
        pack.generation?.indentation,
        options.workspaceIndentation
      );
      files = reindentGeneratedSources(files, indentStyle, indentSize);

      // Surface fileSets HDL entries the pack never generates at all (issue #93) so they show
      // up in the Scaffold/Regenerate review list instead of silently vanishing from it. Only
      // meaningful when regenerating in place (outputDir is the .ip.yml's own directory) — into
      // a different directory, the file doesn't exist there yet regardless.
      const extraUserPaths = new Set<string>();
      if (path.resolve(outputDir) === path.resolve(ipCoreDir)) {
        const extraPaths = collectUserDeclaredExtraPaths(ipCoreData, files).filter((relativePath) =>
          isWithinDir(outputDir, path.resolve(ipCoreDir, relativePath))
        );
        await Promise.all(
          extraPaths.map(async (relativePath) => {
            try {
              files[relativePath] = await fs.readFile(path.join(ipCoreDir, relativePath), 'utf8');
              extraUserPaths.add(relativePath);
            } catch {
              // Declared in fileSets but not created on disk yet — nothing to show.
            }
          })
        );
      }

      // Collect paths marked managed: false — these are user-owned and must not be overwritten.
      // Sources: (1) fileSets entries in the YAML, (2) scaffold pack managed:false rules,
      // (3) fileSets entries the pack has no rule for at all (always protected — there is no
      // template to safely regenerate them from).
      const protectedSet = new Set<string>([
        ...packManagedFalse,
        ...userManagedPaths,
        ...extraUserPaths,
      ]);

      // Resolve every path before any write starts. Validating inside the Promise.all write
      // callback would allow safe siblings to be written before an unsafe target rejects.
      const outputPaths = new Map(
        Object.keys(files).map((relativePath) => [
          relativePath,
          resolveScaffoldOutputPath(outputDir, relativePath),
        ])
      );

      // Dry-run: return generated content without writing to disk.
      // Identify which protected paths already exist so the caller can skip them.
      if (options.dryRun) {
        const protectedOnDisk: string[] = [];
        await Promise.all(
          [...protectedSet]
            .filter((p) => p in files)
            .map(async (relPath) => {
              try {
                await fs.stat(outputPaths.get(relPath)!);
                protectedOnDisk.push(relPath);
              } catch {
                // not present on disk — not blocking
              }
            })
        );
        return {
          success: true,
          ipCoreName: name,
          generatedContents: { ...files },
          protectedPaths: protectedOnDisk,
          userManagedPaths: [...userManagedPaths],
          executablePaths: [...executableTargets].filter((p) => p in files),
          frameworkTestbenchPaths,
          warnings,
          resolvedPackName,
          count: Object.keys(files).length,
          busType,
        };
      }

      const written: Record<string, string> = {};
      await Promise.all(
        Object.entries(files).map(async ([relativePath, content]) => {
          const fullPath = outputPaths.get(relativePath)!;
          if (protectedSet.has(relativePath)) {
            try {
              await fs.stat(fullPath);
              this.logger.info(`Skipping managed:false file: ${relativePath}`);
              return;
            } catch {
              // File does not exist, proceed to write it
            }
          }
          await fs.mkdir(path.dirname(fullPath), { recursive: true });
          await fs.writeFile(fullPath, content, 'utf8');
          written[relativePath] = fullPath;
          if (executableTargets.has(relativePath)) {
            await applyExecutableMode(fullPath, this.logger);
          }
        })
      );

      // Keep the baseline in step with every generated file this run wrote, so a later
      // staging run can tell untouched files from hand edits. Never fatal.
      try {
        await writeBaselines(
          outputDir,
          Object.keys(written).map((relativePath) => ({
            relativePath,
            content: files[relativePath],
          }))
        );
      } catch (err) {
        this.logger.warn(
          `Failed to write generation baselines: ${err instanceof Error ? err.message : String(err)}`
        );
      }

      this.logger.info('Generated HDL files', {
        count: Object.keys(written).length,
        busType,
        hdlLanguage,
        outputDir,
      });

      return {
        success: true,
        ipCoreName: name,
        files: written,
        generatedContents: { ...files },
        executablePaths: [...executableTargets].filter((p) => p in written),
        frameworkTestbenchPaths,
        warnings,
        resolvedPackName,
        count: Object.keys(written).length,
        busType,
      };
    } catch (error) {
      this.logger.error('HDL generation failed', error as Error);
      return {
        success: false,
        error: error instanceof Error ? error.message : String(error),
        ...(error instanceof IpCoreSchemaValidationError ? { issues: error.issues } : {}),
      };
    }
  }

  /** The packs of the VS Code workspace; without one (command line), those above the .ip.yml. */
  private resolveWorkspacePackDirs(inputPath: string): string[] {
    const workspaceRoot = vscode.workspace.workspaceFolders?.[0]?.uri.fsPath;
    return workspaceRoot
      ? [workspacePacksDir(workspaceRoot)]
      : findWorkspacePackDirs(path.dirname(inputPath));
  }

  private async ensureBusDefinitions(inputPath: string, ipCoreData: IpCoreData): Promise<void> {
    const useBusLibrary = String((ipCoreData as Record<string, unknown>).useBusLibrary ?? '');
    const inputKey = `${path.resolve(inputPath)}\0${useBusLibrary}`;
    if (this.busDefinitions && this.busLibrary && this.busLibraryInputKey === inputKey) {
      return;
    }
    const builtin = await this.busLibraryService.loadDefaultSources();

    let configured: LoadedBusDefinitionSources = { sources: [], diagnostics: [] };
    let workspace: LoadedBusDefinitionSources = { sources: [], diagnostics: [] };
    try {
      const resourceUri = vscode.Uri.file(inputPath);
      const config = vscode.workspace.getConfiguration(CONFIG_KEY_IPCRAFT, resourceUri);
      const userPaths = [...config.get<string[]>('busLibraryPaths', [])];
      // Cached Vivado interface catalog (if "Scan Vivado Interface Catalog" has been
      // run). The resource's successful scan selection (or explicit pin when no
      // selection metadata exists) chooses the cache. Same merge point as ImportResolver.
      const cacheVersion = await resolveVivadoCacheVersion(config, 'interfaces', resourceUri);
      const vivadoCacheDir = getVivadoInterfaceCacheDir(cacheVersion);
      if (await pathExists(vivadoCacheDir)) {
        userPaths.push(vivadoCacheDir);
      }
      const workspaceRoot = vscode.workspace.workspaceFolders?.[0]?.uri.fsPath;
      if (userPaths.length > 0) {
        configured = await this.busLibraryService.loadFromUserPaths(userPaths, workspaceRoot);
      }
    } catch {
      // VS Code workspace API unavailable (e.g. test environment)
    }

    // Include bus definitions discovered in the workspace (via .busdef.yml files or
    // IP-XACT bus/abstraction definition XML pairs) so that port maps are emitted
    // for workspace-local custom bus types in component.xml, matching what the
    // Inspector already shows via WorkspaceBusDefinitionScanner.
    // Uses its own try/catch so a missing VS Code config block above does not
    // prevent workspace-discovered definitions from reaching the generator.
    try {
      const wsScanResult = await getWorkspaceBusDefinitionScanner().scan();
      workspace = this.busLibraryService.loadWorkspaceScan(wsScanResult);
    } catch {
      // WorkspaceBusDefinitionScanner unavailable (e.g. test environment)
    }

    let ipLocal: LoadedBusDefinitionSources = { sources: [], diagnostics: [] };
    if (useBusLibrary) {
      ipLocal = await this.busLibraryService.loadFromDirectories(
        [path.resolve(path.dirname(inputPath), useBusLibrary)],
        'ipLocal'
      );
    }

    this.busLibrary = this.busLibraryService.normalizeSources(
      builtin,
      workspace,
      configured,
      ipLocal
    );
    this.busDefinitions = Object.fromEntries(
      Object.entries(this.busLibrary.definitions).map(([key, contract]) => {
        const [vendor, library, name, version] = contract.canonicalVlnv.split(':');
        return [
          key,
          {
            busType: { vendor, library, name, version },
            ports: contract.ports.map((port) => ({
              name: port.name,
              width: port.width,
              direction: port.direction,
              presence: port.presence,
              ...(port.producerPresence ? { producerPresence: port.producerPresence } : {}),
              ...(port.role === 'data' || port.role === 'byteQualifier' ? { role: port.role } : {}),
            })),
            ...(contract.artifactSource ? { source: contract.artifactSource } : {}),
          },
        ];
      })
    );
    this.busLibraryInputKey = inputKey;
  }

  private async loadIpCore(inputPath: string, sourceText?: string): Promise<IpCoreData> {
    return loadIpCoreData(inputPath, this.resourceRoots, sourceText);
  }

  /**
   * Public entry point for building a template context from an IP core YAML path.
   * Used by TemplatePreviewProvider to render .j2 previews without writing files.
   */
  async buildTemplateContextPublic(
    inputPath: string,
    registerArrayStyle?: RegisterArrayStyle
  ): Promise<TemplateContext> {
    const ipCore = await this.loadIpCore(inputPath);
    await this.ensureBusDefinitions(inputPath, ipCore);
    const busType = getBusTypeForTemplate(ipCore, this.busLibrary!);
    const hasMmSlave = hasMemoryMappedConsumerInterface(ipCore, this.busLibrary!);
    const context = await this.buildTemplateContext(
      ipCore,
      busType,
      inputPath,
      undefined,
      registerArrayStyle
    );
    context.has_memory_mapped_slave = hasMmSlave;
    assertValidContext(context);
    return context;
  }

  private async buildTemplateContext(
    ipCore: IpCoreData,
    busType: string,
    inputPath: string,
    resolvedMemoryMaps?: NormalizedMemoryMap[],
    registerArrayStyle: RegisterArrayStyle = 'flat'
  ): Promise<Record<string, unknown>> {
    const name = String(ipCore?.vlnv?.name ?? 'ip_core').toLowerCase();
    const memoryMaps = resolvedMemoryMaps ?? (await resolveMemoryMaps(ipCore, inputPath));
    const registers = await prepareRegisters(ipCore, inputPath, memoryMaps);

    const resolverInput: ResolverInput = {
      ipCore,
      registers,
      busDefinitions: this.busDefinitions ?? {},
      busLibrary: this.busLibrary ?? this.busLibraryService.normalizeSources(),
      registry: BUS_REGISTRY,
    };

    const shadow = shadowRegistersResolver.resolve(resolverInput);
    const clockReset = clockResetResolver.resolve(resolverInput);
    const bus = busResolver.resolve(resolverInput);
    const generics = genericsResolver.resolve(resolverInput);
    const addressing = addressingResolver.resolve(resolverInput);

    const wordAddressing = resolveWordAddressing({
      busPorts: (bus.bus_ports ?? []) as Record<string, unknown>[],
      expandedBusInterfaces: (bus.expanded_bus_interfaces ?? []) as Record<string, unknown>[],
      addrWidth: addressing.addr_width as number,
      regWidth: addressing.reg_width as number,
    });

    const projectedMemoryMaps = projectMemoryMapsForTemplate(memoryMaps, ipCoreVersionInfo(ipCore));
    const arrayModel = buildRegisterArrayModel(memoryMaps, registerArrayStyle, hdlIdent);
    if (arrayModel.bankedProblems.length > 0) {
      // checkSelectorsForGeneration reports these in generateAll; a banked array has no unrolled form.
      throw new Error(
        `Banked array ${arrayModel.bankedProblems[0].array} cannot be generated in the ${registerArrayStyle} register array style: ${arrayModel.bankedProblems[0].reasons.join('; ')}`
      );
    }

    return {
      contract_version: CONTRACT_VERSION,
      name,
      entity_name: name,
      bus_type: busType,
      ...shadow,
      register_array_style: registerArrayStyle,
      register_arrays: arrayModel.arrays,
      indexed: shadowRegistersResolver.resolve({
        ...resolverInput,
        registers: arrayModel.typeRegisters,
      }),
      ...clockReset,
      ...bus,
      ...generics,
      ...addressing,
      ...wordAddressing,
      memory_maps: projectedMemoryMaps,
      memmap_relpath: `../${name}.mm.yml`,
      vendor: ipCore?.vlnv?.vendor,
      library: ipCore?.vlnv?.library,
      version: ipCore?.vlnv?.version,
      ...buildVersionTemplateContext(ipCore, memoryMaps),
      description: ipCore?.description ?? '',
      author: ipCore?.author ?? '',
      display_name: String(ipCore?.vlnv?.name ?? 'ip_core')
        .replace(/_/g, ' ')
        .replace(/\b\w/g, (letter) => letter.toUpperCase()),
    };
  }
}

/**
 * Logical port names active on the IP core's primary bus interface, read off the template
 * context's `bus_ports` (built once in buildTemplateContext, independent of the resolved
 * scaffold pack) for the requirements check in checkPackRequirements (issue #152).
 */
function extractActiveBusPortNames(context: Record<string, unknown>): string[] {
  const busPorts = context.bus_ports;
  if (!Array.isArray(busPorts)) {
    return [];
  }
  return busPorts
    .map((port) => {
      const p = port as Record<string, unknown>;
      return String(p.logical_name ?? p.name ?? '');
    })
    .filter((name) => name.length > 0);
}

/**
 * Paths declared managed: false in the .ip.yml's fileSets — these are user-owned and, when
 * they collide with a scaffold-pack target, are never generated before the file exists (issue
 * #75) and are rendered for staging comparison only once it does. The full
 * set (regardless of collision) is surfaced on GenerateResult.userManagedPaths in dry-run mode
 * — see `ipcraft verify`'s orphaned-file scan, which needs paths that don't collide too.
 */
function collectUserManagedPaths(ipCoreData: IpCoreData): Set<string> {
  type FileSetEntry = { files?: Array<{ path?: string; managed?: boolean }> };
  const rawFileSets = (ipCoreData as Record<string, unknown>).fileSets as
    | FileSetEntry[]
    | undefined;
  const paths = new Set<string>();
  for (const fset of rawFileSets ?? []) {
    for (const f of fset.files ?? []) {
      if (f.managed === false && f.path) {
        paths.add(f.path);
      }
    }
  }
  return paths;
}

/**
 * True when `absPath` resolves inside `dir` (or equals it). Used to keep out-of-tree
 * `fileSets` references (e.g. `../src/pkg.vhd`, shared packages pulled from a sibling IP
 * core) out of the scaffold output map entirely — see issue #204. Those paths are legitimate
 * *inputs* the packaging templates read and reference, never write targets, so they must
 * never reach `resolveScaffoldOutputPath`'s containment check.
 */
function isWithinDir(dir: string, absPath: string): boolean {
  const rel = path.relative(path.resolve(dir), absPath);
  return rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel));
}

const EXTRA_HDL_FILE_TYPES = new Set(['vhdl', 'verilog', 'systemverilog']);
// Simulation files and board/system integration wrappers are not part of the reusable IP's
// synthesis source set. They can still be tracked and protected through fileSets.
const NON_RTL_FILE_SET_NAMES = new Set(['Simulation_Resources', 'Integration']);

/**
 * fileSets HDL entries the scaffold pack has no rule for at all — e.g. an additional
 * hand-authored module the user added directly to fileSets, not a stub the pack ever
 * generated (issue #93). These never appear in `files` above (no template renders them), so
 * without this they're invisible to the Scaffold/Regenerate review list even though they're a
 * real, tracked part of the project — indistinguishable, from the user's point of view, from
 * the list simply having dropped their file.
 */
function collectUserDeclaredExtraPaths(
  ipCoreData: IpCoreData,
  files: Record<string, string>
): string[] {
  type FileSetEntry = { name?: string; files?: Array<{ path?: string; type?: string }> };
  const rawFileSets = (ipCoreData as Record<string, unknown>).fileSets as
    | FileSetEntry[]
    | undefined;
  const extras: string[] = [];
  for (const fset of rawFileSets ?? []) {
    if (fset.name && NON_RTL_FILE_SET_NAMES.has(fset.name)) {
      continue;
    }
    for (const f of fset.files ?? []) {
      if (f.path && EXTRA_HDL_FILE_TYPES.has(f.type ?? '') && !(f.path in files)) {
        extras.push(f.path);
      }
    }
  }
  return extras;
}

function resolveMemmapRelpath(
  ipCore: IpCoreData,
  inputPath: string,
  outputDir: string
): string | undefined {
  const memoryMaps = ipCore.memoryMaps;
  if (memoryMaps && !Array.isArray(memoryMaps) && typeof memoryMaps === 'object') {
    const importVal = (memoryMaps as Record<string, unknown>).import;
    if (typeof importVal === 'string') {
      const absPath = path.resolve(path.dirname(inputPath), importVal);
      return path.relative(path.join(outputDir, 'tb'), absPath).replace(/\\/g, '/');
    }
  }
  return undefined;
}

/**
 * Resolve the full, compile-ordered list of RTL source files for an IP core — the union of
 * files the scaffold pack generated this run and any hand-authored ones declared in the
 * .ip.yml's fileSets (typically managed: false) that the pack did not itself generate.
 * Returns absolute paths; callers relativize to wherever they need to reference them from.
 */
export async function collectRtlAbsPaths(
  files: Record<string, string>,
  ipCoreData: IpCoreData,
  inputPath: string,
  outputDir: string
): Promise<string[]> {
  const isSimPath = isSimulationPath;

  // Paths in fileSets are relative to the .ip.yml directory.
  const ipCoreDir = path.dirname(inputPath);

  // Scaffold pack generates files in compile order: pkg → regs → core → bus → top
  const generatedRelPaths = Object.keys(files).filter((f) => f.startsWith('rtl/'));
  // Same-stem check ignores the extension: a fileSets entry left over from a previous
  // generation in the *other* HDL language (e.g. rtl/foo.vhd on disk while this run
  // regenerates rtl/foo.sv) names the same conceptual file the pack just (re)generated,
  // just under its old extension — it must not also be pulled in as "extra" content.
  const stripExt = (p: string) => p.replace(/\.[^./]+$/, '');
  const generatedStemSet = new Set(generatedRelPaths.map(stripExt));

  // Imported IP cores can contain both VHDL and SV files (e.g. when a _hw.tcl sources
  // subpackage TCLs that contribute files in different languages). Include all HDL files
  // and pass the per-file language so the full cross-file dependency graph is built.
  type FileSetEntry = {
    name?: string;
    files?: Array<{ path?: string; type?: string; logicalName?: string }>;
  };
  const fileSets = (ipCoreData as Record<string, unknown>).fileSets as FileSetEntry[] | undefined;

  // Resolve a fileSets entry's compile-order language, or undefined when it is genuinely
  // not an RTL file (xdc/sdc/pdf/...) and must stay excluded. Explicit vhdl/systemverilog/
  // verilog all win as-is — 'verilog' (plain, non-SV) gets the same real module/`define`
  // dependency parsing as SystemVerilog (issue #91 — don't silently drop or skip-parse
  // legitimately-typed RTL files); a missing/unrecognized type is rescued from the file
  // extension before falling back to exclusion.
  const resolveExtraLanguage = (f: { path: string; type?: string }): string | undefined => {
    if (f.type === 'vhdl' || f.type === 'systemverilog') {
      return f.type;
    }
    if (f.type === 'verilog') {
      return 'verilog';
    }
    return hdlLanguageFromPath(f.path);
  };

  // Files declared in fileSets that the scaffold pack did not (re)generate this run —
  // typically hand-authored user logic (e.g. managed: false) that still needs to be
  // referenced from the vendor packaging output (component.xml, hw.tcl, project TCLs)
  // and the testbench build. De-dupe against the generated set by the fileSets-declared
  // relative path with its extension stripped (fileSets paths resolve against ipCoreDir
  // while generated paths resolve against outputDir, two directories that are almost
  // never the same, so we can't dedupe by resolved absolute path either).
  const extraFileItems = (fileSets ?? [])
    .filter((fs) => !fs.name || !NON_RTL_FILE_SET_NAMES.has(fs.name))
    .flatMap((fs) => fs.files ?? [])
    .filter(
      (f): f is { path: string; type?: string; logicalName?: string } =>
        typeof f.path === 'string' && f.path.length > 0 && !isSimPath(f.path)
    )
    .filter((f) => !generatedStemSet.has(stripExt(f.path)))
    .map((f) => ({
      path: f.path,
      language: resolveExtraLanguage(f),
      logicalName: f.logicalName,
    }))
    .filter(
      (f): f is { path: string; language: string; logicalName: string | undefined } =>
        f.language !== undefined
    )
    .map((f) => ({
      absPath: path.resolve(ipCoreDir, f.path),
      language: f.language,
      logicalName: f.logicalName,
    }));

  if (generatedRelPaths.length === 0 && extraFileItems.length === 0) {
    return [];
  }
  if (extraFileItems.length === 0) {
    // No user-authored extras beyond what the pack generated this run — keep the pack's
    // own compile order rather than re-deriving it from file content.
    return generatedRelPaths.map((f) => path.resolve(outputDir, f));
  }

  // Merge the generated files with the extra user-declared ones and derive a full compile
  // order across both, since the user's files may depend on (or be depended on by) the
  // generated package/register/core files.
  const generatedItems = generatedRelPaths.map((relPath) => ({
    absPath: path.resolve(outputDir, relPath),
    relPath: relPath,
    language: relPath.endsWith('.sv') ? ('systemverilog' as const) : ('vhdl' as const),
    logicalName: undefined as string | undefined,
  }));
  const combined = [
    ...generatedItems,
    ...extraFileItems.map((f) => ({ ...f, relPath: undefined as string | undefined })),
  ];
  const relPathByAbsPath = new Map(combined.map((item) => [item.absPath, item.relPath]));

  return sortByCompilationOrder(
    combined.map(({ absPath, language, logicalName }) => ({
      path: absPath,
      language,
      logicalName,
    })),
    async (p) => {
      const relPath = relPathByAbsPath.get(p);
      if (relPath !== undefined) {
        return files[relPath] ?? null;
      }
      try {
        return await fs.readFile(p, 'utf8');
      } catch {
        return null;
      }
    }
  );
}

/**
 * RTL source paths for vendor packaging (component.xml, hw.tcl, project TCLs), which live
 * one level inside outputDir (e.g. xilinx/ or altera/) — paths are relativized from there.
 */
async function collectRtlFiles(
  files: Record<string, string>,
  ipCoreData: IpCoreData,
  inputPath: string,
  outputDir: string
): Promise<string[]> {
  const tclSubDir = path.join(outputDir, '_sub');
  const absPaths = await collectRtlAbsPaths(files, ipCoreData, inputPath, outputDir);
  return absPaths.map((absPath) => path.relative(tclSubDir, absPath).replace(/\\/g, '/'));
}

/**
 * RTL source paths for the testbench build, relative to outputDir directly (matching the
 * `BASE_DIR = $(CURDIR)/..` / `BASE_DIR.parent` convention used from tb/).
 */
async function collectTestbenchRtlFiles(
  files: Record<string, string>,
  ipCoreData: IpCoreData,
  inputPath: string,
  outputDir: string
): Promise<string[]> {
  const absPaths = await collectRtlAbsPaths(files, ipCoreData, inputPath, outputDir);
  return absPaths.map((absPath) => path.relative(outputDir, absPath).replace(/\\/g, '/'));
}
