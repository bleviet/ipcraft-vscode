/**
 * Signals that are optional in IPCraft, but not in Platform Designer, which stops with "Missing
 * required signal(s): awprot, arprot". They have to be ports of the HDL, so the `_hw.tcl` alone
 * cannot add them. Measured with Quartus 21.1.1 and 25.1. Pure.
 */

/** The signals an interface needs, each with a signal of the same channel. */
type RequiredPorts = ReadonlyArray<readonly [channel: string, port: string]>;

const PROTECTION: RequiredPorts = [
  ['AWADDR', 'AWPROT'],
  ['ARADDR', 'ARPROT'],
];
const AXI4_MASTER: RequiredPorts = [
  ['AWADDR', 'AWPROT'],
  ['WDATA', 'WLAST'],
  ['ARADDR', 'ARPROT'],
];

/** What the interfaces lack, e.g. `S_AXI: useOptionalPorts: [AWPROT, ARPROT]`. */
function adviceFor(interfaces: readonly Record<string, unknown>[], required: RequiredPorts) {
  return interfaces.flatMap((iface) => {
    const ports = (iface.ports ?? []) as Array<{ logical_name?: unknown }>;
    const has = (logicalName: string) => ports.some((port) => port.logical_name === logicalName);
    const missing = required
      .filter(([channel, port]) => has(channel) && !has(port))
      .map(([, port]) => port);
    return missing.length > 0
      ? [`${String(iface.name)}: useOptionalPorts: [${missing.join(', ')}]`]
      : [];
  });
}

/** `alteraTypeOf` maps the bus type of an interface to its type in Platform Designer. */
export function platformDesignerPortWarnings(
  interfaces: readonly Record<string, unknown>[],
  alteraTypeOf: (busType: string | undefined) => string
): string[] {
  const select = (alteraType: string, isSlave: boolean) =>
    interfaces.filter(
      (iface) =>
        (iface.is_consumer === true) === isSlave &&
        alteraTypeOf(typeof iface.type === 'string' ? iface.type : undefined) === alteraType
    );
  const masters = [
    ...adviceFor(select('axi4lite', false), PROTECTION),
    ...adviceFor(select('axi4', false), AXI4_MASTER),
  ];
  const slaves = adviceFor(select('axi4lite', true), PROTECTION);

  const warnings: string[] = [];
  if (masters.length > 0) {
    warnings.push(
      'Platform Designer rejects an AXI4 or AXI4-Lite master without these signals. Add them in ' +
        `the .ip.yml: ${masters.join('; ')}.`
    );
  }
  if (slaves.length > 0) {
    warnings.push(
      'Older versions of Platform Designer, such as the one of Quartus 21.1.1, reject an ' +
        'AXI4-Lite slave without these signals; 25.1 accepts it. To use the core in an older ' +
        `version, add them in the .ip.yml: ${slaves.join('; ')}.`
    );
  }
  return warnings;
}
