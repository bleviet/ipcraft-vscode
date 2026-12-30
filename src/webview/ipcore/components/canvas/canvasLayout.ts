import type { IpCore, BusInterface } from '../../../types/ipCore';
import type { BusPortDef } from '../../utils/busLibrary';
import type { BusDefinitionLookup } from '../../utils/protocolMatcher';
import {
  resolveEffectivePortPolarity,
  resolveInterfaceRole,
  resolvePhysicalSuffix,
  type BusInterfaceResolution,
  type PortPolarity,
} from '../../../../shared/busContracts';

// --- Constants ---

/** Vertical spacing between port stubs */
export const PORT_PITCH = 36;

/** Description section geometry */
const DESC_CHARS_PER_LINE = 36;
const DESC_LINE_HEIGHT = 13;
const DESC_PADDING_TOP = 10;
const DESC_PADDING_BOTTOM = 12;

/** Padding above the first port and below the last */
export const EDGE_PADDING = 24;

/**
 * Minimum Y-offset (relative to blockY) at which the first port may be placed.
 * The block header contains the core name (y+15), vendor (y+42), and library (y+62).
 * 82 keeps a comfortable gap below that text. Wrapped titles and author subtitles
 * add their row heights so ports shift down below them.
 */
const BLOCK_HEADER_HEIGHT = 82;

/** Extra header height when a long core title places its version on a second line. */
export const WRAPPED_TITLE_ROW_HEIGHT = 16;

/** Extra header height when an author subtitle row is present. */
export const AUTHOR_ROW_HEIGHT = 20;

/** Minimum block height (even with zero ports) */
export const MIN_BLOCK_HEIGHT = 124;

/** Horizontal block width */
export const BLOCK_WIDTH = 280;

/**
 * Maximum single-line title length that keeps the 13px semibold title inside the block. The title
 * font is proportional, so this holds for typical identifiers; a title of only wide capitals
 * (W, M) can still overflow.
 */
const CORE_TITLE_MAX_CHARS = 31;

/** How far port stubs extend from the block edge */
export const STUB_LENGTH = 48;

/** Horizontal margin around the block (for stub space + labels) */
export const CANVAS_MARGIN_X = 280;

/** Vertical margin above/below the block */
export const CANVAS_MARGIN_Y = 40;

// --- Types ---

export type PortKind = 'clock' | 'reset' | 'port' | 'bus' | 'interrupt';
export type PortSide = 'left' | 'right' | 'bottom';

export interface LayoutPort {
  /** Stable identifier: `clock:0`, `reset:1`, `port:3`, `bus:2` */
  id: string;
  x: number;
  y: number;
  side: PortSide;
  kind: PortKind;
  label: string;
  widthLabel: string;
  /** For buses: protocol short name and mode badge */
  protocol?: string;
  mode?: string;
  /** For array buses: replication count (>1 means this interface is an array) */
  arrayCount?: number;
  /** For single slave memory-mapped buses: the assigned memory map name */
  memoryMapRef?: string;
  /** Signal direction (absent for bus bundles — use mode badge instead) */
  direction?: 'in' | 'out' | 'inout';
  /** Reset assertion level; only present when kind is reset. */
  polarity?: 'activeHigh' | 'activeLow';
  /** Interrupt assertion/edge sensitivity; only present when kind is interrupt. */
  sensitivity?: 'LEVEL_HIGH' | 'LEVEL_LOW' | 'EDGE_RISING' | 'EDGE_FALLING';
  /** Original data reference */
  data: unknown;
  /** Index into ipCore.clocks for this port's clock domain, or -1 */
  clockDomainIdx: number;
}

/** A dependency entry rendered inside the block body */
export interface LayoutSubcoreDep {
  /** Index into ipCore.subcores */
  index: number;
  /** Full VLNV string, e.g. `xilinx.com:ip:fifo_generator:13.2` */
  vlnv: string;
  /** Short display name: just the name segment of the VLNV */
  shortName: string;
  /** Absolute Y centre of this row in canvas coordinates */
  y: number;
}

