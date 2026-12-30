import { dataLaneKind } from './dataLanes';
import type { BusDefinitionContract } from './types';

export interface VendorContractMetadata {
  interfaceProperties?: Record<string, number | string | boolean>;
  endianness?: 'little' | 'big';
  /** Vendor values that were not literals of the declared type and were not imported. */
  warnings?: string[];
}

function parseVendorBoolean(raw: string, property: string, location: string): boolean {
  if (/^(?:1|true)$/i.test(raw)) {
    return true;
  }
  if (/^(?:0|false)$/i.test(raw)) {
    return false;
  }
  throw new Error(`${location} has invalid boolean value '${raw}' for ${property}.`);
}

function parseVendorInteger(raw: string, property: string, location: string): number {
  const numeric = raw.trim() === '' ? Number.NaN : Number(raw);
  if (Number.isSafeInteger(numeric)) {
    return numeric;
  }
  throw new Error(`${location} has invalid integer value '${raw}' for ${property}.`);
}

export function importVendorContractMetadata(input: {
  contract: Pick<BusDefinitionContract, 'interfaceProperties'>;
  rawProperties: ReadonlyMap<string, string>;
  mirroredProperties?: ReadonlyMap<string, string>;
  /**
   * Properties whose source value was computed (a Tcl `$var` or `[...]` substitution)
   * rather than written as a literal. Their values may be parameter references.
   */
  symbolicProperties?: ReadonlySet<string>;
  /** Literal values written before a computed override; used when the override is not a literal. */
  staticProperties?: ReadonlyMap<string, string>;
  /** Skip a written value of the wrong type with a warning instead of an error. */
  skipInvalidLiterals?: boolean;
  dataWidth?: number | string;
  location: string;
}): VendorContractMetadata {
  const {
    contract,
    rawProperties,
    mirroredProperties,
    symbolicProperties,
    staticProperties,
    skipInvalidLiterals = false,
    dataWidth,
    location,
  } = input;
  const isSymbolLane = dataLaneKind(contract) === 'symbol';
  const warnings: string[] = [];
  // Vendor files often compute standard properties from parameters
  // (`dataBitsPerSymbol [get_parameter_value BPS]`), usually in an elaboration callback
  // after a static default. A computed value that is not a literal falls back to that
  // static default, or is skipped, with a warning. Written literals stay strict, unless the
  // caller sets skipInvalidLiterals.
  const literalOrSkip = <T>(
    raw: string | undefined,
    name: string,
    parse: (raw: string, name: string, location: string) => T
  ): T | undefined => {
    if (raw === undefined) {
      return undefined;
    }
    const valueLocation = `${location}.parameters.${name}`;
    const parseLiteral = (literal: string): T | undefined => {
      try {
        return parse(literal, name, valueLocation);
      } catch (error) {
        if (skipInvalidLiterals) {
          return undefined;
        }
        throw error;
      }
    };
    const advice = `was not imported; set ${name} in the .ip.yml if needed.`;
    if (!symbolicProperties?.has(name)) {
      const value = parseLiteral(raw);
      if (value === undefined) {
        warnings.push(`${valueLocation}: value '${raw}' is not valid and ${advice}`);
      }
      return value;
    }
    try {
      return parse(raw, name, valueLocation);
    } catch {
      const fallback = staticProperties?.get(name);
      const value = fallback === undefined ? undefined : parseLiteral(fallback);
      warnings.push(
        value === undefined
          ? `${valueLocation}: computed value '${raw}' is not a literal and ${advice}`
          : `${valueLocation}: computed value '${raw}' is not a literal; imported the static default '${fallback}'.`
      );
      return value;
    }
  };
  const currentSymbolWidthRaw = isSymbolLane ? rawProperties.get('dataBitsPerSymbol') : undefined;
  const legacySymbolWidthRaw = isSymbolLane ? rawProperties.get('bitsPerSymbol') : undefined;
  const currentSymbolWidth = literalOrSkip(
    currentSymbolWidthRaw,
    'dataBitsPerSymbol',
    parseVendorInteger
  );
  const legacySymbolWidth = literalOrSkip(
    legacySymbolWidthRaw,
    'bitsPerSymbol',
    parseVendorInteger
  );
  if (
    currentSymbolWidth !== undefined &&
    legacySymbolWidth !== undefined &&
    currentSymbolWidth !== legacySymbolWidth
  ) {
    throw new Error(
      `${location} declares conflicting dataBitsPerSymbol ` +
        `('${currentSymbolWidthRaw}') and bitsPerSymbol ('${legacySymbolWidthRaw}').`
    );
  }

  for (const name of mirroredProperties?.keys() ?? []) {
    if (name !== 'endianness' && !contract.interfaceProperties[name]) {
      throw new Error(`${location}.mirror.${name} is not declared by the bus contract.`);
    }
  }

  const parseProperty = (
    raw: string,
    name: string,
    valueLocation: string
  ): number | string | boolean => {
    const declaration = contract.interfaceProperties[name];
    if (declaration.type === 'integer') {
      return parseVendorInteger(raw, name, valueLocation);
    }
    if (declaration.type === 'boolean') {
      return parseVendorBoolean(raw, name, valueLocation);
    }
    return raw;
  };

  const standardProperties: Record<string, number | string | boolean> = {};
  for (const name of Object.keys(contract.interfaceProperties)) {
    const raw =
      name === 'dataBitsPerSymbol'
        ? (currentSymbolWidthRaw ?? legacySymbolWidthRaw)
        : rawProperties.get(name);
    const standard =
      name === 'dataBitsPerSymbol'
        ? (currentSymbolWidth ?? legacySymbolWidth)
        : literalOrSkip(raw, name, (value) =>
            parseProperty(value, name, `${location}.parameters.${name}`)
          );
    if (raw === undefined || standard === undefined) {
      continue;
    }
    standardProperties[name] = standard;
    const mirroredRaw = mirroredProperties?.get(name);
    if (mirroredRaw !== undefined) {
      const mirrored = parseProperty(mirroredRaw, name, `${location}.mirror.${name}`);
      if (standardProperties[name] !== mirrored) {
        throw new Error(
          `${location}.${name}: standard value '${raw}' conflicts with IPCraft mirror '${mirroredRaw}'`
        );
      }
    }
  }

  const interfaceProperties: Record<string, number | string | boolean> = {};
  if (mirroredProperties) {
    for (const name of Object.keys(contract.interfaceProperties)) {
      const raw = mirroredProperties.get(name);
      if (raw !== undefined) {
        interfaceProperties[name] = parseProperty(raw, name, `${location}.mirror.${name}`);
      }
    }
  } else {
    Object.assign(interfaceProperties, standardProperties);
  }

  if (
    !mirroredProperties &&
    isSymbolLane &&
    interfaceProperties.symbolsPerBeat === undefined &&
    typeof interfaceProperties.dataBitsPerSymbol === 'number' &&
    typeof dataWidth === 'number' &&
    dataWidth % interfaceProperties.dataBitsPerSymbol === 0
  ) {
    interfaceProperties.symbolsPerBeat = dataWidth / interfaceProperties.dataBitsPerSymbol;
  }

  const ordering = isSymbolLane ? rawProperties.get('firstSymbolInHighOrderBits') : undefined;
  const firstSymbolHigh = literalOrSkip(ordering, 'firstSymbolInHighOrderBits', parseVendorBoolean);
  const standardEndianness =
    firstSymbolHigh === undefined ? undefined : firstSymbolHigh ? 'big' : 'little';
  const mirroredEndianness = mirroredProperties?.get('endianness');
  if (
    mirroredEndianness !== undefined &&
    mirroredEndianness !== 'big' &&
    mirroredEndianness !== 'little'
  ) {
    throw new Error(
      `${location}.mirror.endianness has invalid value '${mirroredEndianness}'; expected 'big' or 'little'.`
    );
  }
  if (
    standardEndianness !== undefined &&
    mirroredEndianness !== undefined &&
    standardEndianness !== mirroredEndianness
  ) {
    throw new Error(
      `${location}.endianness: standard value '${standardEndianness}' conflicts with IPCraft mirror '${mirroredEndianness}'`
    );
  }
  const endianness = mirroredProperties ? mirroredEndianness : standardEndianness;
  return {
    ...(Object.keys(interfaceProperties).length > 0 ? { interfaceProperties } : {}),
    ...(endianness !== undefined ? { endianness } : {}),
    ...(warnings.length > 0 ? { warnings } : {}),
  };
}
