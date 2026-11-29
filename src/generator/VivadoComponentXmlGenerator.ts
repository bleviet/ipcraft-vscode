import {
  evalWidthExpr,
  getActiveBusPortsFromDefinition,
  expandBusInterfaces,
  projectResolvedBusPorts,
} from './registerProcessor';
import { parse, serialize, IPXACT_UNSUPPORTED } from '../shared/widthExprAst';
import { addressInstances, isBankedArray } from '../shared/registerSelector/footprint';
import { detectVivadoVersion } from '../utils/detectVivadoVersion';
import { resolveFileSetRtlFiles } from '../utils/compilationOrder';
import { parseVlnv, isValidVlnv } from '../utils/vlnv';
import { parseSizeString } from '../webview/utils/blockSize';
import {
  dataLaneKind,
  isDeclarativeContract,
  parameterExpression,
  resolveBusInterface,
  resolveDataLane,
  type BusInterfaceResolution,
  type NormalizedBusLibrary,
} from '../shared/busContracts';
import { resolveVivadoBusTypeForInterface, type VivadoBusTypeInfo } from './vivadoBusCatalog';
import { xguiVersionSuffix } from './xguiFileName';
import {
  customBusInfoFromContract,
  findCustomBusDef,
  type CustomBusInfo,
} from './VivadoCustomBusDefinitions';
export {
  generateCustomBusDefs,
  renderAbstractionDefinitionXml,
  renderBusDefinitionXml,
} from './VivadoCustomBusDefinitions';
export type { CustomBusInfo } from './VivadoCustomBusDefinitions';
import type { BusInterface, Parameter } from '../domain/ipcore.types';
import type {
  NormalizedAddressBlock,
  NormalizedField,
  NormalizedMemoryMap,
  NormalizedRegister,
} from '../domain/internal.types';
import type {
  BusDefinitions,
  BusInterfaceDef,
  BusPortDefinition,
  IpCoreData,
  ParameterDef,
  ProjectedBusPort,
  SubcoreRef,
} from './types';

interface PortMap {
  logical: string;
  physical: string;
}

function renderPortMaps(portMaps: readonly PortMap[]): string[] {
  if (portMaps.length === 0) {
    return [];
  }
  const lines: string[] = ['      <spirit:portMaps>'];
  for (const pm of portMaps) {
    lines.push('        <spirit:portMap>');
    lines.push('          <spirit:logicalPort>');
    lines.push(`            <spirit:name>${x(pm.logical)}</spirit:name>`);
    lines.push('          </spirit:logicalPort>');
    lines.push('          <spirit:physicalPort>');
    lines.push(`            <spirit:name>${x(pm.physical)}</spirit:name>`);
    lines.push('          </spirit:physicalPort>');
    lines.push('        </spirit:portMap>');
  }
  lines.push('      </spirit:portMaps>');
  return lines;
}

/**
 * Keeps only the port maps whose logical name the bus type declares, matched
 * case-insensitively and emitted under the declared spelling. Xilinx abstractions
 * reject any logical name they do not declare (IP_Flow 19-4729, 19-568). A port
 * outside the abstraction stays a plain component port, outside the bus interface.
 * Without a resolved type (raw port maps) the maps pass through unchanged.
 */
function filterToDeclaredLogicalPorts(
  portMaps: readonly PortMap[],
  vivadoType: VivadoBusTypeInfo | undefined,
  customBus: CustomBusInfo | null
): PortMap[] {
  const declared = vivadoType
    ? [...vivadoType.logicalPorts]
    : customBus?.ports.flatMap((port) => port.interfaceRoles ?? [port.name]);
  if (!declared) {
    return [...portMaps];
  }
  const byUpper = new Map(declared.map((name) => [name.toUpperCase(), name]));
  return portMaps.flatMap((pm) => {
    const logical = byUpper.get(pm.logical.toUpperCase());
    return logical ? [{ logical, physical: pm.physical }] : [];
  });
}

function projectedPortMaps(activePorts: readonly ProjectedBusPort[]): PortMap[] {
  return activePorts.map((port) => ({ logical: port.interfaceRole, physical: port.name }));
}

function busDefPortMaps(
  ports: BusPortDefinition[],
  iface: BusInterfaceDef,
  mode: string,
  effectiveDirections?: Readonly<Record<string, 'in' | 'out'>>
): PortMap[] {
  return getActiveBusPortsFromDefinition(
    ports,
    iface.useOptionalPorts ?? [],
    String(iface.physicalPrefix ?? ''),
    mode,
    iface.portWidthOverrides ?? {},
    undefined,
    iface.portNameOverrides,
    iface.absentPorts,
    effectiveDirections
  ).map((port) => ({ logical: String(port.logical_name), physical: String(port.name) }));
}

/**
 * Everything the bus-interface and port renderers need to agree on for one
 * interface. `portMaps` is empty when Vivado cannot resolve the interface as a bus
 * interface: it is then left out and its ports are declared as plain model ports.
 */
interface BusInterfacePlan {
  iface: BusInterfaceDef;
  resolution: BusInterfaceResolution;
  vivadoType: VivadoBusTypeInfo | undefined;
  customBus: CustomBusInfo | null;
  effectiveDirections: Readonly<Record<string, 'in' | 'out'>>;
  portMaps: PortMap[];
}

/**
 * Vivado needs the bus type to resolve: a Xilinx bus, a busdef IPCraft ships or
 * Vivado provides, or the raw port maps of an imported component.xml (whose busdef
 * existed for its source). Anything else (IPCraft's generic conduit, a user VLNV
 * with no busdef) is not a Vivado bus interface (IP_Flow 19-569/19-570), and
 * neither is one whose ports all lie outside the abstraction (a bus interface
 * needs at least one port map).
 */
function planBusInterface(
  iface: BusInterfaceDef,
  busLibrary: NormalizedBusLibrary,
  parameters: ParameterDef[]
): BusInterfacePlan {
  const ifaceType = String(iface.type ?? '');
  const mode = String(iface.mode ?? 'slave').toLowerCase();
  const resolution = resolveBusInterface({
    busInterface: iface as unknown as BusInterface,
    busIndex: 0,
    parameters: parameters as unknown as Parameter[],
    library: busLibrary,
  });
  const vivadoType = resolveVivadoBusTypeForInterface(ifaceType, busLibrary, resolution);
  const customBus = vivadoType
    ? null
    : resolution.match
      ? customBusInfoFromContract(resolution.match.contract)
      : findCustomBusDef(ifaceType, busLibrary);
  const effectiveDirections = Object.fromEntries(
    resolution.activePorts.flatMap((port) =>
      port.effectiveDirection ? [[port.name, port.effectiveDirection]] : []
    )
  );
  const plan = { iface, resolution, vivadoType, customBus, effectiveDirections };
  const rawPortMaps = (iface.rawPortMaps as PortMap[] | undefined) ?? [];
  if (!vivadoType && !customBus && rawPortMaps.length === 0) {
    return { ...plan, portMaps: [] };
  }

  const conduitPorts = iface.conduitPorts as BusPortDefinition[] | undefined;
  if (conduitPorts && conduitPorts.length > 0) {
    // Ports authored directly on the interface take priority over a library match,
    // but a library bus type only accepts the logical ports it declares. Authored
    // ports named after a declared logical port are mapped (portNameOverrides sets
    // the physical name); the rest stay plain component ports. If none match,
    // portMaps is empty, the interface is omitted, and renderPorts still declares
    // every authored port as a plain model port.
    return {
      ...plan,
      portMaps: filterToDeclaredLogicalPorts(
        busDefPortMaps(conduitPorts, iface, mode, effectiveDirections),
        vivadoType,
        customBus
      ),
    };
  }
  if ((vivadoType || customBus) && resolution.match) {
    const dataLane = resolveDataLane(resolution, iface);
    const projected = projectResolvedBusPorts(
      resolution.activePorts,
      String(iface.physicalPrefix ?? ''),
      parameters as unknown as Parameter[],
      {
        endianness: iface.endianness === 'big' ? 'big' : 'little',
        laneWidth: dataLane.width,
        laneKind: dataLane.kind,
      }
    );
    return {
      ...plan,
      portMaps: filterToDeclaredLogicalPorts(projectedPortMaps(projected), vivadoType, null),
    };
  }
  return { ...plan, portMaps: rawPortMaps };
}

// ── Public API ────────────────────────────────────────────────────────────────

