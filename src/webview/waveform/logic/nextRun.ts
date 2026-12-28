/**
 * Gives the scopes and variables of a new run the indices that they had in the runs before. Rows,
 * selections and the undo history hold these indices, so they stay valid as they are.
 */

import type { WaveHierarchy, WaveVar } from '../../../shared/messages/waveform';

/** The `signalId` of a variable that only an earlier run has. */
export const NOT_IN_RUN = -1;

/** The hierarchy of a run, with the scopes and variables of the runs before. */
export interface RunHierarchy extends WaveHierarchy {
  /**
   * The indices of what the file has, in its order; absent when these are all indices in their
   * own order.
   */
  scopeOrder?: readonly number[];
  varOrder?: readonly number[];
}

/** The indices of the scopes that the file has, in its order. */
export function scopesInFile({ scopes, scopeOrder }: RunHierarchy): readonly number[] {
  return scopeOrder ?? [...scopes.keys()];
}

/** The indices of the variables that the file has, in its order. */
export function varsInFile({ vars, varOrder }: RunHierarchy): readonly number[] {
  return varOrder ?? [...vars.keys()];
}

interface Named {
  name: string;
  range?: string;
}

/** The indices of the items in each scope; those outside any scope come first. */
function byScope<T>(items: readonly T[], scopes: number, scopeOf: (item: T) => number): number[][] {
  const inScope: number[][] = Array.from({ length: scopes + 1 }, () => []);
  items.forEach((item, index) => inScope[scopeOf(item) + 1].push(index));
  return inScope;
}

/**
 * The place in `before` of each of the items of a scope; undefined for a new one. Of several with
 * one name, such as the bits of a split vector, those with the same range belong together, and
 * the others by their order.
 */
function findSame(items: readonly Named[], before: readonly Named[]): (number | undefined)[] {
  const isSame = ({ name, range }: Named, at: number): boolean =>
    name === before[at].name && range === before[at].range;
  if (items.length === before.length && items.every(isSame)) {
    return items.map((_, at) => at);
  }
  const places = new Array<number | undefined>(items.length).fill(undefined);
  const taken = new Set<number>();
  // The name with its range is as in a path, where `a[1]` can also be a name without a range.
  for (const keyOf of [({ name, range = '' }: Named) => name + range, ({ name }: Named) => name]) {
    const open = new Map<string, number[]>();
    // Backward, so that `pop` gives the first one.
    for (let at = before.length - 1; at >= 0; at--) {
      if (!taken.has(at)) {
        const key = keyOf(before[at]);
        const same = open.get(key);
        if (same) {
          same.push(at);
        } else {
          open.set(key, [at]);
        }
      }
    }
    items.forEach((item, at) => {
      const place = places[at] ?? open.get(keyOf(item))?.pop();
      if (place !== undefined) {
        places[at] = place;
        taken.add(place);
      }
    });
  }
  return places;
}

const isInOwnOrder = (order: readonly number[], count: number): boolean =>
  order.length === count && order.every((index, at) => index === at);

/**
 * The hierarchy of the file with the indices of the run before. Scopes and variables with the same
 * full path are the same. New ones follow the others, and those that are gone stay.
 */
export function nextHierarchy(before: RunHierarchy, file: WaveHierarchy): RunHierarchy {
  const scopes = [...before.scopes];
  // Those that nothing of the file takes stay empty at first.
  const vars = new Array<WaveVar>(before.vars.length);
  const scopeOrder: number[] = [];
  const varOrder: number[] = [];
  const knownScopes = byScope(before.scopes, before.scopes.length, ({ parent }) => parent);
  const knownVars = byScope(before.vars, before.scopes.length, ({ scope }) => scope);
  const fileScopes = byScope(file.scopes, file.scopes.length, ({ parent }) => parent);
  const fileVars = byScope(file.vars, file.scopes.length, ({ scope }) => scope);

  const placesOf = (found: number[], items: Named[], known: number[] = [], old: Named[]) =>
    findSame(
      found.map((index) => items[index]),
      known.map((index) => old[index])
    ).map((place) => (place === undefined ? undefined : known[place]));

  // A parent precedes its children, so it has its index before they are looked at.
  for (let at = -1; at < file.scopes.length; at++) {
    const scope = at === -1 ? -1 : scopeOrder[at];
    const inScope = fileScopes[at + 1];
    placesOf(inScope, file.scopes, knownScopes[scope + 1], before.scopes).forEach((same, i) => {
      const { name } = file.scopes[inScope[i]];
      scopeOrder[inScope[i]] = same ?? scopes.push({ name, parent: scope }) - 1;
    });
    const varsInScope = fileVars[at + 1];
    placesOf(varsInScope, file.vars, knownVars[scope + 1], before.vars).forEach((same, i) => {
      const variable = file.vars[varsInScope[i]];
      const index = same ?? vars.length;
      vars[index] = scope === variable.scope ? variable : { ...variable, scope };
      varOrder[varsInScope[i]] = index;
    });
  }

  before.vars.forEach((variable, index) => {
    vars[index] ??= { ...variable, signalId: NOT_IN_RUN };
  });
  return {
    scopes,
    vars,
    enums: file.enums,
    ...(!isInOwnOrder(scopeOrder, scopes.length) && { scopeOrder }),
    ...(!isInOwnOrder(varOrder, vars.length) && { varOrder }),
  };
}
