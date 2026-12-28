/** Which packet format belongs to a stream of a waveform file, by the `.ip.yml` files. Pure. */

import * as yaml from 'js-yaml';
import type { BusInterface, IpCore, Parameter } from '../../domain/ipcore.types';
import {
  canonicalizeBusType,
  resolveBusInterface,
  type NormalizedBusLibrary,
} from '../../shared/busContracts';
import { arrayedBusNames } from '../../shared/busInterfaceArray';
import type { WaveStream } from '../../shared/messages/waveform';
import {
  busTypeNames,
  dataPortOf,
  dirname,
  filterCandidates,
  joinPath,
  splitPacketFormatRef,
  type CandidateFilter,
  type ResolvedFormat,
} from '../../shared/packetFormat';

/** A format in a file; the path is absolute with `/` separators. */
export interface FormatRef {
  file: string;
  name: string;
}

export const formatKey = ({ file, name }: FormatRef): string => `${file}#${name}`;

/** A streaming interface of an `.ip.yml` that names a format. */
export interface StreamAssignment extends FormatRef {
  ipFile: string;
  ipName: string;
  /** As `comparablePrefix` returns it. */
  prefix: string;
  busVlnv: string;
  /** Absent when it cannot be computed. */
  dataWidth?: number;
}

/** Without the separator at its end, which a waveform does not tell from the name of the port. */
const comparablePrefix = (prefix: string | null | undefined): string =>
  (prefix ?? '').replace(/[_.]+$/, '').toLowerCase();

const prefixesOf = (bus: BusInterface): Array<string | null | undefined> =>
  bus.array
    ? arrayedBusNames({ ...bus, array: bus.array }).map((entry) => entry.physicalPrefix)
    : [bus.physicalPrefix];

/** The formats that an `.ip.yml` names. Throws when the text is no YAML. */
export function assignmentsOf(
  text: string,
  ipFile: string,
  library: NormalizedBusLibrary
): StreamAssignment[] {
  const ipCore = yaml.load(text) as Partial<IpCore> | undefined;
  const parameters = (ipCore?.parameters ?? []) as readonly Parameter[];
  return (ipCore?.busInterfaces ?? []).flatMap((bus, busIndex) => {
    const ref = splitPacketFormatRef(String(bus.packetFormatRef ?? ''));
    if (!ref) {
      return [];
    }
    const { match, portWidths } = resolveBusInterface({
      busInterface: bus,
      busIndex,
      parameters,
      library,
    });
    if (match?.contract.interfaceKind !== 'streaming') {
      return [];
    }
    const dataPort = dataPortOf(match.contract);
    return prefixesOf(bus).map((prefix) => ({
      file: joinPath(dirname(ipFile), ref.file),
      name: ref.format,
      ipFile,
      // A name of digits is a number in YAML.
      ipName: String(ipCore?.vlnv?.name ?? ''),
      prefix: comparablePrefix(prefix),
      busVlnv: match.canonicalVlnv,
      dataWidth: dataPort && portWidths[dataPort.name]?.value,
    }));
  });
}

/** The first one if all name the same format. */
function agreed(assignments: StreamAssignment[]): StreamAssignment | undefined {
  return new Set(assignments.map(formatKey)).size === 1 ? assignments[0] : undefined;
}

/**
 * The format that the `.ip.yml` files name for a stream. If they name several, the one of the IP
 * with the longest name that is part of the instance name; undefined if that does not settle it.
 */
export function assignmentFor(
  stream: WaveStream,
  assignments: readonly StreamAssignment[],
  library: NormalizedBusLibrary
): StreamAssignment | undefined {
  const busVlnv = canonicalizeBusType(stream.bus, library)?.canonicalVlnv;
  const prefix = comparablePrefix(stream.prefix);
  const matching = assignments.filter(
    (a) =>
      a.busVlnv === busVlnv &&
      a.prefix === prefix &&
      (a.dataWidth === undefined || a.dataWidth === stream.dataWidth)
  );
  const instance = stream.scope.slice(stream.scope.lastIndexOf('.') + 1).toLowerCase();
  const named = matching.filter((a) => a.ipName && instance.includes(a.ipName.toLowerCase()));
  const longest = Math.max(...named.map((a) => a.ipName.length));
  return agreed(matching) ?? agreed(named.filter((a) => a.ipName.length === longest));
}

/**
 * What the `.ip.yml` of an earlier assignment says now, if it still names that format for the same
 * interface, but with another data width than the stream has.
 */
export function assignmentButForWidth(
  earlier: StreamAssignment,
  stream: WaveStream,
  assignments: readonly StreamAssignment[]
): StreamAssignment | undefined {
  return assignments.find(
    (a) =>
      a.ipFile === earlier.ipFile &&
      a.busVlnv === earlier.busVlnv &&
      a.prefix === earlier.prefix &&
      formatKey(a) === formatKey(earlier) &&
      a.dataWidth !== undefined &&
      a.dataWidth !== stream.dataWidth
  );
}

/** Selects the formats that fit a stream, for `filterCandidates`. */
export function streamFilter(stream: WaveStream, library: NormalizedBusLibrary): CandidateFilter {
  const match = canonicalizeBusType(stream.bus, library);
  return {
    dataWidth: stream.dataWidth,
    busTypeNames: match ? busTypeNames(match.contract) : [stream.bus],
  };
}

/** Why a format does not fit a stream; undefined when it does. */
export function misfitOf(
  format: ResolvedFormat,
  stream: WaveStream,
  library: NormalizedBusLibrary
): string | undefined {
  const { dataWidth, busTypeNames: names } = streamFilter(stream, library);
  if (filterCandidates([format], { dataWidth }).length === 0) {
    return `format ${format.name} is ${format.dataWidth} bits wide, the stream ${stream.dataWidth}`;
  }
  if (filterCandidates([format], { busTypeNames: names }).length === 0) {
    return `format ${format.name} is for ${format.busTypes.join(', ')}, not ${stream.bus}`;
  }
  return undefined;
}
