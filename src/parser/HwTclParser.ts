import * as fs from 'fs/promises';
import * as path from 'path';
import * as yaml from 'js-yaml';
import {
  canonicalizeBusType,
  contractForMode,
  dataLaneKind,
  importVendorContractMetadata,
  reconcileObservedBusPorts,
  type NormalizedBusLibrary,
} from '../shared/busContracts';
import { relativePosixPath } from '../utils/fsHelpers';
import { resolveVendor } from '../utils/resolveVendor';
import { titleCaseIdentifier } from '../utils/titleCase';
import { BUS_VLNV } from '../shared/busVlnv';
import { normalizeParameterDataType } from './paramDataType';
import {
  evaluateTclCondition,
  hasTclSyntax,
  numericParamValues,
  resolveTclWidth,
} from './hwTclExpr';
import { parseTclTokens, substituteTclVariables } from './hwTclTokens';
import { collectLoopBody, parseTclList, resolveLoop } from './hwTclLoops';
import { collectIfChain, selectIfBranches } from './hwTclConditionals';
import { computeProcDefaults, hasCeilLog2Proc } from './hwTclProcs';
import { hasLegacyPortDeclarations, readLegacyPorts, type LegacyPort } from './hwTclLegacyPorts';
import { applyPortProperty, finalizeInterfaces, type TclInterface } from './hwTclPortEffects';
import { resolveTclPathWord } from './tclPathWord';
import { IP_CORE_FORMAT_VERSION } from '../shared/ipCoreFormat';

export interface HwTclParseOptions {
  busLibrary: NormalizedBusLibrary;
  library?: string;
  outputDir?: string;
  vendor?: string;
}

export interface HwTclParseResult {
  componentName: string;
  yamlText: string;
  /** De-duplicated, first-seen-order notes about Tcl the importer could not resolve. */
  warnings: string[];
  /**
   * Interfaces whose Tcl uses runtime constructs (substitutions, elaboration-time port
   * properties, re-declaration). Their imported values may be placeholders, so protocol
   * errors on them must not block the import; generation still validates them.
   */
  staticallyIncompleteInterfaces?: string[];
}

interface TclFileSet {
  name: string;
  files: TclFile[];
}

interface TclFile {
  lang: string;
  filePath: string;
}

interface TclParameter {
  name: string;
  type: string;
  defaultValue?: string;
  description?: string;
  displayName?: string;
  /** Verbatim ALLOWED_RANGES argument: either `min:max` or a brace list of choices. */
  allowedRanges?: string;
  /** Legacy `set_parameter_property <p> GROUP <name>` value, if present. */
  legacyGroup?: string;
}

/**
 * Platform Designer parameter GUI layout, collected from `add_display_item`.
 * `groupParents` maps a GROUP item id to its own parent id (`''` at the root);
 * `paramParents` maps a PARAMETER item id to the group holding it.
 */
interface TclDisplayLayout {
  groupParents: Map<string, string>;
  paramParents: Map<string, string>;
  displayNames: Map<string, string>;
}

/** Interface properties the importer reads; a kept-static value for these is worth a warning. */
const READ_INTERFACE_PROPERTIES = new Set([
  'associatedClock',
  'associatedReset',
  'firstSymbolInHighOrderBits',
  'synchronousEdges',
]);