/** An individual signal port of an expanded bus interface */
export interface LayoutSubPort {
  /** Stable ID: `bus:0:AWADDR` */
  id: string;
  /** ID of the parent bus bundle: `bus:0` */
  parentBusId: string;
  x: number;
  y: number;
  side: PortSide;
  /** Logical signal name, e.g. `AWADDR` */
  name: string;
  /** Effective vendor interface role shown on the canvas, e.g. `read_n`. */
  interfaceRole: string;
  /** Width label e.g. `[31:0]` or empty string */
  widthLabel: string;
  direction?: 'in' | 'out' | 'inout';
  presence: 'required' | 'optional';
  /** true = required port OR optional port in useOptionalPorts */
  active: boolean;
  /** true = required port that is absent from the user's HDL source */
  absent: boolean;
  /** Physical port prefix from the bus interface (e.g. `s_axi_`) */
  physicalPrefix: string;
  /** Literal override or contract-derived physical suffix for the effective role. */
  physicalSuffix?: string;
  /** Effective assertion level for contract-configurable ports. */
  polarity?: PortPolarity;
  /** Whether the normalized contract permits choosing the assertion level. */
  polarityConfigurable: boolean;
  /** Index into ipCore.clocks for this signal's clock domain, or -1 */
  clockDomainIdx: number;
}

/** A generic/parameter rendered inside the block body */
export interface LayoutParameter {
  index: number;
  name: string;
  /** Formatted default value, e.g. "32" or empty string */
  value: string;
}

export interface CanvasLayout {
  /** The central block rectangle (in canvas coordinates) */
  blockRect: { x: number; y: number; width: number; height: number };
  /** All ports positioned around the block */
  ports: LayoutPort[];
  /** Individual signals for expanded bus interfaces */
  subPorts: LayoutSubPort[];
  /** Total canvas size needed (for the SVG viewBox) */
  viewBox: { width: number; height: number };
  /** Core display name */
  coreName: string;
  /** One title line for short names; separate name and version lines for long names. */
  coreNameLines: string[];
  /** Vendor subtitle */
  vendorLabel: string;
  /** Library subtitle */
  libraryLabel: string;
  /** Author subtitle (empty when not set) */
  authorLabel: string;
  /** Generics rendered inside the block, below the separator */
  parameters: LayoutParameter[];
  /** Y of separator line above the generics section (only rendered when parameters.length > 0) */
  paramSeparatorY: number;
  /** Y of the clickable "Ports" header (separator + label) below the generics/deps sections, above where ports start (only rendered when there's at least one clock/reset/port/bus/interrupt) */
  portSeparatorY: number;
  /** Wrapped description lines (empty when no description) */
  descLines: string[];
  /** Y of separator above the description section (only relevant when descLines is non-empty) */
  descSeparatorY: number;
  /** Dependency subcores rendered inside the block, above the parameters section */
  subcoreDeps: LayoutSubcoreDep[];
  /** Y of separator line above the subcores section (only rendered when subcoreDeps.length > 0) */
  depSeparatorY: number;
}

// --- Helpers ---

function wrapText(text: string, maxChars: number): string[] {
  const words = text.split(/\s+/);
  const lines: string[] = [];
  let current = '';
  for (const word of words) {
    if (!current) {
      current = word;
    } else if (current.length + 1 + word.length <= maxChars) {
      current += ' ' + word;
    } else {
      lines.push(current);
      current = word;
    }
  }
  if (current) {
    lines.push(current);
  }
  return lines;
}

function formatWidth(w: number | string | undefined): string {
  if (w === undefined || w === 1) {
    return '';
  }
  if (typeof w === 'string') {
    return `[${w}]`;
  }
  return `[${w - 1}:0]`;
}

function busProtocolShortName(busType: string): string {
  const parts = busType.split(':');
  const name = parts.length >= 3 ? parts[2] : (parts[parts.length - 1] ?? busType);
  return name
    .split(/[_-]/)
    .filter(Boolean)
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join('-');
}

function modeLabel(mode: string): string {
  switch (mode) {
    case 'slave':
    case 'sink':
      return 'S';
    case 'master':
    case 'source':
      return 'M';
    case 'conduit':
      return '';
    default:
      return mode;
  }
}