export interface ComponentXmlOptions {
  filePathPrefix?: string;
  rtlFiles?: string[];
  simFiles?: string[];
  xguiFile?: string;
  xguiChecksum?: string;
  displayName?: string;
  isSv?: boolean;
  /**
   * Resolved memory maps (from the IP's `.mm.yml`) to serialize into the
   * `<spirit:memoryMaps>` section. When absent or empty, no memory-map section
   * is emitted (the Spirit XSD allows it to be omitted).
   */
  memoryMaps?: NormalizedMemoryMap[];
  /**
   * Absolute directory containing the .ip.yml, used only as the fallback path when
   * neither `rtlFiles` nor `simFiles` is supplied — real file content is read from
   * here to derive compile order via resolveFileSetRtlFiles. When absent, the
   * fallback preserves the fileSets' declared order unchanged.
   */
  ipCoreDir?: string;
  busLibrary: NormalizedBusLibrary;
}

/**
 * Standard CRC32 (IEEE 802.3 / zlib) matching Vivado's checksum algorithm.
 * Returns the 8-character lowercase hex string Vivado embeds in CHECKSUM_ tags.
 */
export function crc32Hex(content: string): string {
  const buf = Buffer.from(content, 'utf8');
  let crc = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    crc ^= buf[i];
    for (let j = 0; j < 8; j++) {
      crc = crc & 1 ? (crc >>> 1) ^ 0xedb88320 : crc >>> 1;
    }
  }
  return (~crc >>> 0).toString(16).padStart(8, '0');
}

export async function generateComponentXml(
  ipCore: IpCoreData,
  busDefinitions: BusDefinitions,
  options: ComponentXmlOptions
): Promise<string> {
  const {
    filePathPrefix = '../',
    rtlFiles,
    simFiles,
    xguiFile,
    xguiChecksum,
    displayName,
    isSv = false,
    memoryMaps,
    ipCoreDir,
    busLibrary,
  } = options;

  const vendor = String(ipCore.vlnv?.vendor ?? 'user');
  const library = String(ipCore.vlnv?.library ?? 'ip');
  const name = String(ipCore.vlnv?.name ?? 'ip_core');
  const version = String(ipCore.vlnv?.version ?? '1.0.0');
  const description = String(ipCore.description ?? '');
  const clocks = ipCore.clocks ?? [];
  const resets = ipCore.resets ?? [];
  // Use expanded bus interfaces so array-type entries produce one entry per instance.
  const allBusInterfaces = expandBusInterfaces(ipCore);
  const parameters = ipCore.parameters ?? [];
  const busPlans = allBusInterfaces
    .map((iface) => planBusInterface(iface, busLibrary, parameters))
    .filter((plan) => plan.portMaps.length > 0);
  const busInterfaces = busPlans.map((plan) => plan.iface);
  const userPorts = ipCore.ports ?? [];
  const interrupts =
    ((ipCore as Record<string, unknown>).interrupts as Array<{
      name: string;
      direction: string;
      sensitivity?: string;
    }>) ?? [];

  const derivedDisplayName =
    displayName ?? name.replace(/_/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase());

  const versionStr = xguiVersionSuffix(version);
  const derivedXguiFile = xguiFile ?? `xgui/${name}_v${versionStr}.tcl`;

  const fallbackFileSetPaths =
    rtlFiles === undefined
      ? await getFileSetPaths(ipCore, 'RTL_Sources', filePathPrefix, ipCoreDir)
      : null;
  const resolvedRtlFiles = rtlFiles ?? fallbackFileSetPaths ?? [];
  const resolvedSimFiles = simFiles ?? rtlFiles ?? fallbackFileSetPaths ?? [];

  const lines: string[] = [];

  lines.push('<?xml version="1.0" encoding="UTF-8"?>');
  lines.push('<spirit:component xmlns:xilinx="http://www.xilinx.com"');
  lines.push('  xmlns:spirit="http://www.spiritconsortium.org/XMLSchema/SPIRIT/1685-2009"');
  lines.push('  xmlns:ipcraft="urn:ipcraft:interface-contract:1"');
  lines.push('  xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance">');

  lines.push(`  <spirit:vendor>${x(vendor)}</spirit:vendor>`);
  lines.push(`  <spirit:library>${x(library)}</spirit:library>`);
  lines.push(`  <spirit:name>${x(name)}</spirit:name>`);
  lines.push(`  <spirit:version>${x(version)}</spirit:version>`);

  // ── busInterfaces ─────────────────────────────────────────────────────────
  // Spirit XSD requires busInterfaces to be absent when empty — never emit an
  // empty <spirit:busInterfaces/> element.

  const busIfLines: string[] = [];

  const parameterNames = parameters.map((p) => String(p.name ?? ''));
  for (const plan of busPlans) {
    busIfLines.push(...renderBusInterface(plan, parameterNames));
  }

  for (const clock of clocks) {
    if (!clock.name) {
      continue;
    }
    const assocBusIfs = busInterfaces
      .filter((bi) => bi.associatedClock === clock.name)
      .map((bi) => String(bi.name).toUpperCase())
      .join(':');
    const assocReset =
      clock.associatedReset ??
      busInterfaces
        .filter((bi) => bi.associatedClock === clock.name && bi.associatedReset)
        .map((bi) => bi.associatedReset)[0];
    busIfLines.push(...renderClockInterface(clock.name, assocBusIfs, assocReset));
  }

  for (const reset of resets) {
    if (!reset.name) {
      continue;
    }
    busIfLines.push(...renderResetInterface(reset.name, reset.polarity ?? 'activeHigh'));
  }

  for (const intr of interrupts) {
    if (!intr.name) {
      continue;
    }
    busIfLines.push(...renderInterruptInterface(intr));
  }

  if (busIfLines.length > 0) {
    lines.push('  <spirit:busInterfaces>');
    lines.push(...busIfLines);
    lines.push('  </spirit:busInterfaces>');
  }

  // ── memoryMaps ────────────────────────────────────────────────────────────
  // IP-XACT places <spirit:memoryMaps> after busInterfaces and before model.
  // Omit the element entirely when there is nothing to emit (XSD requires it
  // to be absent rather than empty).
  if (memoryMaps?.some((m) => (m.addressBlocks ?? []).length > 0)) {
    lines.push(...renderMemoryMaps(memoryMaps));
  }

  // ── model ─────────────────────────────────────────────────────────────────

  lines.push('  <spirit:model>');
  lines.push(...renderViews(name, ipCore.subcores ?? [], isSv, xguiChecksum));
  lines.push(
    ...renderPorts(
      clocks,
      resets,
      allBusInterfaces,
      userPorts,
      interrupts,
      busDefinitions,
      busLibrary,
      isSv,
      parameters
    )
  );
  lines.push(...renderModelParameters(parameters));
  lines.push('  </spirit:model>');

  // ── choices ───────────────────────────────────────────────────────────────

  const hasResets = resets.length > 0;
  const hasParamChoices = parameters.some(
    (p) => Array.isArray(p.allowedValues) && p.allowedValues.length > 0
  );
  if (hasResets || hasParamChoices) {
    lines.push(...renderChoices(resets.length, parameters));
  }

  // ── fileSets ──────────────────────────────────────────────────────────────

  lines.push(
    ...renderFileSets(
      resolvedRtlFiles,
      resolvedSimFiles,
      derivedXguiFile,
      ipCore.subcores ?? [],
      isSv,
      xguiChecksum,
      buildVhdlVersionLookup(ipCore)
    )
  );

  // ── description ───────────────────────────────────────────────────────────

  if (description) {
    lines.push(`  <spirit:description>${x(description)}</spirit:description>`);
  }

  // ── parameters ────────────────────────────────────────────────────────────

  lines.push(...renderParameters(`${name}_v${versionStr}`, parameters));

  // ── vendorExtensions ──────────────────────────────────────────────────────

  const xilinxVersion = detectVivadoVersion();
  lines.push(...renderVendorExtensions(derivedDisplayName, xilinxVersion));

  lines.push('</spirit:component>');

  return lines.join('\n');
}

// ── Render helpers ────────────────────────────────────────────────────────────

