import { normalizeInterfaceMode } from './canonicalize';
import type { BusDefinitionContract, NormalizedBusPort } from './types';

/** The presence of a port in the producer mode of its contract, or in the other modes. */
export function portPresence(
  port: Pick<NormalizedBusPort, 'presence' | 'producerPresence'>,
  isProducer: boolean
): NormalizedBusPort['presence'] {
  return isProducer ? (port.producerPresence ?? port.presence) : port.presence;
}

/**
 * The contract as an interface with the authored `mode` has to follow it: each `presence` is the
 * one for this mode. The same object is returned when no port differs, also for an unknown mode.
 * The result describes one interface; vendor files for both sides need the library's contract.
 */
export function contractForMode(
  contract: BusDefinitionContract,
  mode: unknown
): BusDefinitionContract {
  const isProducer = normalizeInterfaceMode(contract, mode) === contract.modePolicy.producer;
  if (contract.ports.every((port) => portPresence(port, isProducer) === port.presence)) {
    return contract;
  }
  return Object.freeze({
    ...contract,
    ports: Object.freeze(
      contract.ports.map((port) =>
        Object.freeze({ ...port, presence: portPresence(port, isProducer) })
      )
    ),
  });
}
