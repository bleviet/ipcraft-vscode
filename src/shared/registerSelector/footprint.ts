/**
 * The address footprint of a register array: the single place that knows a banked array (one with
 * a `selector`) occupies one stride window, and a direct array one window per instance. Layout,
 * offset assignment, block sizing and the HDL generator all ask here.
 */

/** The parts of a register that decide its footprint (a `NormalizedRegister` fits). */
export interface ArrayShape {
  count?: number;
  stride?: number;
  selector?: string | null;
}

/** True for a register array (`count > 1`) whose instance a selector field chooses. */
export function isBankedArray(register: ArrayShape): boolean {
  return (
    (register.count ?? 1) > 1 && typeof register.selector === 'string' && register.selector !== ''
  );
}

/** How many address windows the register occupies: 1 for a banked array, else `count`. */
export function addressInstances(register: ArrayShape): number {
  return isBankedArray(register) ? 1 : (register.count ?? 1);
}

/**
 * Bytes the register occupies after its offset: `addressInstances * stride`. `fallbackStride` is
 * the stride of a register without one (the register width in bytes).
 */
export function arrayFootprint(register: ArrayShape, fallbackStride: number): number {
  return addressInstances(register) * (register.stride ?? fallbackStride);
}

/**
 * Where instance `index` of the array starts, relative to the array's own offset: 0 for a banked
 * array (every instance answers at the one window), else `index * stride`.
 */
export function instanceOffset(
  register: ArrayShape,
  index: number,
  fallbackStride: number
): number {
  return isBankedArray(register) ? 0 : index * (register.stride ?? fallbackStride);
}
