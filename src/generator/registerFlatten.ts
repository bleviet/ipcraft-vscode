import type { NormalizedMemoryMap, NormalizedRegister } from '../domain/internal.types';
import { addressInstances, isBankedArray } from '../shared/registerSelector/footprint';

/** One register as the templates see it: the flat `registers` entries of the template context. */
export type FlatRegister = Record<string, unknown>;

const SW_WRITE_ACCESSES = new Set([
  'read-write',
  'write-only',
  'rw',
  'wo',
  'read-write-1-to-clear',
  'write-1-to-clear',
  'read-write-self-clearing',
  'write-self-clearing',
]);
const UNIFORM_PRESERVED_ACCESSES = new Set([
  'write-self-clearing',
  'read-write-self-clearing',
  'write-1-to-clear',
  'read-write-1-to-clear',
]);
const W1C_CLASS_ACCESSES = new Set(['write-1-to-clear', 'read-write-1-to-clear']);
const SC_CLASS_ACCESSES = new Set(['write-self-clearing', 'read-write-self-clearing']);
const HW_READ_ONLY_ACCESSES = new Set(['read-only', 'ro']);
const SW_READ_ACCESSES = new Set([
  'read-write',
  'rw',
  'read-only',
  'ro',
  'read-write-1-to-clear',
  'read-write-self-clearing',
]);

export function deriveRegisterAccess(fieldAccesses: string[], explicitAccess?: string): string {
  // Field accesses win; register-level access applies only to field-less registers.
  if (fieldAccesses.length === 0) {
    return explicitAccess ?? 'read-write';
  }
  if (fieldAccesses.every((a) => HW_READ_ONLY_ACCESSES.has(a))) {
    return 'read-only';
  }
  // Preserve a uniform SC/W1C field access so templates and docs can
  // distinguish those registers from plain write-only / read-write ones.
  if (
    UNIFORM_PRESERVED_ACCESSES.has(fieldAccesses[0]) &&
    fieldAccesses.every((a) => a === fieldAccesses[0])
  ) {
    return fieldAccesses[0];
  }
  // Read-only fields mixed with only W1C (or only SC) fields keep that class.
  const isClassOrReadOnly = (classSet: Set<string>) =>
    fieldAccesses.every((a) => classSet.has(a) || HW_READ_ONLY_ACCESSES.has(a));
  if (isClassOrReadOnly(W1C_CLASS_ACCESSES)) {
    return 'read-write-1-to-clear';
  }
  if (isClassOrReadOnly(SC_CLASS_ACCESSES)) {
    return 'read-write-self-clearing';
  }
  const hasSwWrite = fieldAccesses.some((a) => SW_WRITE_ACCESSES.has(a));
  const hasSwRead = fieldAccesses.some((a) => SW_READ_ACCESSES.has(a));
  if (hasSwWrite && hasSwRead) {
    return 'read-write';
  }
  if (hasSwWrite) {
    return 'write-only';
  }
  return 'read-only';
}

/** A register that is neither a group nor an array, as a flat register at `currentOffset`. */
export function projectLeafRegister(
  reg: NormalizedRegister,
  currentOffset: number,
  prefix: string
): FlatRegister {
  const fields = (reg.fields ?? []).map((field) => {
    const access = field.access ?? 'read-write';
    const resetValue =
      reg.resetValue !== 0
        ? Math.floor(reg.resetValue / 2 ** field.offset) % 2 ** field.width
        : field.resetValue;

    return {
      name: field.name,
      offset: field.offset,
      width: field.width,
      access: access.toLowerCase(),
      reset_value: resetValue,
      description: field.description ?? '',
      monitorChangeOf: field.monitorChangeOf ?? null,
      is_constant: Boolean(field.versionRef),
      version_ref: field.versionRef ?? null,
    };
  });

  const regAccess = deriveRegisterAccess(
    fields.map((f) => f.access),
    reg.access
  );
  return {
    name: `${prefix}${String(reg.name ?? 'REG')}`,
    offset: currentOffset,
    access: regAccess,
    description: reg.description ?? '',
    reset_value: reg.resetValue,
    is_constant:
      Boolean(reg.versionRef) || (fields.length > 0 && fields.every((f) => f.is_constant)),
    version_ref: reg.versionRef ?? null,
    fields,
  };
}

/**
 * Flattens one register and everything it contains into flat registers named after their path:
 * a group contributes `<NAME>_` (`<NAME>_<i>_` per instance of an array), a flat array
 * `<NAME>_<i>`. A banked array (with a `selector`) has one address window, so its registers appear
 * once, at the window, named without an instance index. `baseOffset` is the byte address its
 * parent starts at; the result is in walk order, not sorted.
 */
export function flattenRegister(
  reg: NormalizedRegister,
  baseOffset: number,
  prefix: string
): FlatRegister[] {
  const currentOffset = baseOffset + reg.offset;
  const regName = reg.name ?? 'REG';

  if (reg.registers && reg.registers.length > 0) {
    const count = reg.count ?? 1;
    const stride = reg.stride ?? 0;
    const indexed = count > 1 && !isBankedArray(reg);
    const flat: FlatRegister[] = [];
    for (let i = 0; i < addressInstances(reg); i += 1) {
      const instanceOffset = currentOffset + i * stride;
      const instancePrefix = indexed
        ? `${prefix}${String(regName)}_${i}_`
        : `${prefix}${String(regName)}_`;
      reg.registers.forEach((child) => {
        flat.push(...flattenRegister(child, instanceOffset, instancePrefix));
      });
    }
    return flat;
  }

  // Flat register array (count > 1 without child registers): replicate the
  // register as <NAME>_<i> instances, mirroring the group-array expansion.
  const flatCount = reg.count ?? 1;
  if (flatCount > 1 && !isBankedArray(reg)) {
    const stride = reg.stride ?? 4;
    const flat: FlatRegister[] = [];
    for (let i = 0; i < flatCount; i += 1) {
      flat.push(
        projectLeafRegister(
          { ...reg, name: `${String(regName)}_${i}` },
          currentOffset + i * stride,
          prefix
        )
      );
    }
    return flat;
  }

  return [projectLeafRegister(reg, currentOffset, prefix)];
}

/** Every register of every address block of `maps`, flattened and sorted by byte address. */
export function flattenMemoryMaps(maps: readonly NormalizedMemoryMap[]): FlatRegister[] {
  const registers: FlatRegister[] = [];
  maps.forEach((map) => {
    (map.addressBlocks ?? []).forEach((block) => {
      (block.registers ?? []).forEach((reg) => {
        registers.push(...flattenRegister(reg, block.baseAddress, ''));
      });
    });
  });
  return registers.sort((a, b) => (a.offset as number) - (b.offset as number));
}
