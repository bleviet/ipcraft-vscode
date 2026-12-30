import type { BusInterface } from '../../domain/ipcore.types';
import { buildActivePorts, isPortActive } from './activePorts';
import { canonicalizeBusType, normalizeInterfaceMode } from './canonicalize';
import { evaluateContractConstraints } from './constraintEvaluation';
import { describeConstraint } from './constraintMessages';
import { deriveOperation, resolveToFixpoint, sameResolution } from './derivation';
import { createParameterContext, expressionsEqual, resolveNumericValue } from './expression';
import { resolveProperties } from './propertyResolution';
import { canonicalizeBusInterfacePorts } from './polarity';
import { contractForMode } from './presence';
import type {
  BusConformanceDiagnostic,
  BusDefinitionContract,
  BusInterfaceResolution,
  NormalizedBusPort,
  ResolveBusInterfaceInput,
  ResolvedNumericValue,
} from './types';

function freezeResolution(result: BusInterfaceResolution): BusInterfaceResolution {
  Object.freeze(result.authoredPortWidths);
  Object.freeze(result.authoredProperties);
  Object.freeze(result.portWidths);
  Object.freeze(result.properties);
  Object.freeze(result.diagnostics);
  return Object.freeze(result);
}

function emptyResolution(): BusInterfaceResolution {
  return freezeResolution({
    match: null,
    canonicalBusInterface: null,
    normalizedMode: null,
    authoredPortWidths: {},
    authoredProperties: {},
    portWidths: {},
    properties: {},
    activePorts: Object.freeze([]),
    diagnostics: [],
  });
}

function equivalent(left: ResolvedNumericValue, right: ResolvedNumericValue): boolean {
  if (left.state === 'concrete' && right.state === 'concrete') {
    return left.value === right.value;
  }
  return expressionsEqual(left.expression, right.expression);
}

function policyDiagnostic(
  code: 'BUS_DERIVED_WIDTH_OVERRIDE' | 'BUS_FIXED_WIDTH_OVERRIDE',
  busInterface: BusInterface,
  busIndex: number,
  portName: string,
  expected: ResolvedNumericValue
): BusConformanceDiagnostic {
  return {
    code,
    ruleId: code,
    severity: 'error',
    state: 'invalid',
    interfaceName: busInterface.name,
    path: ['busInterfaces', busIndex, 'portWidthOverrides', portName],
    message: `${portName} must match its ${code === 'BUS_FIXED_WIDTH_OVERRIDE' ? 'fixed' : 'derived'} contract width.`,
    ...(expected.value !== undefined ? { suggestedValue: expected.value } : {}),
  };
}

function linkedOverrideDiagnostic(
  contract: BusDefinitionContract,
  port: NormalizedBusPort,
  busInterface: BusInterface,
  busIndex: number,
  expected: ResolvedNumericValue
): BusConformanceDiagnostic | null {
  if (!port.overrideConstraintRuleId) {
    return null;
  }
  const constraint = contract.constraints.find(
    (candidate) => candidate.ruleId === port.overrideConstraintRuleId
  );
  if (!constraint) {
    return null;
  }
  return {
    code: constraint.code,
    ruleId: constraint.ruleId,
    severity: constraint.severity,
    state: 'invalid',
    interfaceName: busInterface.name,
    path: ['busInterfaces', busIndex, 'portWidthOverrides', port.name],
    message:
      constraint.message ??
      describeConstraint(
        constraint,
        busInterface.name,
        expected.value !== undefined
          ? `${port.name} width is derived as ${expected.value}`
          : undefined
      ),
    ...(expected.value !== undefined ? { suggestedValue: expected.value } : {}),
  };
}

/** Why a `portPolarityOverrides` entry cannot take effect. */
type PolarityOverrideRejection = 'unknownPort' | 'portNotConfigurable' | 'invalidValue';

const POLARITY_OVERRIDE_MESSAGES: Record<PolarityOverrideRejection, (portName: string) => string> =
  {
    unknownPort: (portName) =>
      `Port polarity override '${portName}' is not declared by this bus contract.`,
    portNotConfigurable: (portName) =>
      `Port '${portName}' does not declare configurable polarity in this bus contract.`,
    invalidValue: (portName) =>
      `Port polarity override '${portName}' must be 'activeHigh' or 'activeLow'.`,
  };

function polarityOverrideRejection(
  port: NormalizedBusPort | undefined,
  polarity: unknown
): PolarityOverrideRejection | null {
  if (!port) {
    return 'unknownPort';
  }
  if (!port.polarity) {
    return 'portNotConfigurable';
  }
  if (polarity !== 'activeHigh' && polarity !== 'activeLow') {
    return 'invalidValue';
  }
  return null;
}

function polarityOverrideDiagnostic(
  busInterface: BusInterface,
  busIndex: number,
  portName: string,
  rejection: PolarityOverrideRejection
): BusConformanceDiagnostic {
  return {
    code: 'BUS_PORT_POLARITY_OVERRIDE',
    ruleId: 'BUS_PORT_POLARITY_OVERRIDE',
    severity: 'error',
    state: 'invalid',
    interfaceName: busInterface.name,
    path: ['busInterfaces', busIndex, 'portPolarityOverrides', portName],
    message: POLARITY_OVERRIDE_MESSAGES[rejection](portName),
  };
}

