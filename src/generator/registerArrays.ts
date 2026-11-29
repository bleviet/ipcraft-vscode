import type {
  NormalizedAddressBlock,
  NormalizedMemoryMap,
  NormalizedRegister,
} from '../domain/internal.types';
import { arrayFootprint, isBankedArray } from '../shared/registerSelector/footprint';
import { parseSelectorRef } from '../shared/registerSelector/selectorRef';
import { flattenRegister, projectLeafRegister } from './registerFlatten';
import type { FlatRegister } from './registerFlatten';
import type { RegisterArrayStyle } from './types';

/** The field that selects the instance of a banked array, as the HDL names it. */
export interface ArraySelector {
  /** Name of the (plain) selector register. */
  register: string;
  /** Name of the selector field in that register. */
  field: string;
  /** Width of the selector field in bits (1: a single bit, else a vector). */
  width: number;
}

/**
 * A register array rendered with array types: `count` instances. A direct array has instances
 * `stride` bytes apart, instance 0 at `offset`; a banked array (`selector` set) has one window of
 * `stride` bytes at `offset` and its selector field chooses the instance.
 */
export interface RegisterArray {
  /** Prefixed array name, the part the flat register names are built from before `_<i>`. */
  name: string;
  count: number;
  stride: number;
  /** Absolute byte address of instance 0. */
  offset: number;
  /** `group`: an array of registers with child registers; `flat`: one register repeated. */
  kind: 'group' | 'flat';
  /** The selector of a banked array; null for a direct array. */
  selector: ArraySelector | null;
}

/** Marks a type register as the element register of an array. */
export interface RegisterArrayRef {
  name: string;
  /** Name of the element register inside the array element; empty for a flat array. */
  member: string;
  count: number;
  stride: number;
  /** Absolute byte address of instance 0 of the array (not of this element register). */
  offset: number;
  selector: ArraySelector | null;
}

/** A banked array the HDL cannot describe with array types; it has no flat fallback. */
export interface BankedArrayProblem {
  /** Name of the memory map and the path to the array in it. */
  map: string;
  path: Array<string | number>;
  /** Prefixed name of the array. */
  array: string;
  /** What stops it, one reason per failed condition. */
  reasons: string[];
}

export interface RegisterArrayModel {
  /** The arrays rendered with array types (see `buildRegisterArrayModel`). */
  arrays: RegisterArray[];
  /**
   * The registers as the built-in HDL templates render them, sorted by address: every register
   * that is not in an array rendered with array types, and one register (carrying `array`) per
   * element register of each array that is, instead of one per instance.
   */
  typeRegisters: FlatRegister[];
  /** Banked arrays that cannot be rendered; generation must fail on them. */
  bankedProblems: BankedArrayProblem[];
}

/** What the walk found: a scalar register, or a register array with both of its shapes. */
interface Unit {
  /**
   * The registers as the flat style names them, instance by instance (once, at the window, for a
   * banked array).
   */
  unrolled: FlatRegister[];
  /** Set for an array rendered with array types: its description and its type registers. */
  array?: {
    info: RegisterArray;
    typeRegisters: FlatRegister[];
    /** True for a banked array (it declares a `selector`). */
    banked: boolean;
    /** Bytes the array occupies after its offset (`arrayFootprint` of the register). */
    footprint: number;
    /** Name of the memory map and the path of the array in it, for reporting. */
    map: string;
    path: Array<string | number>;
  };
}

/**
 * Suffixes the generated HDL appends to a register name (event-pulse, event-clear and value
 * records, array types, and the signals and constants derived from an array name). Two names
 * clash when they are equal or differ by one of these.
 */
const DERIVED_SUFFIXES = [
  '_pulse',
  '_clear',
  '_val',
  '_array',
  '_pulse_array',
  '_clear_array',
  '_val_array',
  '_d',
  '_q',
];

/** `name` and every name that clashes with it: itself, its derived names, and what it derives from. */
function clashingNames(name: string): string[] {
  return [
    name,
    ...DERIVED_SUFFIXES.map((suffix) => name + suffix),
    ...DERIVED_SUFFIXES.filter((suffix) => name.endsWith(suffix)).map((suffix) =>
      name.slice(0, -suffix.length)
    ),
  ];
}

const lowerNames = (registers: readonly FlatRegister[]): string[] =>
  registers.map((r) => String(r.name).toLowerCase());

/** The names `unit` makes the HDL declare when it is not indexed (a scalar, or an unrolled array). */
const unrolledNames = (unit: Unit): string[] => lowerNames(unit.unrolled);

