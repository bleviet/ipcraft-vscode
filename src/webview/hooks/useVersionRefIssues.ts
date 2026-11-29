import { useMemo } from 'react';
import type { NormalizedMemoryMap } from '../../domain/internal.types';
import { normalizeMemoryMap } from '../../domain/parse';
import { IP_CORE_FORMAT_VERSIONS, type IpCoreFormatVersion } from '../../shared/ipCoreFormat';
import { isVersionedMap } from '../../shared/versioning/planRelease';
import {
  validateVersionRefs,
  type VersionRefIssue,
} from '../../shared/versioning/validateVersionRefs';
import type { VersionContext } from '../../shared/versioning/versionContext';
import { validateSelectors } from '../../shared/registerSelector';

const VERSIONING_FORMAT: IpCoreFormatVersion = '1.3';

/** The `$version` diagnostics that belong to one register: its own and those of its fields. */
export interface RegisterVersionIssues {
  register: VersionRefIssue[];
  /** Keyed by the field's index in the register. */
  fields: Map<number, VersionRefIssue[]>;
}

export interface IndexedVersionRefIssues {
  /** Issues on the memory map itself (path `[]`, e.g. a missing version register). */
  root: VersionRefIssue[];
  /** Keyed by the identity of the normalized register object in the map. */
  registers: Map<object, RegisterVersionIssues>;
}

/** Normalizes raw history snapshot blocks with the same normalizer the editor parses documents with. */
const parseSnapshot = (blocks: unknown[]) =>
  normalizeMemoryMap({ addressBlocks: blocks }).addressBlocks;

/**
 * Diagnostics for every `$version` reference in `map`, followed by those of every register array
 * `selector` (same path-addressed shape, so one pipeline carries both; the selector rules do not
 * depend on the version context). The scheme-dependent rules run only when the owning core's
 * scheme is resolved.
 */
export function computeVersionRefIssues(
  map: NormalizedMemoryMap,
  context: VersionContext
): VersionRefIssue[] {
  const issues: VersionRefIssue[] = [];
  if (
    context.status === 'resolved' &&
    context.apiVersion !== undefined &&
    isVersionedMap(map) &&
    IP_CORE_FORMAT_VERSIONS.indexOf(context.apiVersion as IpCoreFormatVersion) >= 0 &&
    IP_CORE_FORMAT_VERSIONS.indexOf(context.apiVersion as IpCoreFormatVersion) <
      IP_CORE_FORMAT_VERSIONS.indexOf(VERSIONING_FORMAT)
  ) {
    issues.push({
      severity: 'error',
      code: 'versionRef.formatVersion',
      path: [],
      message: `${context.ipCorePath ?? 'The owning .ip.yml'} declares apiVersion '${context.apiVersion}'; $version references and versionHistory need apiVersion '${VERSIONING_FORMAT}' (run "Migrate .ip.yml / .mm.yml to Latest Format" or ipcraft migrate)`,
    });
  }
  const scheme = context.status === 'resolved' ? (context.versionScheme ?? null) : null;
  issues.push(
    ...validateVersionRefs(
      map.addressBlocks,
      scheme,
      map.versionHistory ? { value: map.versionHistory, parseSnapshot } : undefined
    ),
    ...validateSelectors(map.addressBlocks)
  );
  return issues;
}

/**
 * Attaches each issue to the register object its path names (or to the root for path `[]`). A path
 * ending in `fields/<n>` belongs to field `n` of the register before it.
 */
export function indexVersionRefIssues(
  map: NormalizedMemoryMap,
  issues: readonly VersionRefIssue[]
): IndexedVersionRefIssues {
  const root: VersionRefIssue[] = [];
  const registers = new Map<object, RegisterVersionIssues>();

  for (const issue of issues) {
    if (issue.path.length === 0) {
      root.push(issue);
      continue;
    }
    const last = issue.path[issue.path.length - 1];
    const fieldIndex =
      issue.path[issue.path.length - 2] === 'fields' && typeof last === 'number' ? last : null;
    const ownerPath = fieldIndex === null ? issue.path : issue.path.slice(0, -2);

    let node: unknown = map;
    for (const segment of ownerPath) {
      node = (node as Record<string | number, unknown> | undefined)?.[segment];
    }
    if (typeof node !== 'object' || node === null) {
      continue;
    }

    const entry: RegisterVersionIssues = registers.get(node) ?? { register: [], fields: new Map() };
    registers.set(node, entry);
    if (fieldIndex !== null) {
      entry.fields.set(fieldIndex, [...(entry.fields.get(fieldIndex) ?? []), issue]);
    } else {
      entry.register.push(issue);
    }
  }
  return { root, registers };
}

/** The `$version` diagnostics of a memory map under the given version context. */
export function useVersionRefIssues(
  map: NormalizedMemoryMap | null,
  context: VersionContext
): IndexedVersionRefIssues {
  return useMemo(
    () =>
      map
        ? indexVersionRefIssues(map, computeVersionRefIssues(map, context))
        : { root: [], registers: new Map() },
    [map, context]
  );
}