function renderBusInterface(plan: BusInterfacePlan, paramNames: string[]): string[] {
  const { iface, resolution: contractResolution, vivadoType, customBus, portMaps } = plan;
  const ifaceName = String(iface.name ?? '');
  const ifaceType = String(iface.type ?? '');
  const mode = String(iface.mode ?? 'slave').toLowerCase();

  const lines: string[] = [];
  lines.push('    <spirit:busInterface>');
  lines.push(`      <spirit:name>${x(ifaceName)}</spirit:name>`);

  if (vivadoType) {
    lines.push(
      `      <spirit:busType spirit:vendor="${vivadoType.vendor}" spirit:library="${vivadoType.library}" spirit:name="${vivadoType.name}" spirit:version="1.0" />`
    );
    lines.push(
      `      <spirit:abstractionType spirit:vendor="${vivadoType.vendor}" spirit:library="${vivadoType.library}" spirit:name="${vivadoType.abstraction}" spirit:version="1.0" />`
    );
  } else if (customBus) {
    lines.push(
      `      <spirit:busType spirit:vendor="${x(customBus.vendor)}" spirit:library="${x(customBus.library)}" spirit:name="${x(customBus.name)}" spirit:version="${x(customBus.version)}" />`
    );
    lines.push(
      `      <spirit:abstractionType spirit:vendor="${x(customBus.vendor)}" spirit:library="${x(customBus.library)}" spirit:name="${x(customBus.name)}_rtl" spirit:version="${x(customBus.version)}" />`
    );
  } else {
    // Use preserved VLNV components when available (set by ComponentXmlParser for
    // unknown bus types imported from a component.xml). Otherwise, if ifaceType
    // is itself a well-formed colon-separated VLNV (e.g. a custom/external type
    // entered directly in the editor), split it into its real components instead
    // of dumping the whole string into "name" under a synthetic user.org:user wrapper.
    const vlnv = iface.busTypeVlnv as
      | { vendor: string; library: string; name: string; version: string }
      | undefined;
    const parsedType = !vlnv && isValidVlnv(ifaceType) ? parseVlnv(ifaceType) : undefined;
    const fallbackVendor = vlnv?.vendor ?? parsedType?.vendor ?? 'user.org';
    const fallbackLibrary = vlnv?.library ?? parsedType?.library ?? 'user';
    const fallbackName = vlnv?.name ?? parsedType?.name ?? ifaceType;
    const fallbackVersion = vlnv?.version ?? parsedType?.version ?? '1.0';
    lines.push(
      `      <spirit:busType spirit:vendor="${x(fallbackVendor)}" spirit:library="${x(fallbackLibrary)}" spirit:name="${x(fallbackName)}" spirit:version="${x(fallbackVersion)}" />`
    );
    lines.push(
      `      <spirit:abstractionType spirit:vendor="${x(fallbackVendor)}" spirit:library="${x(fallbackLibrary)}" spirit:name="${x(fallbackName)}_rtl" spirit:version="${x(fallbackVersion)}" />`
    );
  }

  // A slave that exposes a memory map must reference it here, otherwise Vivado
  // reports the map as orphaned (IP_Flow 19-1980). The referenced name matches
  // the <spirit:memoryMap><spirit:name> emitted in renderMemoryMaps.
  const contract = contractResolution.match?.contract;
  const xmlMode = contract
    ? contractResolution.normalizedMode === contract.modePolicy.producer
      ? 'master'
      : 'slave'
    : modeToXmlTag(mode);
  const memoryMapRef = typeof iface.memoryMapRef === 'string' ? iface.memoryMapRef : undefined;
  if (xmlMode === 'slave' && memoryMapRef) {
    lines.push('      <spirit:slave>');
    lines.push(`        <spirit:memoryMapRef spirit:memoryMapRef="${x(memoryMapRef)}" />`);
    lines.push('      </spirit:slave>');
  } else {
    lines.push(`      <spirit:${xmlMode} />`);
  }

  lines.push(...renderPortMaps(portMaps));

  const hasSymbolSemantics = dataLaneKind(contract) === 'symbol';
  const semanticProperties = Object.keys(
    contractResolution.match?.contract.interfaceProperties ?? {}
  )
    .sort()
    .flatMap((name) => {
      const resolved = contractResolution.properties[name];
      if (resolved?.value === undefined) {
        return [];
      }
      const expression = parameterExpression(resolved);
      const dependency = expression
        ? buildIpxactDependency(serialize(expression, 'canonical').code, paramNames)
        : IPXACT_UNSUPPORTED;
      return [
        {
          name,
          value: resolved.value,
          ...(dependency !== IPXACT_UNSUPPORTED ? { dependency } : {}),
        },
      ];
    });
  const authoredProperties = iface.interfaceProperties ?? {};
  const mirroredSemanticProperties = semanticProperties.filter((property) =>
    Object.prototype.hasOwnProperty.call(authoredProperties, property.name)
  );
  const mirrorsContract = isDeclarativeContract(contract) && customBus !== null;

  // Standard bus-interface parameters.
  if (vivadoType?.protocol || semanticProperties.length > 0 || hasSymbolSemantics) {
    const ifaceUpper = ifaceName.toUpperCase();
    lines.push('      <spirit:parameters>');
    if (vivadoType?.protocol) {
      lines.push('        <spirit:parameter>');
      lines.push('          <spirit:name>PROTOCOL</spirit:name>');
      lines.push(
        `          <spirit:value spirit:id="BUSIFPARAM_VALUE.${x(ifaceUpper)}.PROTOCOL">${x(vivadoType.protocol)}</spirit:value>`
      );
      lines.push('        </spirit:parameter>');
    }
    for (const property of semanticProperties) {
      lines.push('        <spirit:parameter>');
      lines.push(`          <spirit:name>${x(property.name)}</spirit:name>`);
      const dependent = property.dependency
        ? ` spirit:format="long" spirit:resolve="dependent" spirit:dependency="${property.dependency}"`
        : '';
      lines.push(
        `          <spirit:value${dependent} spirit:id="BUSIFPARAM_VALUE.${x(ifaceUpper)}.${x(property.name)}">${x(String(property.value))}</spirit:value>`
      );
      lines.push('        </spirit:parameter>');
    }
    if (hasSymbolSemantics) {
      lines.push('        <spirit:parameter>');
      lines.push('          <spirit:name>firstSymbolInHighOrderBits</spirit:name>');
      lines.push(
        `          <spirit:value spirit:id="BUSIFPARAM_VALUE.${x(ifaceUpper)}.firstSymbolInHighOrderBits">${iface.endianness === 'big' ? 'true' : 'false'}</spirit:value>`
      );
      lines.push('        </spirit:parameter>');
    }
    lines.push('      </spirit:parameters>');
  }

  const mirrored = mirrorsContract
    ? [
        ...mirroredSemanticProperties,
        ...(iface.endianness === 'little' || iface.endianness === 'big'
          ? [{ name: 'endianness', value: iface.endianness }]
          : []),
      ].sort((left, right) => left.name.localeCompare(right.name))
    : [];
  // An empty mirror only matters when standard BUSIFPARAMs would be read back
  // (see getMirroredContractProperties); otherwise absence round-trips identically.
  if (
    mirrorsContract &&
    (mirrored.length > 0 || semanticProperties.length > 0 || hasSymbolSemantics)
  ) {
    lines.push('      <spirit:vendorExtensions>');
    lines.push('        <ipcraft:interfaceContract version="1">');
    for (const property of mirrored) {
      lines.push(
        `          <ipcraft:property name="${x(property.name)}" value="${x(String(property.value))}" />`
      );
    }
    lines.push('        </ipcraft:interfaceContract>');
    lines.push('      </spirit:vendorExtensions>');
  }

  lines.push('    </spirit:busInterface>');
  return lines;
}

