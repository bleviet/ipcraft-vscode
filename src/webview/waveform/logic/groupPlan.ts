/** Plans which groups the variables of a request belong to: module, bus interface and channel. */

import type { LayoutOrigin } from '../../../shared/waveLayout';
import { findInterfaces, type BusInterface } from './busInterfaces';
import type { RunHierarchy } from './nextRun';
import type { GroupOrigin } from './rowEntries';
import { uniqueScopeNames } from './scopeNames';
import { scopePath, type SignalTree } from './signalTree';

/** The requested variables of a module, an interface or a channel. */
export interface PlannedGroup {
  /** Null for the variables outside any scope, which get no group. */
  origin: GroupOrigin | null;
  /** All variables of the request in here, also those of the inner groups. */
  count: number;
  /** The variables that belong to none of the inner groups. */
  varIndices: number[];
  inner: PlannedGroup[];
}

export interface AddRequest {
  /** In the order of the signal tree. */
  varIndices: readonly number[];
  groups: readonly PlannedGroup[];
  /**
   * The places of the variables in the file, by index; none for those that it does not have.
   * Absent when the indices are in the order of the file.
   */
  places?: readonly (number | undefined)[];
}

interface ScopePlan {
  origin: GroupOrigin | null;
  /** The interface and the channel of the variables that have one, outermost first. */
  innerOrigins: ReadonlyMap<number, readonly GroupOrigin[]>;
}

/** The bus interfaces by scope; a scope without one is left out. */
export type ScopeInterfaces = ReadonlyMap<number, readonly BusInterface[]>;

/** Finds the interfaces of every scope. Their indices are those into the variables of the scope. */
export function findScopeInterfaces({ hierarchy, vars }: SignalTree): ScopeInterfaces {
  const found = new Map<number, readonly BusInterface[]>();
  hierarchy.scopes.forEach((_, scope) => {
    const interfaces = findInterfaces(vars[scope].map((index) => hierarchy.vars[index].name));
    if (interfaces.length > 0) {
      found.set(scope, interfaces);
    }
  });
  return found;
}

/** The origin of a group for a scope, or for an interface or a channel of it. */
export function groupOrigin(
  scope: number,
  layout: LayoutOrigin,
  name: string,
  rank: number
): GroupOrigin {
  const { module, interface: busInterface, channel = '' } = layout;
  return busInterface === undefined
    ? { key: `${scope}`, name, scope, scopePath: module, rank, layout }
    : { key: `${scope} ${busInterface} ${channel}`, name, scope, scopePath: null, rank, layout };
}

function planScope(
  tree: SignalTree,
  scope: number,
  name: string,
  interfaces: readonly BusInterface[]
): ScopePlan {
  const { hierarchy } = tree;
  const innerOrigins = new Map<number, GroupOrigin[]>();
  const vars = tree.vars[scope];
  const module = scopePath(hierarchy, scope);
  for (const { key, name: interfaceName, channels } of interfaces) {
    /** Without a channel for the interface itself. */
    const originOf = (label: string, member: number, channel?: string): GroupOrigin => {
      const layout = { module, interface: key, ...(channel !== undefined && { channel }) };
      return groupOrigin(scope, layout, label, vars[member]);
    };
    // The group of the module stands for its only interface.
    const outer = interfaces.length > 1 ? [originOf(interfaceName, channels[0].members[0])] : [];
    for (const { name: channelName, members } of channels) {
      const origins =
        channelName === null ? outer : [...outer, originOf(channelName, members[0], channelName)];
      members.forEach((member) => innerOrigins.set(vars[member], origins));
    }
  }
  return { origin: groupOrigin(scope, { module }, name, vars[0]), innerOrigins };
}

function placesOf({ varOrder }: RunHierarchy): AddRequest['places'] {
  const places: (number | undefined)[] = [];
  varOrder?.forEach((index, place) => (places[index] = place));
  return varOrder && places;
}

/** Plans requests for a file. The groups of its scopes depend on the file only, so they are kept. */
export function createGroupPlanner(
  tree: SignalTree,
  interfaces: ScopeInterfaces
): (varIndices: readonly number[]) => AddRequest {
  const plans = new Map<number, ScopePlan>([[-1, { origin: null, innerOrigins: new Map() }]]);
  uniqueScopeNames(tree.hierarchy).forEach((name, scope) => {
    plans.set(scope, planScope(tree, scope, name, interfaces.get(scope) ?? []));
  });

  const places = placesOf(tree.hierarchy);

  return (varIndices) => {
    const groups: PlannedGroup[] = [];
    const byOrigin = new Map<GroupOrigin | null, PlannedGroup>();
    /** The group of an origin, which it adds to `siblings` on the first call. */
    const groupOf = (origin: GroupOrigin | null, siblings: PlannedGroup[]): PlannedGroup => {
      let group = byOrigin.get(origin);
      if (!group) {
        group = { origin, count: 0, varIndices: [], inner: [] };
        byOrigin.set(origin, group);
        siblings.push(group);
      }
      return group;
    };
    // The variables of a scope follow each other, so most need no look at their scope again.
    let scope: number | undefined;
    let module: PlannedGroup | undefined;
    let innerOrigins: ScopePlan['innerOrigins'] = new Map();
    for (const varIndex of varIndices) {
      const { scope: next } = tree.hierarchy.vars[varIndex];
      if (!module || next !== scope) {
        const plan = plans.get(next)!;
        scope = next;
        module = groupOf(plan.origin, groups);
        ({ innerOrigins } = plan);
      }
      let group = module;
      group.count++;
      for (const origin of innerOrigins.get(varIndex) ?? []) {
        group = groupOf(origin, group.inner);
        group.count++;
      }
      group.varIndices.push(varIndex);
    }
    return { varIndices, groups, places };
  };
}
