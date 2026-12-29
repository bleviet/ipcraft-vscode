// Public bus-contract API. Normalization/evaluation implementation modules stay
// package-private so consumers cannot depend on intermediate representations.
export { isPortActive } from './activePorts';
export { busAliasIdentity } from './aliases';
export * from './canonicalize';
export * from './contractVersion';
export * from './dataLanes';
export * from './dependencies';
export {
  createParameterContext,
  parameterExpression,
  resolveNumericValue,
  resolveParameterDefaults,
  type ParameterContext,
} from './expression';
export * from './normalize';
export * from './observedPorts';
export * from './polarity';
export * from './presence';
export * from './resolve';
export * from './types';
export * from './validate';
export * from './vendorProperties';
