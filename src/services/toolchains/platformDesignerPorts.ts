/**
 * Signals of an AXI4-Lite slave that are optional in IPCraft, but not in older versions of
 * Platform Designer, which stop with "Missing required signal(s): awprot, arprot". They have to be
 * ports of the HDL, so the `_hw.tcl` alone cannot add them. Measured with Quartus 21.1.1, which
 * rejects such a slave, and 25.1, which accepts it. A master always has them. Pure.
 */

/** The signals an AXI4-Lite slave needs, each with a signal of the same channel. */
const REQUIRED_PORTS = [
  ['AWADDR', 'AWPROT'],
  ['ARADDR', 'ARPROT'],
];

/** `alteraTypeOf` maps the bus type of an interface to its type in Platform Designer. */
export function platformDesignerPortWarnings(
  interfaces: readonly Record<string, unknown>[],
  alteraTypeOf: (busType: string | undefined) => string
): string[] {
  // What the slaves lack, e.g. `S_AXI: useOptionalPorts: [AWPROT, ARPROT]`.
  const advice = interfaces.flatMap((iface) => {
    const busType = typeof iface.type === 'string' ? iface.type : undefined;
    if (iface.is_consumer !== true || alteraTypeOf(busType) !== 'axi4lite') {
      return [];
    }
    const ports = (iface.ports ?? []) as Array<{ logical_name?: unknown }>;
    const has = (logicalName: string) => ports.some((port) => port.logical_name === logicalName);
    const missing = REQUIRED_PORTS.filter(([channel, port]) => has(channel) && !has(port)).map(
      ([, port]) => port
    );
    return missing.length > 0
      ? [`${String(iface.name)}: useOptionalPorts: [${missing.join(', ')}]`]
      : [];
  });
  return advice.length > 0
    ? [
        'Older versions of Platform Designer, such as the one of Quartus 21.1.1, reject an ' +
          'AXI4-Lite slave without these signals; 25.1 accepts it. To use the core in an older ' +
          `version, add them in the .ip.yml: ${advice.join('; ')}.`,
      ]
    : [];
}