/** The names the indexed shape of an array declares: the array, and its element registers. */
function indexedNames(
  array: NonNullable<Unit['array']>,
  identify: (name: string) => string
): string[] {
  return [
    array.info.name.toLowerCase(),
    identify(array.info.name).toLowerCase(),
    ...lowerNames(array.typeRegisters),
  ];
}

/** What every check needs of all units, built once so the checks stay linear in the registers. */
interface UnitIndex {
  /** Names a unit declares in either of its shapes, to the units that declare them. */
  declaredBy: Map<string, Unit[]>;
  /** Every register address of every unit, ascending. */
  addresses: Array<{ address: number; unit: Unit }>;
}

function buildUnitIndex(units: readonly Unit[], identify: (name: string) => string): UnitIndex {
  const declaredBy = new Map<string, Unit[]>();
  const addresses: UnitIndex['addresses'] = [];
  for (const unit of units) {
    const names = [
      ...unrolledNames(unit),
      ...(unit.array ? indexedNames(unit.array, identify) : []),
    ];
    for (const name of names) {
      const declaring = declaredBy.get(name);
      if (declaring) {
        declaring.push(unit);
      } else {
        declaredBy.set(name, [unit]);
      }
    }
    for (const register of unit.unrolled) {
      addresses.push({ address: register.offset as number, unit });
    }
  }
  addresses.sort((a, b) => a.address - b.address);
  return { declaredBy, addresses };
}

/** Whether another unit than `unit` declares `name` or a name that clashes with it. */
const clashesWithOtherUnit = (name: string, unit: Unit, index: UnitIndex): boolean =>
  clashingNames(name).some((clash) => index.declaredBy.get(clash)?.some((u) => u !== unit));

/** Condition 1: every element register starts inside its element, so instances cannot overlap. */
const elementRegistersFitStride = (array: NonNullable<Unit['array']>): boolean =>
  array.typeRegisters.every((r) => {
    const inElement = (r.offset as number) - array.info.offset;
    return inElement >= 0 && inElement < array.info.stride;
  });

/**
 * Condition 2: no register outside the array has an address inside the span of the array: all
 * its instances, or the one window of a banked array.
 */
function spanIsExclusive(unit: Unit, index: UnitIndex): boolean {
  const { info, footprint } = unit.array!;
  const offset = info.offset;
  const end = offset + footprint;
  let low = 0;
  let high = index.addresses.length;
  while (low < high) {
    const mid = (low + high) >> 1;
    if (index.addresses[mid].address < offset) {
      low = mid + 1;
    } else {
      high = mid;
    }
  }
  for (let i = low; i < index.addresses.length && index.addresses[i].address < end; i += 1) {
    if (index.addresses[i].unit !== unit) {
      return false;
    }
  }
  return true;
}

/**
 * Condition 3: the names the indexed shape introduces (the array, its element registers and,
 * after `identify`, their record members) do not clash with each other or with another register.
 */
function namesAreDistinct(
  unit: Unit,
  index: UnitIndex,
  identify: (name: string) => string
): boolean {
  const array = unit.array!;
  const seenMembers = new Set<string>();
  for (const r of array.typeRegisters) {
    const member = identify(String((r.array as RegisterArrayRef).member || r.name)).toLowerCase();
    if (clashingNames(member).some((clash) => seenMembers.has(clash))) {
      return false;
    }
    seenMembers.add(member);
  }
  return !indexedNames(array, identify).some((name) => clashesWithOtherUnit(name, unit, index));
}

/**
 * Why an array cannot be rendered with array types, one reason per failed condition (empty when it
 * can): its indexed shape must describe the same address map as the flat one, see
 * elementRegistersFitStride, spanIsExclusive and namesAreDistinct.
 */
function indexabilityProblems(
  unit: Unit,
  index: UnitIndex,
  identify: (name: string) => string
): string[] {
  const problems: string[] = [];
  if (!elementRegistersFitStride(unit.array!)) {
    problems.push('a register inside its element starts at or beyond the stride');
  }
  if (!spanIsExclusive(unit, index)) {
    problems.push('its address range holds another register');
  }
  if (!namesAreDistinct(unit, index, identify)) {
    problems.push('the names generated for it clash with another register');
  }
  return problems;
}

/** The selector field of `selector` in `block`, or null when it does not resolve to a field. */
function resolveSelector(
  block: NormalizedAddressBlock,
  selector: string | undefined
): ArraySelector | null {
  const ref = selector ? parseSelectorRef(selector) : null;
  const register = ref && block.registers.find((candidate) => candidate.name === ref.register);
  const field = register?.fields.find((candidate) => candidate.name === ref?.field);
  return ref && field ? { register: ref.register, field: ref.field, width: field.width } : null;
}

