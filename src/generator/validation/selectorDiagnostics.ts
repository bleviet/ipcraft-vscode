/**
 * Generation-time diagnostics for banked register arrays (`selector`): the shared selector rules
 * (`validateSelectors`), the file format a core using `selector` must declare, and whether each
 * banked array can be rendered with array types. Pure; IpCoreScaffolder reports the results through
 * the generator's existing channel (GenerateResult `issues`).
 */
import type { NormalizedMemoryMap } from '../../domain/internal.types';
import {
  IP_CORE_FORMAT_VERSIONS,
  readIpCoreFormatVersion,
  type IpCoreFormatVersion,
} from '../../shared/ipCoreFormat';
import type { IpcraftIssue } from '../../shared/issues';
import { blocksHaveSelector, validateSelectors } from '../../shared/registerSelector';
import { hdlIdent } from '../templateFilters';
import { buildRegisterArrayModel } from '../registerArrays';
import type { IpCoreData, RegisterArrayStyle } from '../types';

/** First `.ip.yml` format with `selector` on register arrays. */
const SELECTOR_FORMAT: IpCoreFormatVersion = '1.4';

/**
 * True when the core declares a format that has `selector`. An IPCraft that reads only older
 * formats would accept a core below it and treat a banked array as a direct one.
 */
function declaresSelectorFormat(ipCore: IpCoreData): boolean {
  const read = readIpCoreFormatVersion(ipCore);
  return (
    read.ok &&
    IP_CORE_FORMAT_VERSIONS.indexOf(read.version) >=
      IP_CORE_FORMAT_VERSIONS.indexOf(SELECTOR_FORMAT)
  );
}

const samePath = (a: readonly (string | number)[], b: readonly (string | number)[]): boolean =>
  a.length === b.length && a.every((segment, index) => segment === b[index]);

/**
 * Checks every `selector` of the memory maps: the shared rules, that the core declares a format
 * that has `selector`, and that each banked array is indexable (it has no unrolled fallback, so
 * an array whose address window holds another register or whose generated names clash is an error).
 * Indexability depends on the register-array style (a direct array's indexed names can clash with
 * a banked array), so it is checked for every style in `styles`: the style generation uses, or all
 * of them for a caller that does not know it. A banked array is reported once, for the first style
 * that rejects it.
 */
export function checkSelectorsForGeneration(
  ipCore: IpCoreData,
  maps: readonly NormalizedMemoryMap[],
  styles: readonly RegisterArrayStyle[]
): IpcraftIssue[] {
  const issues: IpcraftIssue[] = [];
  const formatOk = declaresSelectorFormat(ipCore);
  for (const map of maps) {
    if (!blocksHaveSelector(map.addressBlocks)) {
      continue;
    }
    const push = (code: string, path: readonly (string | number)[], message: string) =>
      issues.push({
        code,
        severity: 'error',
        source: 'references',
        path: [map.name, ...path],
        message: `${map.name}: ${message}`,
      });

    if (!formatOk) {
      push(
        'selector.formatVersion',
        [],
        `selector needs apiVersion '${SELECTOR_FORMAT}' in the owning .ip.yml, so that older IPCraft versions refuse it instead of generating a banked array as a direct one; run "Migrate .ip.yml / .mm.yml to Latest Format" or ipcraft migrate on it`
      );
    }
    const ruleIssues = validateSelectors(map.addressBlocks);
    for (const issue of ruleIssues) {
      push(issue.code, issue.path, issue.message);
    }
    const reported = new Set<string>();
    for (const style of styles) {
      for (const problem of buildRegisterArrayModel([map], style, hdlIdent).bankedProblems) {
        // A selector the shared rules already reject is reported once, by those rules.
        if (
          ruleIssues.some((issue) => samePath(issue.path, problem.path)) ||
          reported.has(problem.path.join('/'))
        ) {
          continue;
        }
        reported.add(problem.path.join('/'));
        push(
          'selector.notIndexable',
          problem.path,
          `banked array ${problem.array} cannot be generated (register array style ${style}): ${problem.reasons.join('; ')}; a banked array has no unrolled form, so move the other register out of its address window, rename the clashing registers, or remove the selector`
        );
      }
    }
  }
  return issues;
}