/** A `set_interface_property <iface> <prop> <value>` whose value uses `$` or `[...]`. */
const SUBSTITUTED_PROPERTY_VALUE = /^set_interface_property\s+\S+\s+\S+\s+.*[$[]/;

const BUS_TYPE_MAP: Record<string, string> = {
  axi4lite: BUS_VLNV.AXI4_LITE,
  axi4: BUS_VLNV.AXI4_FULL,
  avalon: BUS_VLNV.AVALON_MM,
  avalon_streaming: BUS_VLNV.AVALON_ST,
  avalonst: BUS_VLNV.AVALON_ST,
  axi4stream: BUS_VLNV.AXI_STREAM,
  axis: BUS_VLNV.AXI_STREAM,
};

const FILE_TYPE_MAP: Record<string, string> = {
  VHDL: 'vhdl',
  VERILOG: 'verilog',
  SYSTEM_VERILOG: 'systemverilog',
  TCL: 'tcl',
  SDC: 'sdc',
  OTHER: 'unknown',
};

const FILESET_NAME_MAP: Record<string, string> = {
  QUARTUS_SYNTH: 'RTL_Sources',
  SIM_VHDL: 'Simulation_Resources',
  SIM_VERILOG: 'Simulation_Resources',
  SIM_SYSTEMVERILOG: 'Simulation_Resources',
  SIMULATION: 'Simulation_Resources',
};

const FILESET_DESC_MAP: Record<string, string> = {
  RTL_Sources: 'RTL source files',
  Simulation_Resources: 'Simulation files',
};

export async function parseHwTclFile(
  tclPath: string,
  options: HwTclParseOptions
): Promise<HwTclParseResult> {
  const content = await fs.readFile(tclPath, 'utf8');
  const flattened = await flattenTclContent(content, tclPath, new Set(), false);
  const legacy = hasLegacyPortDeclarations(flattened)
    ? await readLegacyPorts(flattened, path.dirname(tclPath))
    : null;
  const result = parseHwTclContent(flattened, tclPath, options, legacy?.ports ?? undefined);
  if (legacy?.warning && !result.warnings.includes(legacy.warning)) {
    result.warnings.push(legacy.warning);
  }
  return result;
}

// ── Source-file flattening ────────────────────────────────────────────────────

/**
 * Extracts the path argument from a TCL `source` command line.
 *
 * Handles common forms used in Quartus _hw.tcl files:
 *   source "file.tcl"
 *   source {file.tcl}
 *   source file.tcl
 *   source [file join [file dirname [info script]] subdir file.tcl]
 *
 * Returns null for unresolvable forms (variable substitutions, unknown commands).
 */
export function extractSourcePath(line: string): string | null {
  const trimmed = line.trim();
  if (!/^source\s/.test(trimmed)) {
    return null;
  }

  const rest = trimmed.slice('source'.length).trim();

  // Double-quoted string: source "path.tcl"
  const quotedMatch = /^"([^"]+)"/.exec(rest);
  if (quotedMatch) {
    return quotedMatch[1];
  }

  // Braced string: source {path.tcl}
  const bracedMatch = /^\{([^}]+)\}/.exec(rest);
  if (bracedMatch) {
    return bracedMatch[1];
  }

  // [file join [file dirname [info script]] component...] — resolves to tclDir/<components>
  const SCRIPT_DIR_PREFIX = '[file join [file dirname [info script]] ';
  if (rest.startsWith(SCRIPT_DIR_PREFIX)) {
    const inner = rest.slice(SCRIPT_DIR_PREFIX.length);
    const lastBracket = inner.lastIndexOf(']');
    if (lastBracket >= 0) {
      const items = parseTclListItems(inner.slice(0, lastBracket).trim());
      if (items.length > 0) {
        return path.join(...items);
      }
    }
  }

  // Plain unquoted path (no $, [, { — skip variable/command substitutions)
  const plainMatch = /^([^\s\[${"\\]+)/.exec(rest);
  if (plainMatch && plainMatch[1].length > 0) {
    return plainMatch[1];
  }

  return null;
}

function parseTclListItems(s: string): string[] {
  const items: string[] = [];
  let i = 0;
  while (i < s.length) {
    while (i < s.length && (s[i] === ' ' || s[i] === '\t')) {
      i++;
    }
    if (i >= s.length) {
      break;
    }
    if (s[i] === '"') {
      i++;
      let val = '';
      while (i < s.length && s[i] !== '"') {
        val += s[i++];
      }
      i++;
      if (val) {
        items.push(val);
      }
    } else {
      let val = '';
      while (i < s.length && s[i] !== ' ' && s[i] !== '\t') {
        val += s[i++];
      }
      if (val) {
        items.push(val);
      }
    }
  }
  return items;
}

function normalizeFilesetFilePath(line: string, baseDir: string): string {
  if (!/^add_fileset_file\b/.test(line.trim())) {
    return line;
  }
  const m = /\bPATH\s+("([^"]+)"|(\S+))/.exec(line);
  if (!m) {
    return line;
  }
  const filePath = m[2] ?? m[3];
  if (path.isAbsolute(filePath)) {
    return line;
  }
  // In Tcl a "\" starts an escape and a space ends an unquoted word.
  const absPath = path.resolve(baseDir, filePath).replace(/\\/g, '/');
  return line.replace(m[0], () => `PATH "${absPath}"`);
}

export async function flattenTclContent(
  content: string,
  tclPath: string,
  visited: Set<string>,
  normalizeFilePaths: boolean
): Promise<string> {
  const resolvedPath = path.resolve(tclPath);
  if (visited.has(resolvedPath)) {
    return '';
  }
  visited.add(resolvedPath);

  const tclDir = path.dirname(resolvedPath);
  const resultLines: string[] = [];

  for (const rawLine of content.split('\n')) {
    const sourcePath = extractSourcePath(rawLine);
    if (sourcePath !== null) {
      const absSourcePath = path.isAbsolute(sourcePath)
        ? sourcePath
        : path.resolve(tclDir, sourcePath);
      try {
        const sourceContent = await fs.readFile(absSourcePath, 'utf8');
        const inlined = await flattenTclContent(sourceContent, absSourcePath, visited, true);
        resultLines.push(inlined);
      } catch {
        // File not accessible — skip (unresolved source commands are already ignored by parser)
      }
    } else if (normalizeFilePaths) {
      resultLines.push(normalizeFilesetFilePath(rawLine, tclDir));
    } else {
      resultLines.push(rawLine);
    }
  }

  return resultLines.join('\n');
}

export function parseHwTclContent(
  content: string,
  tclPath: string,
  options: HwTclParseOptions,
  legacyPorts?: ReadonlyMap<string, LegacyPort>
): HwTclParseResult {
  const moduleProps = new Map<string, string>();
  let interfaces = new Map<string, TclInterface>();
  const fileSets = new Map<string, TclFileSet>();
  const parameters: TclParameter[] = [];
  const displayLayout: TclDisplayLayout = {
    groupParents: new Map(),
    paramParents: new Map(),
    displayNames: new Map(),
  };
  const variables = new Map<string, string>();
  const warnings: string[] = [];
  const warn = (message: string): void => {
    if (!warnings.includes(message)) {
      warnings.push(message);
    }
  };
  let currentFileSet: TclFileSet | null = null;
  // Proc bodies (elaboration callbacks) run after the main script, in source order.
  const pendingProcs: Array<{
    name: string;
    body: string[];
    unresolved: boolean;
    fileSet: TclFileSet | null;
  }> = [];
  const contentLines = content.split('\n');
  const procDefaults = computeProcDefaults(contentLines);
  const rewriteLog2ceil = hasCeilLog2Proc(contentLines);

  // `unresolved` is set inside `if` branches whose condition could not be evaluated;
  // it is inherited by nested blocks and keeps static declarations unchanged.
  const processLines = (lines: readonly string[], unresolved = false): void => {
    for (let idx = 0; idx < lines.length; idx++) {
      const rawLine = lines[idx];
      const line = rawLine.trim();
      if (!line || line.startsWith('#')) {
        continue;
      }

      const tokens = parseTclTokens(line, variables, rewriteLog2ceil);
      if (tokens.length === 0) {
        continue;
      }

      const [cmd, ...args] = tokens;

      if (cmd === 'proc') {
        const { body, next } = collectLoopBody(lines, idx);
        idx = next - 1;
        pendingProcs.push({ name: args[0] ?? '', body, unresolved, fileSet: currentFileSet });
      } else if (cmd === 'if') {
        const chain = collectIfChain(lines, idx);
        idx = chain.next - 1;
        const { bodies, resolved } = selectIfBranches(chain, (condition) =>
          evaluateTclCondition(
            substituteTclVariables(condition, variables),
            numericParamValues(parameters)
          )
        );
        for (const body of bodies) {
          processLines(body, unresolved || !resolved);
        }
      } else if (cmd === 'for' || cmd === 'foreach') {
        const { body, next } = collectLoopBody(lines, idx);
        idx = next - 1;
        const paramValues = numericParamValues(parameters);
        const loop = resolveLoop(line, {
          substitute: (text) => substituteTclVariables(text, variables),
          getVariable: (name) => variables.get(name),
          isParameter: (name) => parameters.some((p) => p.name === name),
          paramValues,
        });
        if (loop) {
          for (const value of loop.values) {
            variables.set(loop.variable, value);
            processLines(body, unresolved);
          }
        } else if (body.some((bodyLine) => bodyLine.includes('add_interface'))) {
          warn(
            `Skipped Tcl loop "${line}": its bounds could not be resolved, so the interfaces it creates were not imported.`
          );
        }
      } else if (cmd === 'set' && args.length >= 2) {
        variables.set(args[0], args[1]);
      } else if (cmd === 'set_module_property' && args.length >= 2) {
        moduleProps.set(args[0], args[1]);
      } else if (cmd === 'add_interface' && args.length >= 3) {
        const [name, type, mode] = args;
        if (hasTclSyntax(name)) {
          warn(
            `Interface "${name}" was not imported: its name uses Tcl that could not be resolved.`
          );
        } else {
          interfaces.set(name, {
            name,
            type: type.toLowerCase(),
            mode: mode.toLowerCase(),
            properties: new Map(),
            symbolicProperties: new Set(),
            staticProperties: new Map(),
            // A second declaration means conditional branches or an elaboration rebuild.
            staticallyIncomplete: interfaces.has(name),
            ports: [],
          });
        }
      } else if (cmd === 'set_interface_property' && args.length >= 3) {
        const [ifaceName, prop, value] = args;
        const iface = interfaces.get(ifaceName);
        const staticKept = unresolved || hasTclSyntax(value);
        if (iface && !staticKept) {
          iface.properties.set(prop, value);
          if (SUBSTITUTED_PROPERTY_VALUE.test(line)) {
            iface.symbolicProperties.add(prop);
            iface.staticallyIncomplete = true;
          } else {
            iface.symbolicProperties.delete(prop);
            iface.staticProperties.set(prop, value);
          }
        } else if (iface && unresolved) {
          iface.staticallyIncomplete = true;
          if (READ_INTERFACE_PROPERTIES.has(prop)) {
            warn(
              `Interface "${ifaceName}": property "${prop}" is set under a condition that could not be evaluated, so the static value was kept.`
            );
          }
        } else if (iface && READ_INTERFACE_PROPERTIES.has(prop)) {
          iface.staticallyIncomplete = true;
          warn(
            `Interface "${ifaceName}": property "${prop}" value "${value}" uses Tcl that could not be resolved, so the static value was kept.`
          );
        } else if (iface) {
          // The contract importer warns and falls back to the static default.
          iface.properties.set(prop, value);
          iface.symbolicProperties.add(prop);
          iface.staticallyIncomplete = true;
        }
      } else if (cmd === 'set_port_property' && args.length >= 3) {
        const [portName, prop, value] = args;
        const messages = applyPortProperty(
          interfaces,
          portName,
          prop,
          value,
          new Set(parameters.map((p) => p.name)),
          numericParamValues(parameters),
          unresolved
        );
        messages.forEach(warn);
        if (messages.length > 0) {
          for (const iface of interfaces.values()) {
            if (iface.ports.some((port) => port.portName === portName)) {
              iface.staticallyIncomplete = true;
            }
          }
        }
      } else if (cmd === 'add_interface_port' && args.length >= 5) {
        const [ifaceName, portName, logicalName, direction, widthStr] = args;
        const iface = interfaces.get(ifaceName);
        if (hasTclSyntax(portName)) {
          if (iface) {
            iface.staticallyIncomplete = true;
          }
          warn(
            `Port "${portName}" on interface "${ifaceName}" was not imported: its name uses Tcl that could not be resolved.`
          );
        } else if (iface) {
          const width = resolveTclWidth(widthStr, new Set(parameters.map((p) => p.name)));
          if (width === undefined) {
            iface.staticallyIncomplete = true;
            warn(
              `Port "${portName}" on interface "${ifaceName}": width "${widthStr}" could not be resolved and was left out.`
            );
          }
          iface.ports.push({ portName, logicalName, direction, width });
        }
      } else if (cmd === 'add_port_to_interface' && args.length >= 3) {
        const [ifaceName, portName, role] = args;
        const iface = interfaces.get(ifaceName);
        const hdlPort = legacyPorts?.get(portName);
        if (iface && hdlPort) {
          iface.ports.push({
            portName,
            logicalName: role,
            direction: hdlPort.direction,
            width: hdlPort.width,
          });
        } else if (iface) {
          iface.staticallyIncomplete = true;
          warn(
            `Port "${portName}" on interface "${ifaceName}" was not imported: add_port_to_interface declares no direction or width and the port was not found in the HDL source.`
          );
        }
      } else if (cmd === 'add_fileset' && args.length >= 1) {
        const fsName = args[0];
        if (!fileSets.has(fsName)) {
          const entry: TclFileSet = { name: fsName, files: [] };
          fileSets.set(fsName, entry);
          currentFileSet = entry;
        } else {
          currentFileSet = fileSets.get(fsName)!;
        }
      } else if (cmd === 'add_fileset_file' && args.length >= 4 && currentFileSet) {
        // add_fileset_file <name> <lang> PATH <path> [TOP_LEVEL_FILE]
        const pathIdx = args.indexOf('PATH');
        if (pathIdx !== -1 && pathIdx + 1 < args.length) {
          const rawPath = args[pathIdx + 1];
          const filePath = resolveTclPathWord(rawPath);
          if (filePath === null) {
            warn(
              `File "${rawPath}" in file set "${currentFileSet.name}" was not imported: its path uses Tcl that could not be resolved.`
            );
          } else {
            currentFileSet.files.push({ lang: args[1], filePath });
          }
        }
      } else if (cmd === 'add_parameter' && args.length >= 2) {
        parameters.push({ name: args[0], type: args[1], defaultValue: args[2] });
      } else if (cmd === 'set_parameter_property' && args.length >= 3) {
        const param = parameters.find((p) => p.name === args[0]);
        if (param) {
          if (args[1] === 'DEFAULT_VALUE') {
            param.defaultValue = args[2];
          } else if (args[1] === 'DESCRIPTION') {
            param.description = args[2];
          } else if (args[1] === 'DISPLAY_NAME') {
            param.displayName = args[2];
          } else if (args[1] === 'ALLOWED_RANGES') {
            param.allowedRanges = args[2];
          } else if (args[1] === 'GROUP') {
            param.legacyGroup = args[2];
          }
        }
      } else if (cmd === 'add_display_item' && args.length >= 3) {
        const [parent, id, kind] = args;
        if (kind.toUpperCase() === 'GROUP') {
          displayLayout.groupParents.set(id, parent);
        } else if (kind.toUpperCase() === 'PARAMETER') {
          displayLayout.paramParents.set(id, parent);
        }
      } else if (
        cmd === 'set_display_item_property' &&
        args.length >= 3 &&
        args[1].toUpperCase() === 'DISPLAY_NAME'
      ) {
        displayLayout.displayNames.set(args[0], args[2]);
      }
    }
  };

  processLines(contentLines);
  for (let i = 0; i < pendingProcs.length; i++) {
    // Fileset callbacks add files to the file set current where the proc was declared.
    currentFileSet = pendingProcs[i].fileSet;
    // Default argument bindings are scoped to this proc body.
    const bindings = procDefaults.get(pendingProcs[i].name) ?? new Map<string, string>();
    const saved = new Map([...bindings.keys()].map((k) => [k, variables.get(k)]));
    bindings.forEach((value, name) => variables.set(name, value));
    processLines(pendingProcs[i].body, pendingProcs[i].unresolved);
    saved.forEach((previous, name) => {
      if (previous === undefined) {
        variables.delete(name);
      } else {
        variables.set(name, previous);
      }
    });
  }

  // ── Elaboration effects ────────────────────────────────────────────────────

  const finalized = finalizeInterfaces(interfaces, numericParamValues(parameters));
  interfaces = finalized.interfaces;
  finalized.warnings.forEach(warn);
  for (const iface of interfaces.values()) {
    if (iface.ports.some((port) => port.width === undefined)) {
      iface.staticallyIncomplete = true;
    }
  }

  // ── Derived values ─────────────────────────────────────────────────────────

  const componentName =
    moduleProps.get('NAME') ??
    path
      .basename(tclPath)
      .replace(/_hw\.tcl$/i, '')
      .replace(/\.tcl$/i, '');

  // Author from hw.tcl AUTHOR property; fall back through setting → git email → default
  const authorFromTcl = moduleProps.get('AUTHOR')?.trim();
  // eslint-disable-next-line @typescript-eslint/prefer-nullish-coalescing
  const vendor = authorFromTcl || resolveVendor(options.vendor);

  const yamlData: Record<string, unknown> = {
    apiVersion: IP_CORE_FORMAT_VERSION,
    vlnv: {
      vendor,
      library: options.library ?? 'ip',
      name: componentName,
      version: moduleProps.get('VERSION') ?? '1.0.0',
    },
  };

  const description = moduleProps.get('DESCRIPTION');
  if (description) {
    yamlData.description = description;
  }

  // ── Interface classification ────────────────────────────────────────────────

  const clockIfaces = Array.from(interfaces.values()).filter((i) => i.type === 'clock');
  const resetIfaces = Array.from(interfaces.values()).filter((i) => i.type === 'reset');
  const conduitIfaces = Array.from(interfaces.values()).filter((i) => i.type === 'conduit');
  const interruptIfaces = Array.from(interfaces.values()).filter((i) => i.type === 'interrupt');
  const busIfaces = Array.from(interfaces.values()).filter(
    (i) => BUS_TYPE_MAP[i.type] !== undefined
  );

  // Clock/reset interface name → first RTL port name (for associatedClock/Reset lookup)
  const clockPortByIface = new Map(clockIfaces.map((ci) => [ci.name, ci.ports[0]?.portName]));
  const resetPortByIface = new Map(resetIfaces.map((ri) => [ri.name, ri.ports[0]?.portName]));

  // ── Clocks ─────────────────────────────────────────────────────────────────

  const clockEntries = clockIfaces.flatMap((ci) =>
    ci.ports.map((p) => ({ name: p.portName, direction: 'in' }))
  );
  if (clockEntries.length > 0) {
    yamlData.clocks = clockEntries;
  }

  // ── Resets ─────────────────────────────────────────────────────────────────

  const resetEntries = resetIfaces.flatMap((ri) =>
    ri.ports.map((p) => {
      const activeLow =
        p.portName.toLowerCase().endsWith('n') ||
        ri.properties.get('synchronousEdges') === 'DEASSERT';
      return {
        name: p.portName,
        direction: 'in',
        polarity: activeLow ? 'activeLow' : 'activeHigh',
      };
    })
  );
  if (resetEntries.length > 0) {
    yamlData.resets = resetEntries;
  }

  // ── User ports (conduit) ────────────────────────────────────────────────────

  const portEntries = conduitIfaces.flatMap((ci) =>
    ci.ports.map((p) => {
      const entry: Record<string, unknown> = {
        name: p.portName,
        direction: mapDirection(p.direction),
      };
      if (
        p.width !== undefined &&
        (typeof p.width === 'string' ? p.width.length > 0 : p.width > 1)
      ) {
        entry.width = p.width;
      }
      return entry;
    })
  );
  if (portEntries.length > 0) {
    yamlData.ports = portEntries;
  }

  // ── Interrupts ─────────────────────────────────────────────────────────────

  const interruptEntries = interruptIfaces.flatMap((ii) =>
    ii.ports.map((p) => ({
      name: p.portName,
      direction: mapDirection(p.direction),
    }))
  );
  if (interruptEntries.length > 0) {
    yamlData.interrupts = interruptEntries;
  }

  // ── Bus interfaces ──────────────────────────────────────────────────────────

  const busEntries = busIfaces.map((bi) => {
    const contractMatch = canonicalizeBusType(BUS_TYPE_MAP[bi.type], options.busLibrary);
    const isProducer = ['start', 'source', 'master'].includes(bi.mode);
    const mode = contractMatch
      ? isProducer
        ? contractMatch.contract.modePolicy.producer
        : contractMatch.contract.modePolicy.consumer
      : isProducer
        ? 'master'
        : 'slave';

    const portNames = bi.ports.map((p) => p.portName);
    const physicalPrefix = computePhysicalPrefix(portNames);

    const entry: Record<string, unknown> = {
      name: bi.name,
      type: BUS_TYPE_MAP[bi.type],
      mode,
      physicalPrefix,
    };

    const assocClockIface = bi.properties.get('associatedClock');
    const clockPort = assocClockIface ? clockPortByIface.get(assocClockIface) : undefined;
    if (clockPort) {
      entry.associatedClock = clockPort;
    }

    const assocResetIface = bi.properties.get('associatedReset');
    const resetPort = assocResetIface ? resetPortByIface.get(assocResetIface) : undefined;
    if (resetPort) {
      entry.associatedReset = resetPort;
    }

    if (contractMatch) {
      const dataWidth = bi.ports.find((port) => port.logicalName.toLowerCase() === 'data')?.width;
      const { warnings: metadataWarnings = [], ...metadata } = importVendorContractMetadata({
        contract: contractMatch.contract,
        rawProperties: bi.properties,
        symbolicProperties: bi.symbolicProperties,
        staticProperties: bi.staticProperties,
        // A wrong symbol layout changes the data. Other properties are optional, and Quartus comes
        // with a component that writes a parameter name without get_parameter_value there.
        skipInvalidLiterals: dataLaneKind(contractMatch.contract) !== 'symbol',
        dataWidth,
        location: `${tclPath}: interface '${bi.name}'`,
      });
      Object.assign(entry, metadata);
      metadataWarnings.forEach(warn);
      Object.assign(
        entry,
        reconcileObservedBusPorts(
          contractForMode(contractMatch.contract, mode).ports,
          bi.ports.map((port) => ({
            logicalName: port.logicalName,
            physicalName: port.portName,
            width: port.width,
          })),
          physicalPrefix
        )
      );
    }

    return entry;
  });
  if (busEntries.length > 0) {
    yamlData.busInterfaces = busEntries;
  }

  // ── Parameters ─────────────────────────────────────────────────────────────

  if (parameters.length > 0) {
    yamlData.parameters = parameters.map((p) => {
      const dataType = normalizeParameterDataType(p.type);
      return {
        name: p.name,
        value: parseParamValue(p.defaultValue, dataType),
        dataType,
        description: p.description ?? '',
        ...resolveParameterDisplayName(p),
        ...resolveParameterConstraint(p.allowedRanges, dataType, (raw) =>
          warn(
            `Parameter "${p.name}": ALLOWED_RANGES "${raw}" uses Tcl that could not be resolved and was left out.`
          )
        ),
        ...resolveParameterPlacement(p, displayLayout),
      };
    });
  }

  // ── File sets ──────────────────────────────────────────────────────────────

  const tclDir = path.dirname(tclPath);
  const outputDir = options.outputDir ?? tclDir;
  const seenMappedNames = new Set<string>();
  const fsEntries: unknown[] = [];

  for (const [fsKey, fsData] of fileSets) {
    const mappedName = FILESET_NAME_MAP[fsKey] ?? fsKey;
    if (seenMappedNames.has(mappedName)) {
      continue;
    }
    seenMappedNames.add(mappedName);

    const files = fsData.files.map((f) => ({
      path: relativePosixPath(outputDir, path.resolve(tclDir, f.filePath)),
      type: FILE_TYPE_MAP[f.lang] ?? 'unknown',
      managed: false,
    }));

    if (files.length > 0) {
      fsEntries.push({
        name: mappedName,
        description: FILESET_DESC_MAP[mappedName] ?? mappedName.replace(/_/g, ' '),
        files,
      });
    }
  }

  if (fsEntries.length > 0) {
    yamlData.fileSets = fsEntries;
  }

  const yamlText = yaml.dump(yamlData, { noRefs: true, sortKeys: false, lineWidth: -1, indent: 2 });

  const incomplete = Array.from(interfaces.values())
    .filter((iface) => iface.staticallyIncomplete)
    .map((iface) => iface.name);
  return {
    componentName,
    yamlText,
    warnings,
    ...(incomplete.length > 0 ? { staticallyIncompleteInterfaces: incomplete } : {}),
  };
}

// ── Helpers ───────────────────────────────────────────────────────────────────

function mapDirection(dir: string): string {
  switch (dir.toLowerCase()) {
    case 'input':
      return 'in';
    case 'output':
      return 'out';
    case 'bidir':
      return 'inout';
    default:
      return dir.toLowerCase();
  }
}

function computePhysicalPrefix(portNames: string[]): string {
  if (portNames.length === 0) {
    return '';
  }
  let prefix = portNames[0];
  for (const name of portNames.slice(1)) {
    while (prefix.length > 0 && !name.startsWith(prefix)) {
      prefix = prefix.slice(0, -1);
    }
  }
  const lastUs = prefix.lastIndexOf('_');
  if (lastUs >= 0) {
    return prefix.slice(0, lastUs + 1);
  }
  return prefix ? `${prefix}_` : '';
}

function parseParamValue(value: string | undefined, dataType: string): unknown {
  if (value === undefined || value === '') {
    return undefined;
  }
  if (dataType === 'string') {
    return value;
  }
  const num = Number(value);
  return Number.isFinite(num) ? num : value;
}

/**
 * Keeps DISPLAY_NAME only when it carries information. Generators (IPCraft's
 * included) emit a title-cased DISPLAY_NAME for every parameter, so importing
 * it unconditionally would add a redundant `displayName` to every entry.
 */
function resolveParameterDisplayName(param: TclParameter): { displayName?: string } {
  if (!param.displayName) {
    return {};
  }
  if (param.displayName === titleCaseIdentifier(param.name)) {
    return {};
  }
  return { displayName: param.displayName };
}

/**
 * ALLOWED_RANGES is either a `min:max` span or a Tcl list of discrete choices
 * (the tokenizer already unwraps the braces, or `[list ...]`). Choices may be quoted for string
 * parameters.
 *
 * For a STRING-typed parameter, every choice is kept as a string even when it
 * looks numeric: `add_parameter CODE STRING "01"` with choices `{ "01" "1" }`
 * must import as `["01", "1"]`, not `[1, 1]` — coercing would both change the
 * dataType's meaning and lose leading-zero spellings.
 */
function resolveParameterConstraint(
  allowedRanges: string | undefined,
  dataType: string,
  onUnresolved: (raw: string) => void
): { min?: number; max?: number } | { allowedValues?: Array<number | string> } {
  if (!allowedRanges) {
    return {};
  }
  const span = /^\s*(-?\d+)\s*:\s*(-?\d+)\s*$/.exec(allowedRanges);
  if (span) {
    return { min: Number(span[1]), max: Number(span[2]) };
  }
  const isString = dataType === 'string';
  // Quoted choices are one item even when they contain spaces.
  let listText = allowedRanges;
  if (/^\s*\[/.test(allowedRanges)) {
    const listCmd = /^\s*\[\s*list\b([\s\S]*)\]\s*$/.exec(allowedRanges);
    if (!listCmd) {
      onUnresolved(allowedRanges);
      return {};
    }
    listText = listCmd[1];
  }
  const choices = parseTclList(listText).map((unquoted) => {
    if (isString) {
      return unquoted;
    }
    const num = Number(unquoted);
    return unquoted !== '' && Number.isFinite(num) ? num : unquoted;
  });
  return choices.length > 0 ? { allowedValues: choices } : {};
}

/**
 * Recovers `uiPage` / `uiGroup` from the parameter GUI layout: the nested
 * `add_display_item` tree when present, otherwise the legacy flat GROUP
 * property (whose value older IPCraft releases joined with a slash).
 */
function resolveParameterPlacement(
  param: TclParameter,
  layout: TclDisplayLayout
): { uiPage?: string; uiGroup?: string } {
  const parent = layout.paramParents.get(param.name);
  if (parent !== undefined) {
    if (parent === '') {
      return {};
    }
    const grandparent = layout.groupParents.get(parent);
    const parentLabel = layout.displayNames.get(parent) ?? parent;
    if (grandparent) {
      return {
        uiPage: layout.displayNames.get(grandparent) ?? grandparent,
        uiGroup: parentLabel,
      };
    }
    return { uiPage: parentLabel };
  }

  if (!param.legacyGroup) {
    return {};
  }
  const slash = param.legacyGroup.indexOf('/');
  if (slash === -1) {
    return { uiPage: param.legacyGroup };
  }
  return {
    uiPage: param.legacyGroup.slice(0, slash),
    uiGroup: param.legacyGroup.slice(slash + 1),
  };
}
