import type { NormalizedBusLibrary } from '../shared/busContracts';
import { BUS_VLNV } from '../shared/busVlnv';
import { findTemplateBus } from './registerProcessor';
import type { BusInterfaceDef, IpCoreData } from './types';

/** The buses with a built-in `bus_<type>.*.j2`. */
const WRAPPED_BUS_TYPES = ['axil', 'avmm'];

/**
 * The error for a scaffold rule `bus_{{ bus_type }}...` whose template `sourceName` does not exist
 * because IPCraft has no register wrapper for the bus. Undefined if the template is missing for
 * another reason.
 */
export function missingBusWrapperError(
  ruleSource: string,
  sourceName: string,
  ipCore: IpCoreData,
  library: NormalizedBusLibrary
): string | undefined {
  const bus = findTemplateBus(ipCore, library);
  if (
    !/bus_\{\{-?\s*bus_type\b/.test(ruleSource) ||
    bus?.contract.interfaceKind !== 'memoryMapped' ||
    WRAPPED_BUS_TYPES.includes(bus.templateType)
  ) {
    return undefined;
  }
  const wrapped = 'AXI4-Lite and Avalon-MM';
  const hasRegisters = ({ memoryMapRef }: BusInterfaceDef) => Boolean(memoryMapRef);
  const interfaces = ipCore.busInterfaces ?? [];
  const isRegisterInterface = interfaces.some((i) => i.name === bus.name && hasRegisters(i));
  const registerBus = findTemplateBus(
    { ...ipCore, busInterfaces: interfaces.filter(hasRegisters) },
    library
  );
  if (!isRegisterInterface && registerBus && WRAPPED_BUS_TYPES.includes(registerBus.templateType)) {
    return (
      `IPCraft connects the registers to the first memory-mapped slave. That is '${bus.name}' with ` +
      `${bus.contract.displayName}, but there are register wrappers only for ${wrapped}. ` +
      `List '${registerBus.name}' before '${bus.name}' in busInterfaces.`
    );
  }
  const [subject, condition] = isRegisterInterface
    ? ['register interface', 'Change']
    : ['memory-mapped slave', 'If it is for registers, change'];
  return (
    `Interface '${bus.name}' is a ${subject} with ${bus.contract.displayName}, but IPCraft ` +
    `has register wrappers only for ${wrapped}. ${condition} its type to AXI4-Lite ` +
    `(${BUS_VLNV.AXI4_LITE}): Vivado and Platform Designer connect it to AXI4 masters by ` +
    `themselves. Or use a scaffold pack with a template '${sourceName}' of its own.`
  );
}