function renderClockInterface(
  clockPort: string,
  associatedBusIfs: string,
  associatedReset?: string
): string[] {
  const clkUpper = clockPort.toUpperCase();
  const lines: string[] = [];

  lines.push('    <spirit:busInterface>');
  lines.push(`      <spirit:name>${x(clockPort)}</spirit:name>`);
  lines.push(
    '      <spirit:busType spirit:vendor="xilinx.com" spirit:library="signal" spirit:name="clock" spirit:version="1.0" />'
  );
  lines.push(
    '      <spirit:abstractionType spirit:vendor="xilinx.com" spirit:library="signal" spirit:name="clock_rtl" spirit:version="1.0" />'
  );
  lines.push('      <spirit:slave />');
  lines.push('      <spirit:portMaps>');
  lines.push('        <spirit:portMap>');
  lines.push('          <spirit:logicalPort>');
  lines.push('            <spirit:name>CLK</spirit:name>');
  lines.push('          </spirit:logicalPort>');
  lines.push('          <spirit:physicalPort>');
  lines.push(`            <spirit:name>${x(clockPort)}</spirit:name>`);
  lines.push('          </spirit:physicalPort>');
  lines.push('        </spirit:portMap>');
  lines.push('      </spirit:portMaps>');

  const hasAssocBusIf = associatedBusIfs.length > 0;
  const hasAssocReset = associatedReset && associatedReset.length > 0;
  lines.push('      <spirit:parameters>');
  if (hasAssocBusIf) {
    lines.push('        <spirit:parameter>');
    lines.push('          <spirit:name>ASSOCIATED_BUSIF</spirit:name>');
    lines.push(
      `          <spirit:value spirit:id="BUSIFPARAM_VALUE.${x(clkUpper)}.ASSOCIATED_BUSIF">${x(associatedBusIfs)}</spirit:value>`
    );
    lines.push('        </spirit:parameter>');
  }
  if (hasAssocReset) {
    lines.push('        <spirit:parameter>');
    lines.push('          <spirit:name>ASSOCIATED_RESET</spirit:name>');
    lines.push(
      `          <spirit:value spirit:id="BUSIFPARAM_VALUE.${x(clkUpper)}.ASSOCIATED_RESET">${x(String(associatedReset))}</spirit:value>`
    );
    lines.push('        </spirit:parameter>');
  }
  lines.push('        <spirit:parameter>');
  lines.push('          <spirit:name>FREQ_HZ</spirit:name>');
  lines.push(
    `          <spirit:value spirit:format="long" spirit:resolve="user" spirit:id="BUSIFPARAM_VALUE.${x(clkUpper)}.FREQ_HZ">100000000</spirit:value>`
  );
  lines.push('        </spirit:parameter>');
  lines.push('      </spirit:parameters>');

  lines.push('    </spirit:busInterface>');
  return lines;
}

function renderResetInterface(resetPort: string, polarity: string): string[] {
  const rstUpper = resetPort.toUpperCase();
  const polarityValue = polarity.toLowerCase().includes('low') ? 'ACTIVE_LOW' : 'ACTIVE_HIGH';
  const lines: string[] = [];

  lines.push('    <spirit:busInterface>');
  lines.push(`      <spirit:name>${x(resetPort)}</spirit:name>`);
  lines.push(
    '      <spirit:busType spirit:vendor="xilinx.com" spirit:library="signal" spirit:name="reset" spirit:version="1.0" />'
  );
  lines.push(
    '      <spirit:abstractionType spirit:vendor="xilinx.com" spirit:library="signal" spirit:name="reset_rtl" spirit:version="1.0" />'
  );
  lines.push('      <spirit:slave />');
  lines.push('      <spirit:portMaps>');
  lines.push('        <spirit:portMap>');
  lines.push('          <spirit:logicalPort>');
  lines.push('            <spirit:name>RST</spirit:name>');
  lines.push('          </spirit:logicalPort>');
  lines.push('          <spirit:physicalPort>');
  lines.push(`            <spirit:name>${x(resetPort)}</spirit:name>`);
  lines.push('          </spirit:physicalPort>');
  lines.push('        </spirit:portMap>');
  lines.push('      </spirit:portMaps>');
  lines.push('      <spirit:parameters>');
  lines.push('        <spirit:parameter>');
  lines.push('          <spirit:name>POLARITY</spirit:name>');
  lines.push(
    `          <spirit:value spirit:id="BUSIFPARAM_VALUE.${x(rstUpper)}.POLARITY" spirit:choiceRef="choice_list_9d8b0d81">${polarityValue}</spirit:value>`
  );
  lines.push('        </spirit:parameter>');
  lines.push('      </spirit:parameters>');
  lines.push('    </spirit:busInterface>');
  return lines;
}

function renderInterruptInterface(intr: {
  name: string;
  direction: string;
  sensitivity?: string;
}): string[] {
  const intrUpper = intr.name.toUpperCase();
  const modeTag = intr.direction === 'in' ? 'slave' : 'master';
  const sensitivity = intr.sensitivity ?? 'LEVEL_HIGH';
  const lines: string[] = [];

  lines.push('    <spirit:busInterface>');
  lines.push(`      <spirit:name>${x(intr.name)}</spirit:name>`);
  lines.push(
    '      <spirit:busType spirit:vendor="xilinx.com" spirit:library="signal" spirit:name="interrupt" spirit:version="1.0" />'
  );
  lines.push(
    '      <spirit:abstractionType spirit:vendor="xilinx.com" spirit:library="signal" spirit:name="interrupt_rtl" spirit:version="1.0" />'
  );
  lines.push(`      <spirit:${modeTag} />`);
  lines.push('      <spirit:portMaps>');
  lines.push('        <spirit:portMap>');
  lines.push('          <spirit:logicalPort>');
  lines.push('            <spirit:name>INTERRUPT</spirit:name>');
  lines.push('          </spirit:logicalPort>');
  lines.push('          <spirit:physicalPort>');
  lines.push(`            <spirit:name>${x(intr.name)}</spirit:name>`);
  lines.push('          </spirit:physicalPort>');
  lines.push('        </spirit:portMap>');
  lines.push('      </spirit:portMaps>');
  lines.push('      <spirit:parameters>');
  lines.push('        <spirit:parameter>');
  lines.push('          <spirit:name>SENSITIVITY</spirit:name>');
  lines.push(
    `          <spirit:value spirit:id="BUSIFPARAM_VALUE.${x(intrUpper)}.SENSITIVITY">${x(sensitivity)}</spirit:value>`
  );
  lines.push('        </spirit:parameter>');
  lines.push('      </spirit:parameters>');
  lines.push('    </spirit:busInterface>');
  return lines;
}

// ── Memory map rendering ──────────────────────────────────────────────────────

/** A register flattened to a single emittable entry with a block-relative byte offset. */
export interface FlatRegister {
  name: string;
  offset: number;
  size: number;
  access?: string;
  resetValue: number;
  description: string;
  fields: NormalizedField[];
}

/**
 * Map an `.mm.yml` access token to one of the IP-XACT 1685-2009 `<spirit:access>`
 * enum values. The `.mm.yml` vocabulary is richer (e.g. write-1-to-clear,
 * self-clearing); IP-XACT models those nuances elsewhere, so here we collapse
 * each to its closest software read/write capability.
 */
function toSpiritAccess(access: string | undefined): string {
  switch ((access ?? 'read-write').toLowerCase()) {
    case 'read-only':
    case 'ro':
      return 'read-only';
    case 'write-only':
    case 'wo':
    case 'write-self-clearing':
      return 'write-only';
    case 'write-once':
    case 'writeonce':
      return 'writeOnce';
    case 'read-writeonce':
    case 'read-write-once':
      return 'read-writeOnce';
    default:
      // read-write, rw, read-write-1-to-clear, write-1-to-clear,
      // read-write-self-clearing and any unknown token are software-accessible
      // for both read and write.
      return 'read-write';
  }
}

/**
 * Register-level access: derive it from the fields when there are any (field
 * access wins; read-only iff every field is read-only, etc.). The register's
 * own access applies only to field-less registers.
 */
function registerSpiritAccess(reg: FlatRegister): string {
  const fieldAccesses = reg.fields.map((f) => toSpiritAccess(f.access));
  if (fieldAccesses.length === 0) {
    return reg.access ? toSpiritAccess(reg.access) : 'read-write';
  }
  if (fieldAccesses.every((a) => a === 'read-only')) {
    return 'read-only';
  }
  if (fieldAccesses.every((a) => a === 'write-only')) {
    return 'write-only';
  }
  return 'read-write';
}

/**
 * Flatten a register tree (expanding register arrays into individual instances)
 * into emittable entries with block-relative byte offsets. Mirrors the flat
 * register shape that ComponentXmlParser reads back on import, so a generated
 * memory map round-trips through the parser.
 */
/**
 * Expands register arrays (`__kind: 'array'`) into individually-named flat registers
 * (`NAME_0`, `NAME_1`, ... or `NAME_i_` prefixes for nested groups) — the same naming this
 * generator's XML output uses, and thus what a round-tripped .mm.yml import will name them.
 * Exported so the Consistency Check's register cross-check (registerCrossCheck.ts) can flatten
 * the SSOT side identically before comparing against a parsed component.xml's already-flat
 * registers.
 */
