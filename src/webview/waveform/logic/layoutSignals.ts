/** Finds the signals and modules that a layout file names, and adds those that the run lacks. */

import { NOT_IN_RUN, scopesInFile, varsInFile, type RunHierarchy } from './nextRun';

/** What a layout names, in the hierarchy of the run. */
export interface FoundSignals {
  /** The same object when nothing had to be added. */
  hierarchy: RunHierarchy;
  /** The variable of each signal; undefined for one that is there already. */
  vars: (number | undefined)[];
  /** The scopes by path; several modules can have one name. */
  scopes: ReadonlyMap<string, readonly number[]>;
}

const RANGE = /\[[^[\]]*\]$/;

/** Splits `a.d[7:0]` into `a.d` and `[7:0]`; the second is empty without a range. */
function splitRange(signal: string): [path: string, range: string] {
  const [range] = RANGE.exec(signal) ?? [''];
  return [signal.slice(0, signal.length - range.length), range];
}

/** Lists of variables under the wanted keys; those with other keys are not kept. */
class VarLists {
  private readonly lists = new Map<string, number[] | undefined>();

  want(key: string): void {
    this.lists.set(key, undefined);
  }

  add(key: string, index: number): void {
    const list = this.lists.get(key);
    if (list) {
      list.push(index);
    } else if (this.lists.has(key)) {
      this.lists.set(key, [index]);
    }
  }

  has(key: string): boolean {
    return this.lists.get(key) !== undefined;
  }

  /** The next one under the key; each only once. */
  take(key: string): number | undefined {
    return this.lists.get(key)?.shift();
  }
}

/** Paths of the scopes with a dot at the end; the last one is that of no scope. */
export function scopePrefixes({ scopes }: RunHierarchy): string[] {
  const prefixes: string[] = [];
  // A parent precedes its children.
  for (const { name, parent } of scopes) {
    prefixes.push(`${parent === -1 ? '' : prefixes[parent]}${name}.`);
  }
  return [...prefixes, ''];
}

/**
 * The variable of each signal, each one only once: that with the same path and range, else one with
 * the same path, else one that only an earlier run had. -1 for a signal that is in none of them.
 */
function findVars(hierarchy: RunHierarchy, signals: readonly string[]): (number | undefined)[] {
  const { vars, scopes } = hierarchy;
  const prefixes = scopePrefixes(hierarchy);
  const pathOf = (index: number): string => {
    const { name, scope } = vars[index];
    return prefixes[scope === -1 ? scopes.length : scope] + name;
  };
  const inFile = varsInFile(hierarchy);
  const exact = new VarLists();
  signals.forEach((signal) => exact.want(signal));
  inFile.forEach((index) => exact.add(pathOf(index) + (vars[index].range ?? ''), index));

  // A signal that is there with its range has no other one, also when it is named again.
  const isOther = signals.map((signal) => !exact.has(signal));
  const found = signals.map((signal) => exact.take(signal));
  if (!found.includes(undefined)) {
    return found;
  }
  const byPath = new VarLists();
  const gone = new VarLists();
  signals.forEach((signal, at) => {
    if (isOther[at]) {
      byPath.want(signal);
      byPath.want(splitRange(signal)[0]);
    }
    if (found[at] === undefined) {
      gone.want(signal);
    }
  });
  const taken = new Set(found);
  inFile.forEach((index) => {
    if (!taken.has(index)) {
      byPath.add(pathOf(index), index);
    }
  });
  vars.forEach(({ signalId, range = '' }, index) => {
    if (signalId === NOT_IN_RUN) {
      gone.add(pathOf(index) + range, index);
    }
  });
  const named = new Set<string>();
  return signals.map((signal, at) => {
    if (!isOther[at]) {
      return found[at] ?? gone.take(signal);
    }
    const index = byPath.take(signal) ?? byPath.take(splitRange(signal)[0]) ?? gone.take(signal);
    const isFirst = !named.has(signal);
    named.add(signal);
    return index ?? (isFirst ? -1 : undefined);
  });
}

/** Bits of a range such as `[7:0]`; 1 without one. */
function widthOf(range: string): number {
  const [high, low = high] = (range.match(/-?\d+/g) ?? ['0']).map(Number);
  return Math.abs(high - low) + 1;
}

/**
 * Finds signals and modules by their paths. What the run does not have follows the others as if an
 * earlier run had had it, so that the next run finds it there.
 */
export function findSignals(
  before: RunHierarchy,
  signals: readonly string[],
  modules: readonly string[]
): FoundSignals {
  const vars = [...before.vars];
  const scopes = [...before.scopes];
  const byPath = new Map<string, number[]>();
  const prefixes = scopePrefixes(before);
  // Those of the file come first.
  new Set([...scopesInFile(before), ...before.scopes.keys()]).forEach((scope) => {
    const path = prefixes[scope].slice(0, -1);
    const same = byPath.get(path);
    if (same) {
      same.push(scope);
    } else {
      byPath.set(path, [scope]);
    }
  });
  const scopeAt = (path: string): number => {
    /** The paths without a scope, innermost first. */
    const missing: string[] = [];
    let known: string | undefined = path;
    while (known !== undefined && !byPath.has(known)) {
      missing.push(known);
      const dot: number = known.lastIndexOf('.');
      known = dot === -1 ? undefined : known.slice(0, dot);
    }
    let scope = known === undefined ? -1 : byPath.get(known)![0];
    for (const each of missing.reverse()) {
      const name = each.slice(each.lastIndexOf('.') + 1);
      scope = scopes.push({ name, parent: scope }) - 1;
      byPath.set(each, [scope]);
    }
    return scope;
  };

  const found = findVars(before, signals).map((index, at) => {
    if (index !== -1) {
      return index;
    }
    const [path, range] = splitRange(signals[at]);
    const dot = path.lastIndexOf('.');
    const scope = dot === -1 ? -1 : scopeAt(path.slice(0, dot));
    const name = path.slice(dot + 1);
    const variable = { name, scope, signalId: NOT_IN_RUN, width: widthOf(range) };
    return vars.push({ ...variable, ...(range && { range }) }) - 1;
  });
  modules.forEach(scopeAt);

  const isSame = vars.length === before.vars.length && scopes.length === before.scopes.length;
  const order = { scopeOrder: scopesInFile(before), varOrder: varsInFile(before) };
  return {
    hierarchy: isSame ? before : { ...before, vars, scopes, ...order },
    vars: found,
    scopes: byPath,
  };
}
