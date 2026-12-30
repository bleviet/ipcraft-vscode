/**
 * Names that make the generated HDL invalid: reserved words, and names declared twice. The check
 * reads the generated text, because only the templates decide which names they declare: the core
 * stub has ports of its own, and a scaffold pack can change every name. The names that an instance
 * connects count, too: a hand-written core is not among the files, but the top level connects it.
 * Pure; IpCoreScaffolder reports the result.
 */
import { hdlLanguageFromPath, isHdlFileOf } from '../../utils/compilationOrder';
import { hdlIdent, isReservedWord, svFieldIdent } from '../templateFilters';
import type { HdlLanguage, IpCoreData } from '../types';
import { svDeclarations } from './hdlDeclarations/systemVerilog';
import type { HdlDeclaration } from './hdlDeclarations/types';
import { vhdlDeclarations } from './hdlDeclarations/vhdl';

type Context = Record<string, unknown>;
type Named = { name?: unknown; ports?: unknown };

const LANGUAGE_NAMES: Record<HdlLanguage, string> = {
  vhdl: 'VHDL',
  systemverilog: 'SystemVerilog',
};

/** Ports that the built-in templates declare themselves. */
const OWN_PORTS = new Set(['clk', 'rst', 'regs_in', 'regs_out']);
const OWN_PORT_ADVICE =
  'the generated HDL uses this name itself (the core always has the ports clk and rst, and ' +
  'regs_in and regs_out for its registers; the top level has clk or rst if the .ip.yml declares ' +
  'no clock or reset), so give the signal a prefix or another name';

const listOf = (value: unknown): Named[] => (Array.isArray(value) ? (value as Named[]) : []);

/** What the names of a header are in the YAML, only for a better message: e.g. `clock 'clk'`. */
function yamlNames(context: Context, ipCore: IpCoreData): Array<{ name: string; label: string }> {
  const named = (kind: string, items: unknown) =>
    listOf(items).map((item) => {
      const name = String(item.name ?? '');
      return { name, label: `${kind} '${name}'` };
    });
  return [
    ...named('clock', ipCore.clocks),
    ...named('reset', ipCore.resets),
    ...listOf(context.expanded_bus_interfaces).flatMap((iface) => named('port', iface.ports)),
    ...named('port', context.user_ports),
    ...named('port', context.interrupt_ports),
    ...named('parameter', context.generics),
  ];
}

/** The problems of one header, record or struct, or of the connections of one instance. */
function problemsOf(
  { kind, name, members }: HdlDeclaration,
  language: HdlLanguage,
  known: ReadonlyArray<{ name: string; label: string }>,
  coreName: string,
  isReserved: (name: string) => boolean
): string[] {
  const key = (value: string) => (language === 'vhdl' ? value.toLowerCase() : value);
  const isHeader = kind === 'entity' || kind === 'module' || kind === 'connections';
  const labelsOf = (member: string): string[] =>
    known.filter((entry) => key(entry.name) === key(member)).map((entry) => entry.label);

  const reserved = (label: string) => `${label} is a reserved word and must be renamed`;
  const problems =
    isHeader && isReserved(name)
      ? [reserved(`${name === coreName ? 'core' : kind} '${name}'`)]
      : [];

  const seen = new Set<string>();
  for (const member of members) {
    const isDuplicate = seen.has(key(member));
    seen.add(key(member));
    const labels = isHeader ? labelsOf(member) : [];
    // A connection only repeats the name of a port that another file declares.
    if (kind !== 'connections' && isReserved(member)) {
      problems.push(
        reserved(
          isHeader ? (labels[0] ?? `'${member}'`) : `member '${member}' of ${kind} '${name}'`
        )
      );
    } else if (isDuplicate && isHeader) {
      const what =
        labels.length > 1
          ? `${labels.join(' and ')} have the same name`
          : `${labels[0] ?? `'${member}'`} is declared twice`;
      const advice = OWN_PORTS.has(key(member)) ? OWN_PORT_ADVICE : 'rename or remove one of them';
      problems.push(`${what}: ${advice}`);
    } else if (isDuplicate) {
      const original = member.replace(/_reg$/i, '');
      const isRenamed =
        hdlIdent(original) !== original ||
        (kind === 'struct' && svFieldIdent(original) !== original);
      const reason = isRenamed
        ? `, because '${original}' cannot be used as the name of a member and gets the suffix _reg`
        : '';
      problems.push(
        `${kind} '${name}' has the member '${member}' twice${reason}; rename one of the fields or registers`
      );
    }
  }
  return problems;
}

/**
 * One message with every name that cannot be used in the HDL files of `language` among `files`
 * (path to content), or undefined. The caller leaves out the files the user owns, which are
 * rendered for comparison only.
 */
export function checkHdlNames(
  files: Readonly<Record<string, string>>,
  language: HdlLanguage,
  context: Context,
  ipCore: IpCoreData
): string | undefined {
  const known = yamlNames(context, ipCore);
  const readDeclarations = language === 'vhdl' ? vhdlDeclarations : svDeclarations;
  const pathsByProblem = new Map<string, Set<string>>();
  for (const [filePath, content] of Object.entries(files)) {
    if (!isHdlFileOf(filePath, language)) {
      continue;
    }
    // Verilog has fewer reserved words than SystemVerilog, so a port `bit` is valid there.
    const isReserved = (name: string) =>
      hdlLanguageFromPath(filePath) !== 'verilog' && isReservedWord(name, language);
    for (const declaration of readDeclarations(content)) {
      for (const problem of problemsOf(
        declaration,
        language,
        known,
        String(context.entity_name ?? ''),
        isReserved
      )) {
        const paths = pathsByProblem.get(problem) ?? new Set();
        pathsByProblem.set(problem, paths.add(filePath));
      }
    }
  }
  if (pathsByProblem.size === 0) {
    return undefined;
  }
  const problems = [...pathsByProblem].map(
    ([problem, paths]) => `${problem} [${[...paths].join(', ')}]`
  );
  return `Some names cannot be used in ${LANGUAGE_NAMES[language]}: ${problems.join('; ')}.`;
}