export function flattenRegisters(
  registers: NormalizedRegister[],
  baseOffset: number,
  prefix: string,
  defaultRegBytes: number,
  out: FlatRegister[]
): void {
  for (const reg of registers) {
    const regName = reg.name || 'REG';
    const regOffset = baseOffset + reg.offset;

    if (reg.__kind === 'array') {
      const count = Math.max(1, reg.count ?? 1);
      const stride = reg.stride ?? defaultRegBytes;
      const children = reg.registers ?? [];
      // A banked array has one window: its registers appear once and carry no instance index.
      const indexed = count > 1 && !isBankedArray(reg);
      for (let i = 0; i < Math.min(count, addressInstances(reg)); i += 1) {
        const instanceOffset = regOffset + i * stride;
        if (children.length > 0) {
          const instancePrefix = indexed ? `${prefix}${regName}_${i}_` : `${prefix}${regName}_`;
          flattenRegisters(children, instanceOffset, instancePrefix, defaultRegBytes, out);
        } else {
          out.push({
            name: isBankedArray(reg) ? `${prefix}${regName}` : `${prefix}${regName}_${i}`,
            offset: instanceOffset,
            size: reg.size,
            access: reg.access,
            resetValue: reg.resetValue,
            description: reg.description,
            fields: reg.fields,
          });
        }
      }
      continue;
    }

    out.push({
      name: `${prefix}${regName}`,
      offset: regOffset,
      size: reg.size,
      access: reg.access,
      resetValue: reg.resetValue,
      description: reg.description,
      fields: reg.fields,
    });
  }
}

/**
 * Determine an address block's `<spirit:range>` (mandatory in IP-XACT). Prefer
 * the authored range; otherwise compute the byte extent spanned by its
 * registers so the block is at least large enough to hold them.
 */
function resolveBlockRange(
  block: NormalizedAddressBlock,
  flat: FlatRegister[],
  defaultRegBytes: number
): number {
  if (typeof block.range === 'number' && block.range > 0) {
    return block.range;
  }
  if (typeof block.range === 'string') {
    const parsed = parseSizeString(block.range);
    if (parsed !== null && parsed > 0) {
      return parsed;
    }
  }
  let extent = 0;
  for (const reg of flat) {
    const regBytes = reg.size > 0 ? Math.max(1, Math.floor(reg.size / 8)) : defaultRegBytes;
    extent = Math.max(extent, reg.offset + regBytes);
  }
  return extent > 0 ? extent : defaultRegBytes;
}

function renderMemoryMaps(maps: NormalizedMemoryMap[]): string[] {
  const lines: string[] = [];
  lines.push('  <spirit:memoryMaps>');
  for (const map of maps) {
    if ((map.addressBlocks ?? []).length === 0) {
      continue;
    }
    lines.push('    <spirit:memoryMap>');
    lines.push(`      <spirit:name>${x(map.name)}</spirit:name>`);
    for (const block of map.addressBlocks) {
      lines.push(...renderAddressBlock(block));
    }
    lines.push('    </spirit:memoryMap>');
  }
  lines.push('  </spirit:memoryMaps>');
  return lines;
}

function renderAddressBlock(block: NormalizedAddressBlock): string[] {
  const regWidth = block.defaultRegWidth > 0 ? block.defaultRegWidth : 32;
  const defaultRegBytes = Math.max(1, Math.floor(regWidth / 8));

  const flat: FlatRegister[] = [];
  flattenRegisters(block.registers ?? [], 0, '', defaultRegBytes, flat);

  const range = resolveBlockRange(block, flat, defaultRegBytes);

  const lines: string[] = [];
  lines.push('      <spirit:addressBlock>');
  lines.push(`        <spirit:name>${x(block.name)}</spirit:name>`);
  lines.push(
    `        <spirit:baseAddress spirit:format="long">${block.baseAddress}</spirit:baseAddress>`
  );
  lines.push(`        <spirit:range spirit:format="long">${range}</spirit:range>`);
  lines.push(`        <spirit:width spirit:format="long">${regWidth}</spirit:width>`);
  lines.push(`        <spirit:usage>${x(block.usage || 'register')}</spirit:usage>`);
  for (const reg of flat) {
    lines.push(...renderRegister(reg, regWidth));
  }
  lines.push('      </spirit:addressBlock>');
  return lines;
}

function renderRegister(reg: FlatRegister, regWidth: number): string[] {
  const size = reg.size > 0 ? reg.size : regWidth;
  const offsetHex = `0x${reg.offset.toString(16).toUpperCase()}`;
  const lines: string[] = [];
  lines.push('        <spirit:register>');
  lines.push(`          <spirit:name>${x(reg.name)}</spirit:name>`);
  if (reg.description) {
    lines.push(`          <spirit:description>${x(reg.description)}</spirit:description>`);
  }
  lines.push(`          <spirit:addressOffset>${offsetHex}</spirit:addressOffset>`);
  lines.push(`          <spirit:size spirit:format="long">${size}</spirit:size>`);
  lines.push(`          <spirit:access>${registerSpiritAccess(reg)}</spirit:access>`);
  // IP-XACT 1685-2009 expresses reset at the register level only (field-level
  // reset is a 1685-2014 feature). Compose the register reset word from the
  // register's own reset value OR'd with each field reset shifted to its bit
  // offset. <spirit:reset> sits after <spirit:access> and before the fields.
  const resetValue = composeRegisterReset(reg, Math.max(size, regWidth));
  if (resetValue !== BigInt(0)) {
    lines.push('          <spirit:reset>');
    lines.push(
      `            <spirit:value spirit:format="long">0x${resetValue.toString(16).toUpperCase()}</spirit:value>`
    );
    lines.push('          </spirit:reset>');
  }
  for (const field of reg.fields) {
    lines.push(...renderField(field));
  }
  lines.push('        </spirit:register>');
  return lines;
}

/**
 * Combine a register's reset value with its fields' reset values into a single
 * reset word. Field resets are shifted to their bit offsets and OR'd in, on top
 * of any register-level reset; OR (not add) keeps it idempotent when the
 * register-level value already encodes the field bits. Computed with BigInt so
 * 64-bit+ registers never suffer 32-bit shift wraparound or float rounding, and
 * widened to cover the block's default register width and every authored field
 * bit range (even when a register omits explicit `size`, see #333).
 */
function composeRegisterReset(reg: FlatRegister, fallbackWidth: number): bigint {
  const maxFieldBit = reg.fields.reduce(
    (max, field) => Math.max(max, field.offset + Math.max(1, field.width)),
    0
  );
  const width = Math.max(reg.size > 0 ? reg.size : fallbackWidth, fallbackWidth, maxFieldBit);
  const widthMask = (BigInt(1) << BigInt(width)) - BigInt(1);
  let reset = reg.resetValue > 0 ? BigInt(Math.trunc(reg.resetValue)) & widthMask : BigInt(0);
  for (const field of reg.fields) {
    if (field.resetValue) {
      const fieldMask =
        field.width > 0 ? (BigInt(1) << BigInt(field.width)) - BigInt(1) : widthMask;
      const fieldBits = BigInt(Math.trunc(field.resetValue)) & fieldMask;
      reset = (reset | (fieldBits << BigInt(field.offset))) & widthMask;
    }
  }
  return reset;
}

function renderField(field: NormalizedField): string[] {
  const width = field.width > 0 ? field.width : 1;
  const lines: string[] = [];
  lines.push('          <spirit:field>');
  lines.push(`            <spirit:name>${x(field.name)}</spirit:name>`);
  if (field.description) {
    lines.push(`            <spirit:description>${x(field.description)}</spirit:description>`);
  }
  lines.push(`            <spirit:bitOffset>${field.offset}</spirit:bitOffset>`);
  lines.push(`            <spirit:bitWidth spirit:format="long">${width}</spirit:bitWidth>`);
  lines.push(`            <spirit:access>${toSpiritAccess(field.access)}</spirit:access>`);
  lines.push('          </spirit:field>');
  return lines;
}