/**
 * Derives the register arrays as the built-in HDL templates render them. An array candidate is the
 * outermost register with `count > 1` reached from an address block, descending through
 * `count == 1` groups (which only contribute a name prefix). What an array element contains,
 * inner arrays included, is flattened into the element with the naming the flat registers use
 * relative to the element.
 *
 * A banked array (with a `selector`) is always rendered with array types. A direct array is only
 * with `style` 'indexed'; with 'flat' it stays unrolled. A direct candidate that is not indexable
 * (see `indexabilityProblems`) also stays unrolled, with the flat names and in the flat order,
 * and has no entry in `arrays`: the address map is the same either way. A banked array has no
 * unrolled fallback, so one that is not indexable is reported in `bankedProblems`.
 * `identify` maps a register name to the identifier the HDL uses for a record member, so that
 * members clash after the mapping (default: the name itself).
 */
export function buildRegisterArrayModel(
  maps: readonly NormalizedMemoryMap[],
  style: RegisterArrayStyle,
  identify: (name: string) => string = (name) => name
): RegisterArrayModel {
  const units: Unit[] = [];

  const visit = (
    mapName: string,
    block: NormalizedAddressBlock,
    reg: NormalizedRegister,
    baseOffset: number,
    prefix: string,
    path: Array<string | number>
  ): void => {
    const regName = String(reg.name ?? 'REG');
    const currentOffset = baseOffset + reg.offset;
    const children = reg.registers ?? [];
    const count = reg.count ?? 1;

    if (count > 1) {
      const banked = isBankedArray(reg);
      const unrolled = flattenRegister(reg, baseOffset, prefix);
      if (!banked && style !== 'indexed') {
        units.push({ unrolled });
        return;
      }
      const selector = banked ? resolveSelector(block, reg.selector) : null;
      const info: RegisterArray = {
        name: `${prefix}${regName}`,
        count,
        stride: reg.stride ?? 4,
        offset: currentOffset,
        kind: children.length > 0 ? 'group' : 'flat',
        selector,
      };
      const elementRegisters: Array<[member: string, reg: FlatRegister]> =
        info.kind === 'group'
          ? children
              .flatMap((child) => flattenRegister(child, currentOffset, ''))
              .map((flat) => [String(flat.name), flat])
          : [['', projectLeafRegister(reg, currentOffset, prefix)]];
      if (elementRegisters.length === 0) {
        return;
      }
      const typeRegisters = elementRegisters.map(([member, flat]) => {
        const ref: RegisterArrayRef = {
          name: info.name,
          member,
          count: info.count,
          stride: info.stride,
          offset: info.offset,
          selector,
        };
        return { ...flat, name: member === '' ? info.name : `${info.name}_${member}`, array: ref };
      });
      units.push({
        unrolled,
        array: {
          info,
          typeRegisters,
          banked,
          footprint: arrayFootprint(reg, info.stride),
          map: mapName,
          path,
        },
      });
      return;
    }

    if (children.length > 0) {
      children.forEach((child, index) =>
        visit(mapName, block, child, currentOffset, `${prefix}${regName}_`, [
          ...path,
          'registers',
          index,
        ])
      );
      return;
    }
    units.push({ unrolled: [projectLeafRegister(reg, currentOffset, prefix)] });
  };

  maps.forEach((map) => {
    (map.addressBlocks ?? []).forEach((block, blockIndex) => {
      (block.registers ?? []).forEach((reg, regIndex) =>
        visit(map.name, block, reg, block.baseAddress, '', [
          'addressBlocks',
          blockIndex,
          'registers',
          regIndex,
        ])
      );
    });
  });

  const index = buildUnitIndex(units, identify);
  const arrays: RegisterArray[] = [];
  const typeRegisters: FlatRegister[] = [];
  const bankedProblems: BankedArrayProblem[] = [];
  for (const unit of units) {
    const problems = unit.array ? indexabilityProblems(unit, index, identify) : [];
    if (unit.array && unit.array.banked && unit.array.info.selector === null) {
      problems.push('its selector field cannot be resolved');
    }
    if (unit.array && problems.length === 0) {
      arrays.push(unit.array.info);
      typeRegisters.push(...unit.array.typeRegisters);
      continue;
    }
    if (unit.array?.banked) {
      bankedProblems.push({
        map: unit.array.map,
        path: unit.array.path,
        array: unit.array.info.name,
        reasons: problems,
      });
    }
    typeRegisters.push(...unit.unrolled);
  }

  typeRegisters.sort((a, b) => (a.offset as number) - (b.offset as number));
  return { arrays, typeRegisters, bankedProblems };
}