export function resolveBusInterface(input: ResolveBusInterfaceInput): BusInterfaceResolution {
  const libraryMatch = canonicalizeBusType(input.busInterface.type, input.library);
  if (!libraryMatch) {
    return emptyResolution();
  }

  const contract = contractForMode(libraryMatch.contract, input.busInterface.mode);
  const match = { ...libraryMatch, contract };
  const { busInterface: canonicalBusInterface } = canonicalizeBusInterfacePorts(
    contract,
    input.busInterface,
    input.busIndex
  );
  const diagnostics: BusConformanceDiagnostic[] = [];
  const normalizedMode = normalizeInterfaceMode(contract, canonicalBusInterface.mode);
  if (!normalizedMode) {
    diagnostics.push({
      code: 'BUS_INTERFACE_MODE',
      ruleId: 'BUS_INTERFACE_MODE',
      severity: 'error',
      state: 'invalid',
      interfaceName: canonicalBusInterface.name,
      path: ['busInterfaces', input.busIndex, 'mode'],
      message:
        typeof canonicalBusInterface.mode === 'string'
          ? `Mode '${canonicalBusInterface.mode}' is not declared by ${contract.canonicalVlnv}.`
          : `Mode is required by ${contract.canonicalVlnv}.`,
    });
  }

  const context = createParameterContext(input.parameters);
  const overrides = canonicalBusInterface.portWidthOverrides ?? {};
  const portWidths: Record<string, ResolvedNumericValue> = {};

  for (const port of contract.ports) {
    const rawValue =
      port.widthPolicy === 'root' && Object.prototype.hasOwnProperty.call(overrides, port.name)
        ? overrides[port.name]
        : (port.width ?? 1);
    portWidths[port.name] = resolveNumericValue(rawValue, context);
  }

  // The contract declares some ports equal (Avalon-MM writedata/readdata). An inactive
  // one takes the active port's width, so a width derived from it follows the data the
  // interface has: byteenable on a read-only slave is readdata/8, not the default/8.
  const isActive = (name: string): boolean => {
    const port = contract.ports.find((candidate) => candidate.name === name);
    return port !== undefined && isPortActive(port, canonicalBusInterface);
  };
  for (const constraint of contract.constraints) {
    if (constraint.kind !== 'portWidthsEqual') {
      continue;
    }
    const source = constraint.ports.find(isActive);
    if (source === undefined) {
      continue;
    }
    for (const name of constraint.ports) {
      if (!isActive(name)) {
        portWidths[name] = portWidths[source];
      }
    }
  }

  const properties = resolveProperties(
    contract,
    canonicalBusInterface,
    portWidths,
    context,
    input.busIndex,
    diagnostics
  );

  resolveToFixpoint(contract.ports.length, () => {
    let changed = false;
    for (const port of contract.ports) {
      if (port.widthPolicy !== 'derived' || !port.derivedWidth) {
        continue;
      }
      const next = deriveOperation(port.derivedWidth, portWidths, properties, context, 1);
      if (!sameResolution(next, portWidths[port.name])) {
        portWidths[port.name] = next;
        changed = true;
      }
    }
    return changed;
  });

  for (const port of contract.ports) {
    if (port.widthPolicy === 'root') {
      continue;
    }
    if (!isPortActive(port, canonicalBusInterface)) {
      continue;
    }
    const expected = portWidths[port.name];
    if (!Object.prototype.hasOwnProperty.call(overrides, port.name)) {
      continue;
    }
    const authored = resolveNumericValue(overrides[port.name], context);
    if (!equivalent(authored, expected)) {
      const code =
        port.widthPolicy === 'fixed' ? 'BUS_FIXED_WIDTH_OVERRIDE' : 'BUS_DERIVED_WIDTH_OVERRIDE';
      diagnostics.push(
        policyDiagnostic(code, canonicalBusInterface, input.busIndex, port.name, expected)
      );
      const linked = linkedOverrideDiagnostic(
        contract,
        port,
        canonicalBusInterface,
        input.busIndex,
        expected
      );
      if (linked) {
        diagnostics.push(linked);
      }
    }
    portWidths[port.name] = authored;
  }

  for (const [portName, polarity] of Object.entries(
    canonicalBusInterface.portPolarityOverrides ?? {}
  )) {
    const port = contract.ports.find(
      (candidate) => candidate.name.toLowerCase() === portName.toLowerCase()
    );
    const rejection = polarityOverrideRejection(port, polarity);
    if (rejection) {
      diagnostics.push(
        polarityOverrideDiagnostic(canonicalBusInterface, input.busIndex, portName, rejection)
      );
    }
  }

  const activePorts = buildActivePorts(contract, canonicalBusInterface, normalizedMode, portWidths);
  const activePortNames = new Set(activePorts.map((port) => port.name));

  for (const port of contract.ports) {
    const width = portWidths[port.name];
    if (
      activePortNames.has(port.name) &&
      width.state === 'invalid' &&
      !diagnostics.some((item) => item.path.at(-1) === port.name)
    ) {
      diagnostics.push({
        code: 'BUS_PORT_WIDTH_INVALID',
        ruleId: 'BUS_PORT_WIDTH_INVALID',
        severity: 'error',
        state: 'invalid',
        interfaceName: canonicalBusInterface.name,
        path: ['busInterfaces', input.busIndex, 'portWidthOverrides', port.name],
        message: width.reason ?? `Port '${port.name}' has an invalid width.`,
      });
    }
  }

  diagnostics.push(
    ...evaluateContractConstraints({
      contract,
      busInterface: canonicalBusInterface,
      busIndex: input.busIndex,
      parameters: input.parameters,
      parameterContext: context,
      portWidths,
      properties,
      activePorts,
    })
  );

  return freezeResolution({
    match,
    canonicalBusInterface,
    normalizedMode,
    authoredPortWidths: { ...overrides },
    authoredProperties: { ...(canonicalBusInterface.interfaceProperties ?? {}) },
    portWidths,
    properties,
    activePorts,
    diagnostics,
  });
}