function renderViews(
  entityName: string,
  subcores: SubcoreRef[] = [],
  isSv = false,
  xguiChecksum?: string
): string[] {
  function view(
    viewName: string,
    displayName: string,
    envId: string,
    mainFileSetRef: string,
    language?: string,
    extraFileSetRefs: string[] = [],
    viewChecksum?: string
  ): string[] {
    const out: string[] = [];
    out.push('      <spirit:view>');
    out.push(`        <spirit:name>${x(viewName)}</spirit:name>`);
    out.push(`        <spirit:displayName>${x(displayName)}</spirit:displayName>`);
    out.push(`        <spirit:envIdentifier>${x(envId)}</spirit:envIdentifier>`);
    if (language) {
      out.push(`        <spirit:language>${x(language)}</spirit:language>`);
      out.push(`        <spirit:modelName>${x(entityName)}</spirit:modelName>`);
    }
    for (const fsRef of extraFileSetRefs) {
      out.push('        <spirit:fileSetRef>');
      out.push(`          <spirit:localName>${x(fsRef)}</spirit:localName>`);
      out.push('        </spirit:fileSetRef>');
    }
    out.push('        <spirit:fileSetRef>');
    out.push(`          <spirit:localName>${x(mainFileSetRef)}</spirit:localName>`);
    out.push('        </spirit:fileSetRef>');
    if (viewChecksum) {
      out.push('        <spirit:parameters>');
      out.push('          <spirit:parameter>');
      out.push('            <spirit:name>viewChecksum</spirit:name>');
      out.push(`            <spirit:value>${x(viewChecksum)}</spirit:value>`);
      out.push('          </spirit:parameter>');
      out.push('        </spirit:parameters>');
    }
    out.push('      </spirit:view>');
    return out;
  }

  const synthViewName = 'xilinx_anylanguagesynthesis';
  const simViewName = 'xilinx_anylanguagebehavioralsimulation';
  const language = isSv ? 'verilog' : 'VHDL';

  const synthRefs = subcores.map((ref) => {
    const v = parseVlnv(ref.vlnv);
    return `${synthViewName}_${makeRefFileSetSuffix(v)}__ref_view_fileset`;
  });
  const simRefs = subcores.map((ref) => {
    const v = parseVlnv(ref.vlnv);
    return `${simViewName}_${makeRefFileSetSuffix(v)}__ref_view_fileset`;
  });

  const lines: string[] = [];
  lines.push('    <spirit:views>');
  lines.push(
    ...view(
      synthViewName,
      'Synthesis',
      ':vivado.xilinx.com:synthesis',
      `${synthViewName}_view_fileset`,
      language,
      synthRefs
    )
  );
  lines.push(
    ...view(
      simViewName,
      'Simulation',
      ':vivado.xilinx.com:simulation',
      `${simViewName}_view_fileset`,
      language,
      simRefs
    )
  );
  lines.push(
    ...view(
      'xilinx_xpgui',
      'UI Layout',
      ':vivado.xilinx.com:xgui.ui',
      'xilinx_xpgui_view_fileset',
      undefined,
      [],
      xguiChecksum
    )
  );
  lines.push('    </spirit:views>');
  return lines;
}

/**
 * Resolves a port width that may be a literal number, a parameter name,
 * or an arithmetic expression (e.g. "AxiDataWidth_g/8") to a concrete integer
 * using the IP's parameter default values.
 */
function resolveWidth(
  width: number | string | undefined,
  parameters: Array<{ name?: string; value?: unknown; defaultValue?: unknown }>
): number {
  if (typeof width === 'number') {
    return width;
  }
  if (typeof width === 'string') {
    const defaults: Record<string, number> = {};
    for (const p of parameters) {
      if (p.name) {
        const v = Number(p.value ?? p.defaultValue);
        if (!isNaN(v)) {
          defaults[String(p.name)] = v;
        }
      }
    }
    const result = evalWidthExpr(width, defaults);
    if (result !== undefined && result > 0) {
      return result;
    }
  }
  return 1;
}

function renderPorts(
  clocks: Array<{ name?: string }>,
  resets: Array<{ name?: string; polarity?: string }>,
  busInterfaces: BusInterfaceDef[],
  userPorts: Array<{ name?: string; direction?: string; width?: number | string }>,
  interrupts: Array<{ name: string; direction: string }>,
  _busDefinitions: BusDefinitions,
  busLibrary: NormalizedBusLibrary,
  isSv = false,
  parameters: Array<{ name?: string; value?: unknown; defaultValue?: unknown }> = []
): string[] {
  const portLines: string[] = [];
  const paramNames = parameters.map((p) => String(p.name ?? ''));

  for (const clock of clocks) {
    if (!clock.name) {
      continue;
    }
    portLines.push(...renderModelPort(clock.name, 'in', 1, isSv));
  }

  for (const reset of resets) {
    if (!reset.name) {
      continue;
    }
    portLines.push(...renderModelPort(reset.name, 'in', 1, isSv));
  }

  for (const iface of busInterfaces) {
    const typedParams = parameters
      .filter((p): p is { name: string; value?: number | string } => typeof p.name === 'string')
      .map((p) => {
        const v = p.value ?? (p as Record<string, unknown>).defaultValue;
        return {
          name: p.name,
          value: typeof v === 'number' || typeof v === 'string' ? v : undefined,
        };
      });
    const contractResolution = resolveBusInterface({
      busInterface: iface as unknown as BusInterface,
      busIndex: 0,
      parameters: parameters as unknown as Parameter[],
      library: busLibrary,
    });
    // Authored conduits remain a separate literal projection. Their mapped physical
    // ports still need matching model declarations, but must not pass through the
    // canonical recognized-bus projection or acquire inferred polarity semantics.
    if (iface.conduitPorts && iface.conduitPorts.length > 0) {
      const conduitPorts = getActiveBusPortsFromDefinition(
        iface.conduitPorts as BusPortDefinition[],
        iface.useOptionalPorts ?? [],
        String(iface.physicalPrefix ?? ''),
        String(iface.mode ?? 'conduit').toLowerCase(),
        iface.portWidthOverrides ?? {},
        typedParams,
        iface.portNameOverrides,
        iface.absentPorts
      );
      for (const port of conduitPorts) {
        portLines.push(
          ...renderModelPort(
            String(port.name),
            String(port.direction),
            Number(port.width),
            isSv,
            port.width_expr ? String(port.width_expr) : undefined,
            paramNames
          )
        );
      }
      continue;
    }
    const dataLane = resolveDataLane(contractResolution, iface);
    const activePorts = projectResolvedBusPorts(
      contractResolution.activePorts,
      String(iface.physicalPrefix ?? ''),
      parameters as unknown as Parameter[],
      {
        endianness: iface.endianness === 'big' ? 'big' : 'little',
        laneWidth: dataLane.width,
        laneKind: dataLane.kind,
      }
    ).map((port) => ({
      name: port.name,
      direction: port.direction,
      width: port.width,
      width_expr: port.widthExpr,
    }));
    if (activePorts.length === 0 && !contractResolution.match) {
      for (const pm of iface.rawPortMaps ?? []) {
        portLines.push(...renderModelPort(pm.physical, pm.direction, pm.width, isSv));
      }
      continue;
    }
    for (const port of activePorts) {
      portLines.push(
        ...renderModelPort(
          String(port.name),
          String(port.direction),
          Number(port.width),
          isSv,
          port.width_expr ? String(port.width_expr) : undefined,
          paramNames
        )
      );
    }
  }

  for (const port of userPorts) {
    if (!port.name) {
      continue;
    }
    const rawWidth = port.width;
    const resolvedWidth = resolveWidth(rawWidth, parameters);
    const widthParamName = typeof rawWidth === 'string' ? rawWidth : undefined;
    portLines.push(
      ...renderModelPort(
        String(port.name),
        String(port.direction ?? 'in'),
        resolvedWidth,
        isSv,
        widthParamName,
        paramNames
      )
    );
  }

  for (const intr of interrupts) {
    if (!intr.name) {
      continue;
    }
    portLines.push(...renderModelPort(intr.name, intr.direction === 'in' ? 'in' : 'out', 1, isSv));
  }

  // Spirit XSD requires ports to be absent when empty
  if (portLines.length === 0) {
    return [];
  }
  return ['    <spirit:ports>', ...portLines, '    </spirit:ports>'];
}

/** The IP-XACT XPATH dependency for a parameter expression, or IPXACT_UNSUPPORTED. */
function buildIpxactDependency(expression: string, paramNames: string[]): string {
  const upperParamNames = paramNames.map((p) => p.toUpperCase());
  const ast = parse(expression);
  return ast
    ? serialize(ast, 'ipxact', {
        paramRef: (name) => {
          const upper = name.toUpperCase();
          return upperParamNames.includes(upper)
            ? `spirit:decode(id(&apos;MODELPARAM_VALUE.${upper}&apos;))`
            : name;
        },
      }).code
    : IPXACT_UNSUPPORTED;
}