/** Returns true if this interface belongs on the left side (slave/sink/conduit) */
function isLeftSide(
  bus: BusInterface,
  isContractConsumer?: (bus: BusInterface) => boolean | undefined
): boolean {
  const contractConsumer = isContractConsumer?.(bus);
  if (contractConsumer !== undefined) {
    return contractConsumer;
  }
  return bus.mode === 'slave' || bus.mode === 'sink' || bus.mode === 'conduit';
}

function isInputDirection(dir: string | undefined): boolean {
  return dir === 'in' || dir === 'input' || dir === undefined;
}

/** How many layout slots an item occupies (1 normally, 1 + visible ports if expanded bus) */
function itemSlots(
  item: { kind: PortKind; index: number; data: unknown },
  expandedBusIds: Set<string>,
  busPortLookup: (busType: string) => BusPortDef[] | null
): number {
  if (item.kind !== 'bus') {
    return 1;
  }
  const busId = `bus:${item.index}`;
  if (!expandedBusIds.has(busId)) {
    return 1;
  }
  const busData = item.data as {
    type?: string;
    associatedClock?: string | null;
    associatedReset?: string | null;
    conduitPorts?: Array<{ name: string }>;
  };

  // Conduit: slot count comes from conduitPorts array
  const isConduitMode =
    (busData.type ?? '').toLowerCase().includes('conduit') || Array.isArray(busData.conduitPorts);
  if (isConduitMode) {
    return 1 + (busData.conduitPorts?.length ?? 0);
  }

  const allPorts = busPortLookup(busData.type ?? '');
  if (!allPorts) {
    return 1;
  }
  const hasClock = !!busData.associatedClock;
  const hasReset = !!busData.associatedReset;
  const visibleCount = allPorts.filter((p) => {
    if (p.role === 'clock' && hasClock) {
      return false;
    }
    if (p.role === 'reset' && hasReset) {
      return false;
    }
    return true;
  }).length;
  return 1 + visibleCount;
}

/**
 * Resolve the `.mm.yml` import path for a bus interface's `memoryMapRef`.
 *
 * `ipCore.memoryMaps` has two schema-valid shapes: a single `{ import }` object
 * (one external map for the whole core, not tied to any interface name) or an
 * array of named `{ name, import? }` entries that interfaces reference by name.
 */
export function resolveMemoryMapImportPath(
  memoryMaps: unknown,
  refName: string | undefined | null
): string | undefined {
  if (!refName) {
    return undefined;
  }
  if (Array.isArray(memoryMaps)) {
    const entry = (memoryMaps as Array<Record<string, unknown>>).find(
      (m) => String(m.name ?? '') === refName
    );
    return entry?.import ? String(entry.import) : undefined;
  }
  return (memoryMaps as Record<string, unknown> | undefined)?.import as string | undefined;
}

// --- Main layout function ---

/**
 * Compute spatial positions for every port/bus around the IP core block.
 *
 * Placement rules:
 *  Left edge (top to bottom): clocks, resets, slave buses, input ports
 *  Right edge (top to bottom): master buses, output ports
 *  Bottom edge: bidirectional ports
 */
