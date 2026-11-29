/**
 * Pure diagnostics for `selector` on register arrays (banked arrays): whether the array can be
 * banked, and whether its selector names a read-write field wide enough for `count - 1` in a plain
 * register of the same address block. Modeled on `validateVersionRefs`: path-addressed issues with
 * stable codes, no I/O, usable by the extension host and the webview.
 */
import type {
  NormalizedAddressBlock,
  NormalizedField,
  NormalizedRegister,
} from '../../domain/internal.types';
import { parseSelectorRef } from './selectorRef';

export interface SelectorIssue {
  severity: 'error';
  /**
   * Stable identifier of the rule: `selector.notArray`, `selector.nested`, `selector.malformed`,
   * `selector.register`, `selector.field`, `selector.access`, `selector.width`,
   * `selector.stride`. Together with `path` it identifies the issue.
   */
  code: string;
  /** Path into the normalized memory map, e.g. ['addressBlocks', 0, 'registers', 2]. */
  path: Array<string | number>;
  message: string;
}

type IssuePath = Array<string | number>;

const isArray = (register: NormalizedRegister): boolean => (register.count ?? 1) > 1;
const hasChildren = (register: NormalizedRegister): boolean =>
  (register.registers ?? []).length > 0;

/** Bits a selector field needs so that it can hold `count - 1`. */
export const selectorWidthFor = (count: number): number => Math.max(1, Math.ceil(Math.log2(count)));

const READ_WRITE_ACCESS = new Set(['read-write', 'rw']);

/** Software can write and read the field back (the access a selector field needs). */
const isReadWrite = (field: NormalizedField): boolean =>
  READ_WRITE_ACCESS.has(field.access ?? 'read-write');

/** The field is wide enough to hold the index `count - 1`. */
const holdsIndices = (field: NormalizedField, count: number): boolean => 2 ** field.width >= count;

function findNested(
  registers: readonly NormalizedRegister[],
  name: string
): NormalizedRegister | undefined {
  for (const register of registers) {
    if (register.name === name) {
      return register;
    }
    const nested = findNested(register.registers ?? [], name);
    if (nested) {
      return nested;
    }
  }
  return undefined;
}

/** Why `name` is not a usable selector register of `block`, or null with the register itself. */
function selectorRegister(
  block: NormalizedAddressBlock,
  name: string
): { register: NormalizedRegister } | { problem: string } {
  const direct = block.registers.find((register) => register.name === name);
  if (direct) {
    if (isArray(direct)) {
      return { problem: `is a register array (count ${direct.count})` };
    }
    if (hasChildren(direct)) {
      return { problem: 'is a register group' };
    }
    return { register: direct };
  }
  const nested = block.registers.flatMap((register) =>
    findNested(register.registers ?? [], name) ? [register] : []
  );
  return nested.length > 0
    ? { problem: `is inside the group ${nested[0].name}` }
    : { problem: `does not exist in address block ${block.name}` };
}

/** Bytes of `register` (its width; the block's default width when it declares none), as parse.ts reads them. */
const registerBytes = (register: NormalizedRegister, defaultRegBytes: number): number =>
  register.size > 0 ? Math.max(1, Math.floor(register.size / 8)) : defaultRegBytes;

/**
 * Where the registers inside one element of `array` start (`at`) and how many bytes they have
 * (`bytes`), in-element, counting every instance of an array nested in the element (the way the
 * generator names and places them).
 */
function elementRegisters(
  array: NormalizedRegister,
  defaultRegBytes: number
): Array<{ at: number; bytes: number }> {
  const found: Array<{ at: number; bytes: number }> = [];
  const walk = (register: NormalizedRegister, base: number): void => {
    const start = base + register.offset;
    const count = register.count ?? 1;
    const stride = register.stride ?? registerBytes(register, defaultRegBytes);
    for (let i = 0; i < count; i += 1) {
      const at = start + i * stride;
      if (hasChildren(register)) {
        (register.registers ?? []).forEach((child) => walk(child, at));
      } else {
        found.push({ at, bytes: registerBytes(register, defaultRegBytes) });
      }
    }
  };
  (array.registers ?? []).forEach((child) => walk(child, 0));
  return found;
}