function renderModelPort(
  name: string,
  direction: string,
  width: number,
  isSv = false,
  widthParamName?: string,
  paramNames: string[] = []
): string[] {
  const isVector = widthParamName !== undefined || width > 1;
  const lines: string[] = [];
  lines.push('      <spirit:port>');
  lines.push(`        <spirit:name>${x(name)}</spirit:name>`);
  lines.push('        <spirit:wire>');
  lines.push(`          <spirit:direction>${x(direction)}</spirit:direction>`);
  if (isVector) {
    lines.push('          <spirit:vector>');
    if (widthParamName) {
      if (/^\w+$/.test(widthParamName)) {
        // Simple parameter name: reference via MODELPARAM_VALUE
        const paramUpper = widthParamName.toUpperCase();
        lines.push(
          `            <spirit:left spirit:format="long" spirit:resolve="dependent" spirit:dependency="(spirit:decode(id(&apos;MODELPARAM_VALUE.${paramUpper}&apos;)) - 1)">${width - 1}</spirit:left>`
        );
      } else {
        // Complex expression (e.g. "AxiDataWidth_g/8" or "clog2(DEPTH)"): expand
        // to an IP-XACT XPATH dependency, substituting each known parameter with
        // its spirit:decode(id('MODELPARAM_VALUE.NAME')) form (UG1118).
        const dependency = buildIpxactDependency(widthParamName, paramNames);
        if (dependency === IPXACT_UNSUPPORTED) {
          // No parameterized XPATH form (e.g. max/min, or an unparseable
          // expression) — fall back to the resolved literal width.
          lines.push(`            <spirit:left spirit:format="long">${width - 1}</spirit:left>`);
        } else {
          lines.push(
            `            <spirit:left spirit:format="long" spirit:resolve="dependent" spirit:dependency="(${dependency} - 1)">${width - 1}</spirit:left>`
          );
        }
      }
    } else {
      lines.push(`            <spirit:left spirit:format="long">${width - 1}</spirit:left>`);
    }
    lines.push('            <spirit:right spirit:format="long">0</spirit:right>');
    lines.push('          </spirit:vector>');
  }
  lines.push('          <spirit:wireTypeDefs>');
  lines.push('            <spirit:wireTypeDef>');
  const typeName = isSv ? 'wire' : isVector ? 'std_logic_vector' : 'std_logic';
  lines.push(`              <spirit:typeName>${typeName}</spirit:typeName>`);
  lines.push('              <spirit:viewNameRef>xilinx_anylanguagesynthesis</spirit:viewNameRef>');
  lines.push(
    '              <spirit:viewNameRef>xilinx_anylanguagebehavioralsimulation</spirit:viewNameRef>'
  );
  lines.push('            </spirit:wireTypeDef>');
  lines.push('          </spirit:wireTypeDefs>');
  lines.push('        </spirit:wire>');
  lines.push('      </spirit:port>');
  return lines;
}

function toIpXactDataType(pType: string): string {
  switch (pType) {
    case 'natural':
    case 'positive':
      return 'integer';
    default:
      return pType;
  }
}

function renderModelParameters(parameters: ParameterDef[]): string[] {
  if (parameters.length === 0) {
    return [];
  }
  const lines: string[] = [];
  lines.push('    <spirit:modelParameters>');
  for (const param of parameters) {
    if (!param.name) {
      continue;
    }
    const pName = String(param.name);
    const pType = String(param.dataType ?? 'integer').toLowerCase();
    const ipXactType = toIpXactDataType(pType);
    const { format, defaultValue } = paramSpiritFormat(pType);
    const value =
      param.value !== undefined && param.value !== null ? String(param.value) : defaultValue;
    const isInteger = format === 'long';
    const displayName = param.displayName ? String(param.displayName) : pName;
    lines.push(
      `      <spirit:modelParameter xsi:type="spirit:nameValueTypeType" spirit:dataType="${x(ipXactType)}">`
    );
    lines.push(`        <spirit:name>${x(pName)}</spirit:name>`);
    lines.push(`        <spirit:displayName>${x(displayName)}</spirit:displayName>`);
    const hasChoices = Array.isArray(param.allowedValues) && param.allowedValues.length > 0;
    if (isInteger) {
      const rangeTypeAttr = !hasChoices ? ' spirit:rangeType="long"' : '';
      lines.push(
        `        <spirit:value spirit:format="${format}" spirit:resolve="generated" spirit:id="MODELPARAM_VALUE.${x(pName.toUpperCase())}"${rangeTypeAttr}>${x(value)}</spirit:value>`
      );
    } else {
      lines.push(
        `        <spirit:value spirit:format="${format}" spirit:resolve="generated" spirit:id="MODELPARAM_VALUE.${x(pName.toUpperCase())}">${x(value)}</spirit:value>`
      );
    }
    lines.push('      </spirit:modelParameter>');
  }
  lines.push('    </spirit:modelParameters>');
  return lines;
}

function renderFileSets(
  rtlFiles: string[],
  simFiles: string[],
  xguiFile: string,
  subcores: SubcoreRef[] = [],
  isSv = false,
  xguiChecksum?: string,
  getVhdlVersion?: (filePath: string) => string | undefined
): string[] {
  const synthViewName = 'xilinx_anylanguagesynthesis';
  const simViewName = 'xilinx_anylanguagebehavioralsimulation';
  const renderFile = isSv ? renderSvFile : (f: string) => renderVhdlFile(f, getVhdlVersion?.(f));

  const lines: string[] = [];
  lines.push('  <spirit:fileSets>');

  lines.push('    <spirit:fileSet>');
  lines.push(`      <spirit:name>${synthViewName}_view_fileset</spirit:name>`);
  for (const f of rtlFiles) {
    lines.push(...renderFile(f));
  }
  lines.push('    </spirit:fileSet>');

  lines.push('    <spirit:fileSet>');
  lines.push(`      <spirit:name>${simViewName}_view_fileset</spirit:name>`);
  for (const f of simFiles) {
    lines.push(...renderFile(f));
  }
  lines.push('    </spirit:fileSet>');

  lines.push('    <spirit:fileSet>');
  lines.push('      <spirit:name>xilinx_xpgui_view_fileset</spirit:name>');
  lines.push('      <spirit:file>');
  lines.push(`        <spirit:name>${x(xguiFile)}</spirit:name>`);
  lines.push('        <spirit:fileType>tclSource</spirit:fileType>');
  if (xguiChecksum) {
    lines.push(`        <spirit:userFileType>CHECKSUM_${xguiChecksum}</spirit:userFileType>`);
  }
  lines.push('        <spirit:userFileType>XGUI_VERSION_2</spirit:userFileType>');
  lines.push('      </spirit:file>');
  lines.push('    </spirit:fileSet>');

  for (const ref of subcores) {
    const v = parseVlnv(ref.vlnv);
    const suffix = makeRefFileSetSuffix(v);
    for (const prefix of [synthViewName, simViewName]) {
      lines.push('    <spirit:fileSet>');
      lines.push(`      <spirit:name>${prefix}_${suffix}__ref_view_fileset</spirit:name>`);
      lines.push('      <spirit:vendorExtensions>');
      lines.push('        <xilinx:subCoreRef>');
      lines.push(
        `          <xilinx:componentRef xilinx:vendor="${x(v.vendor)}" xilinx:library="${x(v.library)}" xilinx:name="${x(v.name)}" xilinx:version="${x(v.version)}">`
      );
      lines.push('            <xilinx:mode xilinx:name="create_mode"/>');
      lines.push('          </xilinx:componentRef>');
      lines.push('        </xilinx:subCoreRef>');
      lines.push('      </spirit:vendorExtensions>');
      lines.push('    </spirit:fileSet>');
    }
  }

  lines.push('  </spirit:fileSets>');
  return lines;
}

function renderVhdlFile(filePath: string, version?: string): string[] {
  const lines = ['      <spirit:file>', `        <spirit:name>${x(filePath)}</spirit:name>`];
  if (version === '93' || version === '87') {
    // Explicit opt-out of VHDL-2008 — register as plain vhdlSource (Vivado's VHDL-93 default).
    lines.push('        <spirit:fileType>vhdlSource</spirit:fileType>');
  } else {
    // Vivado-native per-file version marker (spirit-1685-2009 has no versioned fileType
    // enum values, so the version lives in userFileType). Unset version defaults to 2008,
    // matching the VHDL standard IPCraft's own generated RTL and OOC synthesis already use.
    lines.push(
      `        <spirit:userFileType>vhdlSource-${version ?? '2008'}</spirit:userFileType>`
    );
  }
  lines.push('      </spirit:file>');
  return lines;
}