export function computeLayout(
  ipCore: IpCore,
  expandedBusIds: Set<string> = new Set(),
  busPortLookup: BusDefinitionLookup = () => null,
  description?: string,
  isContractConsumer?: (bus: BusInterface) => boolean | undefined,
  protocolLabel?: (busType: string) => string | undefined,
  busResolutionLookup?: (bus: BusInterface, busIndex: number) => BusInterfaceResolution | null
): CanvasLayout {
  const clocks = ipCore.clocks ?? [];
  const resets = ipCore.resets ?? [];
  const ports = ipCore.ports ?? [];
  const buses = ipCore.busInterfaces ?? [];
  const rawParameters = (ipCore.parameters ?? []) as unknown as Array<Record<string, unknown>>;
  const vlnv = ipCore.vlnv;
  const coreName = `${vlnv.name} v${vlnv.version}`;
  const coreNameLines =
    coreName.length > CORE_TITLE_MAX_CHARS ? [vlnv.name, `v${vlnv.version}`] : [coreName];
  const titleHeight = coreNameLines.length > 1 ? WRAPPED_TITLE_ROW_HEIGHT : 0;

  // Title wrapping and the optional author row push every later section down by the
  // same amount, keeping the header text and port area from overlapping.
  const authorLabel = ipCore.author ?? '';
  const hasAuthor = Boolean(authorLabel);
  const headerHeight = BLOCK_HEADER_HEIGHT + titleHeight + (hasAuthor ? AUTHOR_ROW_HEIGHT : 0);

  // Build the inline parameter list (shown inside the block, not as stubs)
  const layoutParameters: LayoutParameter[] = rawParameters.map((p, i) => {
    const defVal = p.defaultValue !== undefined ? p.defaultValue : p.value;
    const value =
      defVal !== undefined && defVal !== null && defVal !== '' ? String(defVal).slice(0, 10) : '';
    return { index: i, name: String(p.name ?? ''), value };
  });

  // Build the subcores section (Dependencies) shown inside the block above parameters
  const DEP_SEPARATOR_Y_OFFSET = headerHeight + 4; // separator from blockY (below VLNV/author header)
  const DEP_HEADER_HEIGHT = 26; // height occupied by separator line + "Dependencies" label
  const DEP_ROW_HEIGHT = 18;
  const DEP_AFTER_GAP = 8; // gap between last dep row and the parameter separator

  const rawSubcores = (ipCore.subcores ?? []) as Array<string | { vlnv: string; path?: string }>;
  const subcoreDeps: LayoutSubcoreDep[] = rawSubcores.map((s, i) => {
    const vlnv = typeof s === 'string' ? s : s.vlnv;
    const namePart = vlnv.split(':')[2] ?? vlnv;
    const rowCenterY =
      DEP_SEPARATOR_Y_OFFSET + DEP_HEADER_HEIGHT + i * DEP_ROW_HEIGHT + DEP_ROW_HEIGHT / 2;
    return { index: i, vlnv, shortName: namePart, y: rowCenterY };
  });

  const S = subcoreDeps.length;
  const depSectionHeight = S > 0 ? DEP_HEADER_HEIGHT + S * DEP_ROW_HEIGHT + DEP_AFTER_GAP : 0;

  // Vertical layout constants for the generics section inside the block
  const PARAM_SEPARATOR_Y_OFFSET = DEP_SEPARATOR_Y_OFFSET + depSectionHeight;
  const PARAM_FIRST_ROW_OFFSET = PARAM_SEPARATOR_Y_OFFSET + 26; // separator + 26px header
  const PARAM_ROW_HEIGHT = 18;
  const AFTER_PARAMS_GAP = 12; // gap from last param row to port separator

  const N = layoutParameters.length;

  // When subcores or params exist, ports are pushed below those sections.
  // portSeparatorOffset: distance from blockY to the second separator line.
  const portSeparatorOffset =
    N > 0
      ? PARAM_FIRST_ROW_OFFSET + N * PARAM_ROW_HEIGHT + AFTER_PARAMS_GAP
      : S > 0
        ? PARAM_SEPARATOR_Y_OFFSET
        : null;

  // The clickable "Ports" header (separator + label) renders below the generics/deps
  // sections, right above where port stubs begin — same treatment as the Dependencies
  // and Generics headers. It only takes up space when there's actually a port-side
  // item to show (clock/reset/port/bus/interrupt); an otherwise-empty core stays at
  // MIN_BLOCK_HEIGHT with no dangling header.
  const PORTS_HEADER_HEIGHT = 26; // separator line + "Ports" label
  const hasPortItems =
    clocks.length > 0 ||
    resets.length > 0 ||
    ports.length > 0 ||
    buses.length > 0 ||
    (ipCore.interrupts ?? []).length > 0;

  // portsAreaTopRelative: distance from blockY to where port stubs begin.
  const portsAreaTopRelative =
    portSeparatorOffset !== null
      ? portSeparatorOffset + (hasPortItems ? PORTS_HEADER_HEIGHT : 0) + EDGE_PADDING
      : hasPortItems
        ? DEP_SEPARATOR_Y_OFFSET + PORTS_HEADER_HEIGHT + EDGE_PADDING
        : null;

  // Build a clock-name → index map for domain colour resolution
  const clockNameToIdx = new Map<string, number>();
  clocks.forEach((c, i) => clockNameToIdx.set(c.name, i));

  /** Clock domain index for a bus interface (via its associatedClock), or -1 */
  const busDomainIdx = (busData: { associatedClock?: string | null }): number =>
    clockNameToIdx.get(busData.associatedClock ?? '') ?? -1;

  /** Clock domain index for a reset — derived from any bus interface that references it */
  const resetDomainIdx = (resetName: string): number => {
    for (const b of buses) {
      if (b.associatedReset === resetName && b.associatedClock) {
        const idx = clockNameToIdx.get(b.associatedClock);
        if (idx !== undefined) {
          return idx;
        }
      }
    }
    return -1;
  };

  // Classify ports by side
  const leftItems: Array<{ kind: PortKind; index: number; data: unknown }> = [];
  const rightItems: Array<{ kind: PortKind; index: number; data: unknown }> = [];
  const bottomItems: Array<{ kind: PortKind; index: number; data: unknown }> = [];

  // Clocks -> left
  clocks.forEach((c, i) => leftItems.push({ kind: 'clock', index: i, data: c }));

  // Resets -> left
  resets.forEach((r, i) => leftItems.push({ kind: 'reset', index: i, data: r }));

  // Bus interfaces -> left (slave/sink/conduit) or right (master/source)
  buses.forEach((b, i) => {
    if (isLeftSide(b, isContractConsumer)) {
      leftItems.push({ kind: 'bus', index: i, data: b });
    } else {
      rightItems.push({ kind: 'bus', index: i, data: b });
    }
  });

  // User ports -> left (in), right (out), bottom (inout)
  ports.forEach((p, i) => {
    if (p.direction === 'inout') {
      bottomItems.push({ kind: 'port', index: i, data: p });
    } else if (isInputDirection(p.direction)) {
      leftItems.push({ kind: 'port', index: i, data: p });
    } else {
      rightItems.push({ kind: 'port', index: i, data: p });
    }
  });

  // Interrupts -> right (out/default) or left (in)
  const interrupts = ipCore.interrupts ?? [];
  interrupts.forEach((irq, i) => {
    if (irq.direction === 'in') {
      leftItems.push({ kind: 'interrupt', index: i, data: irq });
    } else {
      rightItems.push({ kind: 'interrupt', index: i, data: irq });
    }
  });

  // Total slots per side (accounts for expanded buses)
  const leftSlots = leftItems.reduce(
    (acc, item) => acc + itemSlots(item, expandedBusIds, busPortLookup),
    0
  );
  const rightSlots = rightItems.reduce(
    (acc, item) => acc + itemSlots(item, expandedBusIds, busPortLookup),
    0
  );
  const maxSideSlots = Math.max(leftSlots, rightSlots, 1);

  // Block height must fit the params section AND the ports that follow it.
  // When there are no params/subcores the port area starts at headerHeight, so we
  // size the block from that offset: first port at headerHeight, last port at
  // headerHeight + (N-1)*PORT_PITCH, block bottom EDGE_PADDING below last-port edge.
  const portsBlockHeight = Math.max(
    MIN_BLOCK_HEIGHT,
    portsAreaTopRelative !== null
      ? portsAreaTopRelative + maxSideSlots * PORT_PITCH + EDGE_PADDING
      : headerHeight + maxSideSlots * PORT_PITCH - PORT_PITCH / 2 + EDGE_PADDING
  );

  // Description section appended below the ports
  const descLines = description ? wrapText(description, DESC_CHARS_PER_LINE) : [];
  const descSectionHeight =
    descLines.length > 0
      ? DESC_PADDING_TOP + descLines.length * DESC_LINE_HEIGHT + DESC_PADDING_BOTTOM
      : 0;
  const blockHeight = portsBlockHeight + descSectionHeight;

  // Block width may expand for bottom ports
  const bottomWidth = bottomItems.length * PORT_PITCH + EDGE_PADDING * 2;
  const blockWidth = Math.max(BLOCK_WIDTH, bottomWidth);

  // Block position (centered horizontally in the canvas)
  const blockX = CANVAS_MARGIN_X;
  const blockY = CANVAS_MARGIN_Y;

  // Position side ports
  const layoutPorts: LayoutPort[] = [];
  const layoutSubPorts: LayoutSubPort[] = [];

  const positionSide = (items: typeof leftItems, side: PortSide, baseX: number) => {
    let currentY: number;
    if (portsAreaTopRelative !== null) {
      // Force ports to start below the generics section
      currentY = blockY + portsAreaTopRelative + PORT_PITCH / 2;
    } else {
      // No params — start ports at headerHeight so the first port label never
      // overlaps the VLNV/author subtitles rendered above it. The centeredY formula is kept
      // as a fallback: when MIN_BLOCK_HEIGHT makes the block taller than needed it centres
      // the ports, but the clamp ensures we never go above headerHeight.
      const totalHeight = maxSideSlots * PORT_PITCH;
      const centeredY = blockY + (portsBlockHeight - totalHeight) / 2 + PORT_PITCH / 2;
      currentY = Math.max(centeredY, blockY + headerHeight);
    }

    items.forEach((item) => {
      const y = currentY;
      const id = `${item.kind}:${item.index}`;

      let label = '';
      let widthLabel = '';
      let protocol: string | undefined;
      let mode: string | undefined;
      let arrayCount: number | undefined;
      let memoryMapRef: string | undefined;
      let direction: 'in' | 'out' | 'inout' | undefined;
      let polarity: 'activeHigh' | 'activeLow' | undefined;
      let sensitivity: 'LEVEL_HIGH' | 'LEVEL_LOW' | 'EDGE_RISING' | 'EDGE_FALLING' | undefined;
      let domainIdx = -1;

      const d = item.data as Record<string, unknown>;
      switch (item.kind) {
        case 'clock':
          label = String(d.name ?? '');
          widthLabel = '';
          domainIdx = item.index;
          direction = (d.direction as 'in' | 'out' | 'inout' | undefined) ?? 'in';
          break;
        case 'reset':
          label = String(d.name ?? '');
          widthLabel = '';
          domainIdx = resetDomainIdx(String(d.name ?? ''));
          direction = (d.direction as 'in' | 'out' | 'inout' | undefined) ?? 'in';
          polarity = d.polarity === 'activeLow' ? 'activeLow' : 'activeHigh';
          break;
        case 'port':
          label = String(d.name ?? '');
          widthLabel = formatWidth(d.width as number | string | undefined);
          direction = d.direction as 'in' | 'out' | 'inout' | undefined;
          break;
        case 'interrupt':
          label = String(d.name ?? '');
          widthLabel = formatWidth(d.width as number | string | undefined);
          direction = (d.direction as 'in' | 'out' | 'inout' | undefined) ?? 'out';
          sensitivity =
            d.sensitivity === 'LEVEL_LOW' ||
            d.sensitivity === 'EDGE_RISING' ||
            d.sensitivity === 'EDGE_FALLING'
              ? d.sensitivity
              : 'LEVEL_HIGH';
          break;
        case 'bus': {
          const busType = String(d.type ?? '');
          protocol = protocolLabel?.(busType) ?? busProtocolShortName(busType);
          mode = modeLabel(String(d.mode ?? ''));
          widthLabel = '';
          domainIdx = busDomainIdx(d);
          const arrCfg = d.array as { count?: number; namingPattern?: string } | undefined | null;
          if (arrCfg?.count && arrCfg.count > 1) {
            arrayCount = arrCfg.count;
            // Show the naming pattern so it's clear this is a replicated interface
            label = arrCfg.namingPattern ?? String(d.name ?? '');
          } else {
            label = String(d.name ?? '');
            // Only single interfaces can carry a memoryMapRef badge
            const mmRef = d.memoryMapRef as string | undefined | null;
            if (mmRef) {
              memoryMapRef = mmRef;
            }
          }
          break;
        }
      }

      layoutPorts.push({
        id,
        x: baseX,
        y,
        side,
        kind: item.kind,
        label,
        widthLabel,
        protocol,
        mode,
        arrayCount,
        memoryMapRef,
        direction,
        polarity,
        sensitivity,
        data: item.data,
        clockDomainIdx: domainIdx,
      });

      // If this bus is expanded, emit sub-ports below it
      if (item.kind === 'bus' && expandedBusIds.has(id)) {
        const busData = item.data as {
          type?: string;
          mode?: string;
          useOptionalPorts?: string[];
          portWidthOverrides?: Record<string, number | string>;
          portNameOverrides?: Record<string, string>;
          absentPorts?: string[];
          physicalPrefix?: string;
          associatedClock?: string | null;
          associatedReset?: string | null;
          array?: { count?: number; physicalPrefixPattern?: string } | null;
          conduitPorts?: Array<{
            name: string;
            direction: 'in' | 'out' | 'inout';
            width?: number | string;
            presence?: 'required' | 'optional';
          }>;
        };

        const isConduit =
          (busData.type ?? '').toLowerCase().includes('conduit') ||
          Array.isArray(busData.conduitPorts);

        if (isConduit) {
          // Conduit: user-defined signals come from conduitPorts
          const conduitPorts = busData.conduitPorts ?? [];
          conduitPorts.forEach((cp, pi) => {
            const subY = y + PORT_PITCH * (pi + 1);
            layoutSubPorts.push({
              // Use index-based ID (`cp:N`) so duplicate port names never produce
              // duplicate React keys, which would leave stale elements mounted after collapse.
              id: `bus:${item.index}:cp:${pi}`,
              parentBusId: id,
              x: baseX,
              y: subY,
              side,
              name: cp.name,
              interfaceRole: cp.name,
              widthLabel: formatWidth(cp.width),
              direction: cp.direction,
              presence: cp.presence ?? 'required',
              active: true,
              absent: false,
              physicalPrefix: busData.physicalPrefix ?? '',
              physicalSuffix: cp.name,
              polarityConfigurable: false,
              clockDomainIdx: domainIdx,
            });
          });
          currentY += PORT_PITCH * (1 + conduitPorts.length);
        } else {
          const resolution = busResolutionLookup?.(item.data as BusInterface, item.index) ?? null;
          const resolvedBusData = resolution?.canonicalBusInterface ?? busData;
          const allPortDefs =
            resolution?.match?.contract.ports ??
            busPortLookup(busData.type ?? '', busData.mode) ??
            [];
          const useOptional = resolvedBusData.useOptionalPorts ?? [];
          const overrides = resolvedBusData.portWidthOverrides ?? {};
          const nameOverrides = resolvedBusData.portNameOverrides ?? {};
          const absentPortsSet = new Set(
            (resolvedBusData.absentPorts ?? []).map((name) => name.toLowerCase())
          );
          const activePortNames = new Set(resolution?.activePorts.map((port) => port.name));
          const hasClock = !!busData.associatedClock;
          const hasReset = !!busData.associatedReset;
          // Directions in bus definitions are from the producer perspective; flip for the
          // consumer side, decided by the same contract mode policy that places the bus.
          const isMaster = !isLeftSide(item.data as BusInterface, isContractConsumer);
          const flipDir = (d: 'in' | 'out' | undefined): 'in' | 'out' | undefined =>
            d === 'in' ? 'out' : d === 'out' ? 'in' : undefined;

          // Filter out clock/reset signals that are covered by explicit associations
          const visibleDefs = allPortDefs.filter((portDef) => {
            if (portDef.role === 'clock' && hasClock) {
              return false;
            }
            if (portDef.role === 'reset' && hasReset) {
              return false;
            }
            return true;
          });

          visibleDefs.forEach((portDef, pi) => {
            const subY = y + PORT_PITCH * (pi + 1);
            const rawWidth =
              resolution?.portWidths[portDef.name]?.value ??
              overrides[portDef.name] ??
              portDef.width;
            const widthLbl = formatWidth(rawWidth);
            const isAbsent = absentPortsSet.has(portDef.name.toLowerCase());
            const active = resolution
              ? activePortNames.has(portDef.name)
              : !isAbsent &&
                (portDef.presence === 'required' || useOptional.includes(portDef.name));

            // For array interfaces, use the physicalPrefixPattern so the sub-port
            // physical name reflects the replicated naming (e.g. m_axis_ch{index}_tdata)
            const subPhysicalPrefix =
              (busData.array?.count ?? 0) > 1 && busData.array?.physicalPrefixPattern
                ? busData.array.physicalPrefixPattern
                : (busData.physicalPrefix ?? '');

            const normalizedPort = resolution?.match?.contract.ports.find(
              (candidate) => candidate.name === portDef.name
            );
            const physicalSuffix =
              resolution?.canonicalBusInterface && normalizedPort
                ? resolvePhysicalSuffix(normalizedPort, resolution.canonicalBusInterface)
                : nameOverrides[portDef.name];
            const interfaceRole =
              resolution?.canonicalBusInterface && normalizedPort
                ? resolveInterfaceRole(normalizedPort, resolution.canonicalBusInterface)
                : portDef.name;
            const polarity =
              resolution?.canonicalBusInterface && normalizedPort
                ? resolveEffectivePortPolarity(normalizedPort, resolution.canonicalBusInterface)
                : portDef.polarity?.default;
            const subPortDir = isMaster ? portDef.direction : flipDir(portDef.direction);
            layoutSubPorts.push({
              id: `bus:${item.index}:${portDef.name}`,
              parentBusId: id,
              x: baseX,
              y: subY,
              side,
              name: portDef.name,
              interfaceRole,
              widthLabel: widthLbl,
              direction: subPortDir,
              presence: portDef.presence,
              active,
              absent: isAbsent && portDef.presence === 'required',
              physicalPrefix: subPhysicalPrefix,
              ...(physicalSuffix !== undefined ? { physicalSuffix } : {}),
              ...(polarity !== undefined ? { polarity } : {}),
              polarityConfigurable: portDef.polarity !== undefined,
              clockDomainIdx: domainIdx,
            });
          });

          currentY += PORT_PITCH * (1 + visibleDefs.length);
        }
      } else {
        currentY += PORT_PITCH;
      }
    });
  };

  positionSide(leftItems, 'left', blockX);
  positionSide(rightItems, 'right', blockX + blockWidth);

  // Position bottom ports
  if (bottomItems.length > 0) {
    const totalWidth = bottomItems.length * PORT_PITCH;
    const startX = blockX + (blockWidth - totalWidth) / 2 + PORT_PITCH / 2;
    const baseY = blockY + blockHeight;

    bottomItems.forEach((item, idx) => {
      const x = startX + idx * PORT_PITCH;
      const id = `${item.kind}:${item.index}`;
      const p = item.data as Record<string, unknown>;

      layoutPorts.push({
        id,
        x,
        y: baseY,
        side: 'bottom',
        kind: item.kind,
        label: String(p.name ?? ''),
        widthLabel: formatWidth(p.width as number | string | undefined),
        data: item.data,
        clockDomainIdx: -1,
      });
    });
  }

  // Canvas size
  const viewWidth = blockX + blockWidth + CANVAS_MARGIN_X;
  const viewHeight =
    blockY + blockHeight + CANVAS_MARGIN_Y + (bottomItems.length > 0 ? STUB_LENGTH + 40 : 0);

  // Labels
  const vendorLabel = vlnv.vendor;
  const libraryLabel = vlnv.library;

  return {
    blockRect: { x: blockX, y: blockY, width: blockWidth, height: blockHeight },
    ports: layoutPorts,
    subPorts: layoutSubPorts,
    viewBox: { width: viewWidth, height: viewHeight },
    coreName,
    coreNameLines,
    vendorLabel,
    libraryLabel,
    authorLabel,
    parameters: layoutParameters,
    paramSeparatorY: blockY + PARAM_SEPARATOR_Y_OFFSET,
    portSeparatorY:
      portSeparatorOffset !== null
        ? blockY + portSeparatorOffset
        : blockY + PARAM_SEPARATOR_Y_OFFSET,
    descLines,
    descSeparatorY: blockY + portsBlockHeight,
    subcoreDeps: subcoreDeps.map((d) => ({ ...d, y: blockY + d.y })),
    depSeparatorY: blockY + DEP_SEPARATOR_Y_OFFSET,
  };
}