function checkSelectorField(
  block: NormalizedAddressBlock,
  array: NormalizedRegister,
  selector: string,
  path: IssuePath
): SelectorIssue[] {
  const ref = parseSelectorRef(selector);
  if (!ref) {
    return [
      {
        severity: 'error',
        code: 'selector.malformed',
        path,
        message: `Selector '${selector}' is not of the form REGISTER.FIELD; write the register and the field separated by a dot, for example CHANNEL_SEL.INDEX`,
      },
    ];
  }
  const found = selectorRegister(block, ref.register);
  if ('problem' in found) {
    return [
      {
        severity: 'error',
        code: 'selector.register',
        path,
        message: `Selector register ${ref.register} ${found.problem}; name a plain register (not an array, not a group, not inside a group) of the same address block`,
      },
    ];
  }
  const field: NormalizedField | undefined = found.register.fields.find(
    (candidate) => candidate.name === ref.field
  );
  if (!field) {
    return [
      {
        severity: 'error',
        code: 'selector.field',
        path,
        message: `Register ${ref.register} has no field ${ref.field}; add the field or name an existing one in the selector`,
      },
    ];
  }
  const issues: SelectorIssue[] = [];
  if (!isReadWrite(field)) {
    issues.push({
      severity: 'error',
      code: 'selector.access',
      path,
      message: `Selector field ${selector} is ${field.access}; software must be able to write and read it, so set its access to read-write`,
    });
  }
  const count = array.count ?? 1;
  if (!holdsIndices(field, count)) {
    issues.push({
      severity: 'error',
      code: 'selector.width',
      path,
      message: `Selector field ${selector} is ${field.width} bit(s) wide but ${count} instances need at least ${selectorWidthFor(count)}; widen the field or reduce count`,
    });
  }
  return issues;
}

function checkStride(
  block: NormalizedAddressBlock,
  array: NormalizedRegister,
  path: IssuePath
): SelectorIssue[] {
  const defaultRegBytes = Math.max(1, Math.floor(block.defaultRegWidth / 8));
  const stride = array.stride ?? registerBytes(array, defaultRegBytes);
  const beyond = elementRegisters(array, defaultRegBytes).filter(
    (register) => register.at + register.bytes > stride
  );
  if (beyond.length === 0) {
    return [];
  }
  const last = beyond.reduce((a, b) => (b.at + b.bytes > a.at + a.bytes ? b : a));
  return [
    {
      severity: 'error',
      code: 'selector.stride',
      path,
      message: `A register of ${last.bytes} byte(s) at offset ${last.at} inside the element ends at byte ${last.at + last.bytes} and does not fit the window of stride ${stride}; the window holds one instance, so raise stride to at least ${last.at + last.bytes} or move the register`,
    },
  ];
}

function checkRegister(
  block: NormalizedAddressBlock,
  register: NormalizedRegister,
  path: IssuePath,
  insideArray: boolean,
  issues: SelectorIssue[]
): void {
  const selector = register.selector;
  if (selector !== undefined && selector !== '') {
    if (!isArray(register)) {
      issues.push({
        severity: 'error',
        code: 'selector.notArray',
        path,
        message: `Selector is only valid on a register array (count greater than 1); set count on ${register.name} or remove the selector`,
      });
    } else if (insideArray) {
      issues.push({
        severity: 'error',
        code: 'selector.nested',
        path,
        message: `Selector is not valid on ${register.name} because it is inside another register array; move it out of the array or remove the selector`,
      });
    } else {
      issues.push(
        ...checkSelectorField(block, register, selector, path),
        ...checkStride(block, register, path)
      );
    }
  }
  (register.registers ?? []).forEach((child, index) => {
    checkRegister(
      block,
      child,
      [...path, 'registers', index],
      insideArray || isArray(register),
      issues
    );
  });
}

/** Checks every `selector` in `blocks` (rules 1 to 8). */
export function validateSelectors(blocks: readonly NormalizedAddressBlock[]): SelectorIssue[] {
  const issues: SelectorIssue[] = [];
  blocks.forEach((block, blockIndex) => {
    block.registers.forEach((register, registerIndex) => {
      checkRegister(
        block,
        register,
        ['addressBlocks', blockIndex, 'registers', registerIndex],
        false,
        issues
      );
    });
  });
  return issues;
}

/**
 * The `REGISTER.FIELD` values that are valid selectors for an array of `count` instances in
 * `block`: a read-write field wide enough for `count - 1` of a plain register (not an array, not
 * a group) directly in the block. These are the same predicates `validateSelectors` checks.
 */
export function selectorCandidates(block: NormalizedAddressBlock, count: number): string[] {
  return block.registers
    .filter((register) => !isArray(register) && !hasChildren(register))
    .flatMap((register) =>
      register.fields
        .filter((field) => isReadWrite(field) && holdsIndices(field, count))
        .map((field) => `${register.name}.${field.name}`)
    )
    .filter((ref) => parseSelectorRef(ref) !== null);
}

/** True when any register of `blocks`, at any depth, declares a `selector`. */
export function blocksHaveSelector(blocks: readonly NormalizedAddressBlock[]): boolean {
  const has = (register: NormalizedRegister): boolean =>
    (register.selector !== undefined && register.selector !== '') ||
    (register.registers ?? []).some(has);
  return blocks.some((block) => block.registers.some(has));
}
