/**
 * Shared editor types for the webview — runtime shapes and callback signatures.
 *
 * These types describe the **live objects** that the webview builds and passes
 * through its component tree, which are richer than (but compatible with) the
 * auto-generated schema types in `memoryMap.d.ts` and `ipCore.d.ts`.
 */

import type { YamlPath } from '../services/YamlPathResolver';
import type { VersionRef } from '../../shared/versioning/versionScheme';

/** Re-export canonical YamlPath for convenience. */
export type { YamlPath };

/**
 * Callback signature for committing a YAML path + value change.
 * Used consistently across all editor components and hooks so that the
 * signature is defined in one place and never diverges.
 *
 * @example
 * const handleUpdate: YamlUpdateHandler = (path, value) => { ... };
 */
export type YamlUpdateHandler = (path: YamlPath, value: unknown) => void;

/**
 * Minimum shape for a bit field during layout / repacking operations.
 *
 * Looser than the generated `BitFieldDef` so that the algorithms can operate
 * on the enriched runtime objects the webview builds.
 */
export interface BitFieldRecord {
  name?: string;
  bits?: string | null;
  offset?: number | null;
  width?: number | null;
  access?: string | null;
  resetValue?: number | null;
  /** `$version` token in place of a number (`resetValue` is 0 then). */
  versionRef?: VersionRef | null;
  description?: string | null;
  [key: string]: unknown;
}

/**
 * Minimum shape for a register (regular or array-element) during repacking
 * operations.
 */
export interface RegisterRecord {
  name?: string;
  /** Byte offset inside an address block. */
  offset?: number | null;
  /** Present on register-array nodes. */
  __kind?: string;
  count?: number;
  stride?: number;
  /** `REGISTER.FIELD` that banks a register array. */
  selector?: string | null;
  registers?: RegisterRecord[];
  [key: string]: unknown;
}

/**
 * Minimum shape for an address block during repacking operations.
 */
export interface AddressBlockRecord {
  name?: string;
  baseAddress?: number;
  range?: number | string | null;
  registers?: RegisterRecord[];
  [key: string]: unknown;
}