function renderSvFile(filePath: string): string[] {
  return [
    '      <spirit:file>',
    `        <spirit:name>${x(filePath)}</spirit:name>`,
    '        <spirit:fileType>systemVerilogSource</spirit:fileType>',
    '      </spirit:file>',
  ];
}

function paramSpiritFormat(pType: string): { format: string; defaultValue: string } {
  switch (pType) {
    case 'integer':
    case 'natural':
    case 'positive':
      return { format: 'long', defaultValue: '0' };
    case 'boolean':
      return { format: 'bool', defaultValue: 'false' };
    case 'real':
      return { format: 'float', defaultValue: '0.0' };
    default:
      return { format: 'string', defaultValue: '' };
  }
}

function renderParameters(entityName: string, parameters: ParameterDef[]): string[] {
  const lines: string[] = [];
  lines.push('  <spirit:parameters>');

  for (const param of parameters) {
    if (!param.name) {
      continue;
    }
    const pName = String(param.name);
    const pType = String(param.dataType ?? 'integer').toLowerCase();
    const { format, defaultValue } = paramSpiritFormat(pType);
    const value =
      param.value !== undefined && param.value !== null ? String(param.value) : defaultValue;
    const paramId = `PARAM_VALUE.${pName.toUpperCase()}`;
    const isInteger = format === 'long';
    const displayName = param.displayName ? String(param.displayName) : pName;
    lines.push('    <spirit:parameter>');
    lines.push(`      <spirit:name>${x(pName)}</spirit:name>`);
    lines.push(`      <spirit:displayName>${x(displayName)}</spirit:displayName>`);
    if (param.description) {
      lines.push(`      <spirit:description>${x(param.description)}</spirit:description>`);
    }
    const choicesList = param.allowedValues;
    const hasChoices = Array.isArray(choicesList) && choicesList.length > 0;
    const choiceRefAttr = hasChoices ? ` spirit:choiceRef="choice_${pName}"` : '';
    const minAttr =
      !hasChoices && param.min !== undefined && param.min !== null
        ? ` spirit:minimum="${param.min}"`
        : '';
    const maxAttr =
      !hasChoices && param.max !== undefined && param.max !== null
        ? ` spirit:maximum="${param.max}"`
        : '';
    // spirit:rangeType and spirit:choiceRef are mutually exclusive in IP-XACT
    const rangeTypeAttr = isInteger && !hasChoices ? ' spirit:rangeType="long"' : '';

    if (isInteger) {
      lines.push(
        `      <spirit:value spirit:format="${format}" spirit:resolve="user" spirit:id="${x(paramId)}"${minAttr}${maxAttr}${rangeTypeAttr}${choiceRefAttr}>${x(value)}</spirit:value>`
      );
    } else {
      lines.push(
        `      <spirit:value spirit:format="${format}" spirit:resolve="user" spirit:id="${x(paramId)}"${choiceRefAttr}>${x(value)}</spirit:value>`
      );
    }
    lines.push('    </spirit:parameter>');
  }

  lines.push('    <spirit:parameter>');
  lines.push('      <spirit:name>Component_Name</spirit:name>');
  lines.push(
    `      <spirit:value spirit:resolve="user" spirit:id="PARAM_VALUE.Component_Name" spirit:order="1">${x(entityName)}</spirit:value>`
  );
  lines.push('    </spirit:parameter>');

  lines.push('  </spirit:parameters>');
  return lines;
}

function renderChoices(resetsCount: number, parameters: ParameterDef[] = []): string[] {
  const lines: string[] = [];
  lines.push('  <spirit:choices>');
  if (resetsCount > 0) {
    lines.push(
      '    <spirit:choice>',
      '      <spirit:name>choice_list_9d8b0d81</spirit:name>',
      '      <spirit:enumeration>ACTIVE_HIGH</spirit:enumeration>',
      '      <spirit:enumeration>ACTIVE_LOW</spirit:enumeration>',
      '    </spirit:choice>'
    );
  }
  for (const param of parameters) {
    const choicesList = param.allowedValues;
    if (Array.isArray(choicesList) && choicesList.length > 0) {
      lines.push('    <spirit:choice>');
      lines.push(`      <spirit:name>choice_${param.name}</spirit:name>`);
      for (const val of choicesList) {
        lines.push(`      <spirit:enumeration>${val}</spirit:enumeration>`);
      }
      lines.push('    </spirit:choice>');
    }
  }
  lines.push('  </spirit:choices>');
  return lines;
}

function renderVendorExtensions(displayName: string, xilinxVersion: string): string[] {
  const families = [
    'virtex7',
    'qvirtex7',
    'versal',
    'kintex7',
    'kintex7l',
    'qkintex7',
    'qkintex7l',
    'akintex7',
    'artix7',
    'artix7l',
    'aartix7',
    'qartix7',
    'zynq',
    'qzynq',
    'azynq',
    'spartan7',
    'aspartan7',
    'virtexu',
    'zynquplus',
    'virtexuplus',
    'virtexuplusHBM',
    'virtexuplus58g',
    'kintexuplus',
    'artixuplus',
    'kintexu',
  ];

  const lines: string[] = [];
  lines.push('  <spirit:vendorExtensions>');
  lines.push('    <xilinx:coreExtensions>');
  lines.push('      <xilinx:supportedFamilies>');
  for (const family of families) {
    lines.push(`        <xilinx:family xilinx:lifeCycle="Production">${x(family)}</xilinx:family>`);
  }
  lines.push('      </xilinx:supportedFamilies>');
  lines.push('      <xilinx:taxonomies>');
  lines.push('        <xilinx:taxonomy>/UserIP</xilinx:taxonomy>');
  lines.push('      </xilinx:taxonomies>');
  lines.push(`      <xilinx:displayName>${x(displayName)}</xilinx:displayName>`);
  lines.push('      <xilinx:coreRevision>1</xilinx:coreRevision>');
  lines.push('    </xilinx:coreExtensions>');
  lines.push('    <xilinx:packagingInfo>');
  lines.push(`      <xilinx:xilinxVersion>${x(xilinxVersion)}</xilinx:xilinxVersion>`);
  lines.push('    </xilinx:packagingInfo>');
  lines.push('  </spirit:vendorExtensions>');
  return lines;
}

// ── Utility helpers ───────────────────────────────────────────────────────────

function makeRefFileSetSuffix(v: {
  vendor: string;
  library: string;
  name: string;
  version: string;
}): string {
  return [v.vendor, v.library, v.name, v.version]
    .map((s) => s.replace(/[^a-zA-Z0-9]/g, '_'))
    .join('_');
}

function x(str: string): string {
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function modeToXmlTag(mode: string): string {
  switch (mode) {
    case 'master':
      return 'master';
    case 'source':
      return 'master';
    case 'sink':
      return 'slave';
    default:
      return 'slave';
  }
}

function normalizeFilePath(p: string): string {
  return p.replace(/^(\.\.?\/)+/, '');
}

function buildVhdlVersionLookup(ipCore: IpCoreData): (filePath: string) => string | undefined {
  const fileSets = (ipCore as Record<string, unknown>).fileSets as
    | Array<{ files?: Array<{ path?: string; type?: string; version?: string }> }>
    | undefined;
  const versionByPath = new Map<string, string>();
  if (Array.isArray(fileSets)) {
    for (const fs of fileSets) {
      for (const f of fs.files ?? []) {
        if (f.type === 'vhdl' && f.path && f.version) {
          versionByPath.set(normalizeFilePath(f.path), String(f.version));
        }
      }
    }
  }
  return (filePath: string) => versionByPath.get(normalizeFilePath(filePath));
}

export async function getFileSetPaths(
  ipCore: IpCoreData,
  fileSetName: string,
  prefix: string,
  ipCoreDir: string | undefined
): Promise<string[] | null> {
  const fileSets = (ipCore as Record<string, unknown>).fileSets as
    | Array<{ name?: string; files?: Array<{ path?: string; type?: string }> }>
    | undefined;
  if (!Array.isArray(fileSets)) {
    return null;
  }
  const match = fileSets.find((fs) => fs.name === fileSetName);
  if (!match?.files) {
    return null;
  }

  if (ipCoreDir === undefined) {
    // No file content available — preserve the user's declared fileSets order.
    return match.files.map((f) => `${prefix}${f.path ?? ''}`);
  }

  const resolved = await resolveFileSetRtlFiles(ipCore, ipCoreDir, fileSetName);
  return resolved.map((f) => `${prefix}${f.path}`);
}
