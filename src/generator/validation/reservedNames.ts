/**
 * Names the generated HDL cannot use. The names of the interface of a core (core, clocks, resets,
 * ports, parameters) are written as they are in the YAML, so a reserved word or a duplicate there
 * is an error.
 * Fields and scalar registers get the suffix `_reg` instead (`vhdlIdent`, `svIdent`), which is an
 * error only if the new name is already taken. Pure; IpCoreScaffolder reports the result.
 */
import { hdlLanguageFromPath } from '../../utils/compilationOrder';
import { hdlIdent, isReservedWord, svIdent, vhdlIdent } from '../templateFilters';
import type { HdlLanguage } from '../types';

type Context = Record<string, unknown>;
type Named = Record<string, unknown> & { name?: unknown };

const LANGUAGE_NAMES: Record<HdlLanguage, string> = {
  vhdl: 'VHDL',
  systemverilog: 'SystemVerilog',
};

const listOf = (value: unknown): Named[] => (Array.isArray(value) ? (value as Named[]) : []);

/** The names of the interface of the core as the templates write them, with their kind. */
function interfaceNames(context: Context): Array<[kind: string, name: string]> {
  const named = (kind: string, items: unknown): Array<[string, string]> =>
    listOf(items).map((item) => [kind, String(item.name ?? '')]);
  return [
    ['core', String(context.entity_name ?? '')],
    ['clock', String(context.clock_port ?? '')],
    ...named('clock', context.secondary_clocks),
    ['reset', String(context.reset_port ?? '')],
    ...named('reset', context.secondary_resets),
    ...listOf(context.expanded_bus_interfaces).flatMap((iface) => named('port', iface.ports)),
    ...named('port', context.user_ports),
    ...named('port', context.interrupt_ports),
    ...named('parameter', context.generics),
  ];
}

/** Problems for two names of the interface that are the same in `language`. */
function duplicateNames(
  names: ReadonlyArray<[kind: string, name: string]>,
  language: HdlLanguage
): string[] {
  const key = (name: string) => (language === 'vhdl' ? name.toLowerCase() : name);
  return names.flatMap(([kind, name], index) =>
    names
      .slice(index + 1)
      .filter(([, other]) => name !== '' && key(other) === key(name))
      .map(
        ([otherKind, other]) =>
          `${kind} '${name}' and ${otherKind} '${other}' have the same name; rename or remove one of them`
      )
  );
}

/** Problems for the names of one record or struct that are equal only after the renaming. */
function memberClashes(
  names: readonly string[],
  identify: (name: string) => string,
  describe: (renamed: string, other: string, member: string) => string
): string[] {
  const lowerNames = new Set(names.map((name) => name.toLowerCase()));
  return names.flatMap((name) => {
    const member = identify(name.toLowerCase());
    if (member === name.toLowerCase() || !lowerNames.has(member)) {
      return [];
    }
    const other = names.find((candidate) => candidate.toLowerCase() === member)!;
    return [describe(name, other, member)];
  });
}

/** Problems for the fields of one register and for the registers of one aggregate record. */
function renamingClashes(context: Context, language: HdlLanguage): string[] {
  const identify = language === 'vhdl' ? vhdlIdent : svIdent;
  const indexed = (context.indexed ?? {}) as Context;
  const describe = (kind: string, place: string) => (renamed: string, other: string, m: string) =>
    `${kind} '${renamed}' and '${other}'${place} have the same name '${m}', because '${renamed}' is a reserved word; rename one of them`;

  const fieldProblems = listOf(indexed.registers).flatMap((register) =>
    memberClashes(
      listOf(register.fields)
        .filter((field) => field.is_constant !== true)
        .map((field) => String(field.name)),
      identify,
      describe('fields', ` of register '${String(register.name)}'`)
    )
  );
  // Only the registers software writes and the read-only ones have a member without a suffix.
  const registerProblems = [indexed.sw_registers, indexed.hw_registers].flatMap((registers) => {
    const names = listOf(registers).map((register) =>
      register.array ? hdlIdent((register.array as Named).name) : String(register.name)
    );
    return memberClashes([...new Set(names)], identify, describe('registers', ''));
  });
  return [...fieldProblems, ...registerProblems];
}

/**
 * One message with every name that cannot be used in `language`, or undefined. A run without an HDL
 * file of that language in `generatedPaths` has nothing to check, such as the packaging of
 * hand-written HDL. The caller leaves out the files the user owns, which are rendered for
 * comparison only.
 */
export function checkHdlNames(
  context: Context,
  language: HdlLanguage,
  generatedPaths: readonly string[]
): string | undefined {
  const generatesLanguage = generatedPaths.some((generatedPath) => {
    const fileLanguage = hdlLanguageFromPath(generatedPath);
    return fileLanguage !== undefined && (fileLanguage === 'vhdl') === (language === 'vhdl');
  });
  if (!generatesLanguage) {
    return undefined;
  }
  const names = interfaceNames(context);
  const reserved = names
    .filter(([, name]) => isReservedWord(name, language))
    .map(([kind, name]) => `${kind} '${name}' is a reserved word and must be renamed`);
  // The name of the core is not declared inside its interface, so a port may have it, too.
  const duplicates = duplicateNames(
    names.filter(([kind]) => kind !== 'core'),
    language
  );
  const clashes = context.has_memory_mapped_slave ? renamingClashes(context, language) : [];
  const problems = [...new Set([...reserved, ...duplicates, ...clashes])];
  return problems.length > 0
    ? `Some names cannot be used in ${LANGUAGE_NAMES[language]}: ${problems.join('; ')}.`
    : undefined;
}
