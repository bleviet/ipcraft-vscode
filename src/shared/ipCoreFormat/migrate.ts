import * as yaml from 'yaml';
import { collectHexSpellings, serializeEdit } from '../../yamledit';
import {
  applyYamlMutation,
  canonicalizeParsedIpCore,
  danglingMemoryMapRefMutations,
  dottedBusTypeMutations,
} from '../busContracts/ipCoreCanonicalize';
import type { NormalizedBusLibrary } from '../busContracts/types';
import { renameLegacyKeys } from './legacyKeys';
import {
  IP_CORE_FORMAT_VERSION,
  IP_CORE_FORMAT_VERSIONS,
  readIpCoreFormatVersion,
  type IpCoreFormatVersion,
} from './version';

interface StepResult {
  text: string;
  mutationCount: number;
}

interface MigrationStep {
  from: IpCoreFormatVersion;
  to: IpCoreFormatVersion;
  migrate(text: string, parsed: Record<string, unknown>, library: NormalizedBusLibrary): StepResult;
}

/** Ordered chain; each step upgrades a file from `from` to the next version `to`. */
const MIGRATION_STEPS: readonly MigrationStep[] = [
  {
    // 1.1 introduced bus interface contracts (e.g. Avalon-MM `*_n` ports become polarity overrides).
    from: '1.0',
    to: '1.1',
    migrate(text, parsed, library) {
      const { mutations } = canonicalizeParsedIpCore(parsed, library);
      return {
        text: mutations.reduce(applyYamlMutation, text),
        mutationCount: mutations.length,
      };
    },
  },
  {
    // 1.2 adds optional port field metadata; existing content is unchanged.
    from: '1.1',
    to: '1.2',
    migrate: (text) => ({ text, mutationCount: 0 }),
  },
  {
    // 1.3 adds vlnv.versionScheme, $version references, versionHistory and the optional
    // packetFormatRef on streaming bus interfaces. All are additive, so nothing in the file changes
    // beyond the apiVersion stamp; vlnv.version is never rewritten.
    from: '1.2',
    to: '1.3',
    migrate: (text) => ({ text, mutationCount: 0 }),
  },
  {
    // 1.4 adds the optional `selector` on register arrays (banked arrays). Existing content is
    // unchanged.
    from: '1.3',
    to: '1.4',
    migrate: (text) => ({ text, mutationCount: 0 }),
  },
];

/**
 * Set `apiVersion`: edited in place when declared, otherwise inserted right after `vlnv`
 * (at the top without one), single-quoted. Other formatting and comments are untouched.
 */
function stampApiVersion(text: string): string {
  const doc: yaml.Document = yaml.parseDocument(text);
  const root = doc.contents;
  const hexFix = collectHexSpellings(doc);
  const serialize = (): string => serializeEdit(text, doc, hexFix);
  if (!yaml.isMap(root)) {
    throw new Error('Invalid YAML: must be an object');
  }
  const existing = root.get('apiVersion', true);
  if (yaml.isScalar(existing)) {
    existing.value = IP_CORE_FORMAT_VERSION;
    return serialize();
  }
  const version = new yaml.Scalar(IP_CORE_FORMAT_VERSION);
  version.type = 'QUOTE_SINGLE';
  const vlnvIndex = root.items.findIndex(
    (pair) => yaml.isScalar(pair.key) && pair.key.value === 'vlnv'
  );
  root.items.splice(vlnvIndex + 1, 0, doc.createPair('apiVersion', version));
  return serialize();
}

export interface IpCoreMigrationResult {
  text: string;
  changed: boolean;
  fromVersion: IpCoreFormatVersion;
  toVersion: IpCoreFormatVersion;
  /**
   * Legacy keys renamed, dotted bus types rewritten and a dangling memory map ref repaired (at any version) and content changes made by
   * the steps, plus one for stamping `apiVersion`.
   */
  mutationCount: number;
}

/**
 * Whether a file declared at `version` has migration steps left to run. Pure; lets callers
 * (the editor) decide without parsing twice.
 */
export function isBehindLatestFormat(version: IpCoreFormatVersion): boolean {
  return version !== IP_CORE_FORMAT_VERSION;
}

/**
 * Upgrade the whole document to the latest format version in one format-preserving pass:
 * rename legacy snake_case keys, rewrite dotted bus types (`ipcraft.busif.axi4_lite.1.0`) to
 * their canonical colon VLNV, run the steps from the file's version, then set `apiVersion`.
 * The renames and rewrites apply at any version, so a file already at the latest version only
 * gets those; a newer or unknown version throws. When `memoryMapNames` is given, a single
 * dangling `memoryMapRef` is repointed at the only defined map (omitted names skip the repair).
 */
export function migrateIpCoreYaml(
  text: string,
  library: NormalizedBusLibrary,
  memoryMapNames?: readonly string[]
): IpCoreMigrationResult {
  const original = yaml.parse(text) as unknown;
  if (!original || typeof original !== 'object' || Array.isArray(original)) {
    throw new Error('Invalid YAML: must be an object');
  }

  // Rename first so the version steps (and the version read) see canonical camelCase.
  const renamed = renameLegacyKeys(text, 'ipCore');
  let normalizedText = renamed.text;
  let normalized = renamed.renamedCount > 0 ? (yaml.parse(normalizedText) as unknown) : original;
  const dotted = dottedBusTypeMutations(normalized as Record<string, unknown>, library);
  if (dotted.length > 0) {
    normalizedText = dotted.reduce(applyYamlMutation, normalizedText);
    normalized = yaml.parse(normalizedText) as unknown;
  }
  const repair = memoryMapNames
    ? danglingMemoryMapRefMutations(normalized as Record<string, unknown>, library, memoryMapNames)
    : [];
  if (repair.length > 0) {
    normalizedText = repair.reduce(applyYamlMutation, normalizedText);
    normalized = yaml.parse(normalizedText) as unknown;
  }
  const normalizedCount = renamed.renamedCount + dotted.length + repair.length;

  const read = readIpCoreFormatVersion(normalized as Record<string, unknown>);
  if (!read.ok) {
    throw new Error(read.message);
  }
  const fromVersion = read.version;
  if (!isBehindLatestFormat(fromVersion)) {
    return {
      text: normalizedText,
      changed: normalizedCount > 0,
      fromVersion,
      toVersion: fromVersion,
      mutationCount: normalizedCount,
    };
  }

  let migrated = normalizedText;
  let mutationCount = normalizedCount;
  let data = normalized as Record<string, unknown>;
  for (const step of MIGRATION_STEPS.slice(IP_CORE_FORMAT_VERSIONS.indexOf(fromVersion))) {
    const result = step.migrate(migrated, data, library);
    migrated = result.text;
    mutationCount += result.mutationCount;
    data = yaml.parse(migrated) as Record<string, unknown>;
  }
  migrated = stampApiVersion(migrated);
  return {
    text: migrated,
    changed: true,
    fromVersion,
    toVersion: IP_CORE_FORMAT_VERSION,
    mutationCount: mutationCount + 1,
  };
}

export interface MemoryMapMigrationResult {
  text: string;
  changed: boolean;
  /** Legacy keys renamed (or dropped because the canonical key already existed). */
  mutationCount: number;
}

/** Convert a `.mm.yml` file's legacy snake_case keys to camelCase. Memory maps have no `apiVersion`. */
export function migrateMemoryMapYaml(text: string): MemoryMapMigrationResult {
  const { text: migrated, renamedCount } = renameLegacyKeys(text, 'memoryMap');
  return { text: migrated, changed: renamedCount > 0, mutationCount: renamedCount };
}
