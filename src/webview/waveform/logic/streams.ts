/** The stream interfaces of a file and the signals that the host needs to find their beats. */

import type {
  WaveHierarchy,
  WaveStream,
  WaveStreamSignals,
} from '../../../shared/messages/waveform';
import { withoutDirection } from './busInterfaces';
import type { ScopeInterfaces } from './groupPlan';
import { forEachEntry, type WaveEntry } from './rowEntries';
import { scopePath, type SignalTree } from './signalTree';

/** A stream, by its index in the message to the host. */
export interface StreamInfo {
  index: number;
  message: WaveStream;
  /** Index of its module into the scopes of the hierarchy. */
  scope: number;
  /** The variables of its ports, by lowercase port name. */
  ports: ReadonlyMap<string, number>;
  dataVar: number;
  /** Only an earlier run has it. */
  isGone?: boolean;
}

export function findStreams(tree: SignalTree, interfaces: ScopeInterfaces): StreamInfo[] {
  const { hierarchy } = tree;
  const streams: StreamInfo[] = [];
  interfaces.forEach((found, scope) => {
    for (const { bus, prefix, ports: indices } of found) {
      const ports = new Map([...indices].map(([port, at]) => [port, tree.vars[scope][at]]));
      const dataVar = ports.get('tdata') ?? ports.get('data');
      if (bus.stream === undefined || dataVar === undefined) {
        continue;
      }
      const dataWidth = hierarchy.vars[dataVar].width;
      if (dataWidth > 0) {
        streams.push({
          index: streams.length,
          message: { scope: scopePath(hierarchy, scope), prefix, bus: bus.stream, dataWidth },
          scope,
          ports,
          dataVar,
        });
      }
    }
  });
  return streams;
}

/**
 * Gives the streams of a run the indices of the run before. A stream is known by its data, below
 * which it has its rows. New ones follow the others, and those that are gone stay.
 */
export function keepStreams(
  found: readonly StreamInfo[],
  before: readonly StreamInfo[]
): readonly StreamInfo[] {
  const streams = before.map((stream): StreamInfo => ({ ...stream, isGone: true }));
  const known = new Map(before.map(({ dataVar, index }) => [dataVar, index]));
  for (const stream of found) {
    const index = known.get(stream.dataVar) ?? streams.length;
    streams[index] = { ...stream, index };
  }
  return streams;
}

/** The other streams that differ only in their module. */
export function streamsLike(streams: readonly StreamInfo[], stream: StreamInfo): number[] {
  const { prefix, bus, dataWidth } = stream.message;
  return streams
    .filter(
      ({ message, index, isGone }) =>
        !isGone &&
        index !== stream.index &&
        message.prefix === prefix &&
        message.bus === bus &&
        message.dataWidth === dataWidth
    )
    .map(({ index }) => index);
}

const CLOCKS = ['aclk', 'clk', 'clock'];
/** Names of resets with their polarity, for each name with each ending in turn. */
const resetNames = (names: string[], endings: string[]): [string, boolean][] =>
  names.flatMap((name) => endings.map((end): [string, boolean] => [name + end, end !== '']));
/** The usual names of resets, first the one of the bus definition. */
const RESETS: Record<WaveStream['bus'], [string, boolean][]> = {
  axi_stream: resetNames(['areset', 'arst', 'reset', 'rst'], ['n', '_n', '']),
  avalon_st: resetNames(['reset', 'rst', 'areset', 'arst'], ['', 'n', '_n']),
};
const OUTPUT = /_o(ut)?$/i;

/**
 * The variables of the module of a stream that are named like a port, also with its prefix.
 * Without outputs: a module does not run on a clock or reset that it hands on.
 */
function varsNamed(
  tree: SignalTree,
  { message, scope }: Pick<StreamInfo, 'message' | 'scope'>,
  port: string
): number[] {
  const prefix = message.prefix.toLowerCase();
  return tree.vars[scope].filter((index) => {
    const { name, width } = tree.hierarchy.vars[index];
    if (width !== 1 || OUTPUT.test(name)) {
      return false;
    }
    const stem = withoutDirection(name).toLowerCase();
    return (
      stem === port ||
      (stem.endsWith(port) &&
        stem.startsWith(prefix) &&
        /^[_.]*$/.test(stem.slice(prefix.length, stem.length - port.length)))
    );
  });
}

export interface StreamClock {
  /** The signal of the clock; absent while the user has to pick it. */
  signalId?: number;
  /** The variables to pick from, by their full paths; none when the clock is found by its name. */
  candidates: ReadonlyMap<string, number>;
}

function candidatesOf(hierarchy: WaveHierarchy, indices: number[]): Map<string, number> {
  return new Map(
    indices.map((index) => {
      const { name, scope, signalId } = hierarchy.vars[index];
      return [`${scopePath(hierarchy, scope)}.${name}`, signalId];
    })
  );
}

/**
 * The clock of a stream: the only variable named like one, else what the user picked. When none is
 * named like a clock, all variables of one bit in the module can be picked, except its own ports.
 */
export function findClock(
  tree: SignalTree,
  stream: StreamInfo,
  picked: string | undefined
): StreamClock {
  const { vars } = tree.hierarchy;
  const named = CLOCKS.flatMap((port) => varsNamed(tree, stream, port));
  if (new Set(named.map((index) => vars[index].signalId)).size === 1) {
    return { signalId: vars[named[0]].signalId, candidates: new Map() };
  }
  const own = new Set(stream.ports.values());
  const candidates = candidatesOf(
    tree.hierarchy,
    named.length > 0
      ? named
      : tree.vars[stream.scope].filter((index) => vars[index].width === 1 && !own.has(index))
  );
  return { signalId: picked === undefined ? undefined : candidates.get(picked), candidates };
}

/** The ports that decide about beats. The beats carry the words of the others. */
const VALID = ['tvalid', 'valid'];
const READY = ['tready', 'ready'];
const LAST = ['tlast', 'endofpacket'];

/** What the host needs to find the beats of a stream. */
export function streamSignals(
  tree: SignalTree,
  { message, scope, ports }: StreamInfo,
  clock: number
): WaveStreamSignals {
  const signalOf = (index: number): number => tree.hierarchy.vars[index].signalId;
  const portOf = (names: string[]): number | undefined =>
    names.map((name) => ports.get(name)).find((index) => index !== undefined);
  const [valid, ready, last] = [VALID, READY, LAST].map(portOf);
  const [reset] = RESETS[message.bus].flatMap(([name, activeLow]) =>
    varsNamed(tree, { message, scope }, name).map((index) => ({
      signalId: signalOf(index),
      activeLow,
    }))
  );
  const words = [...ports].filter(([port]) => ![...VALID, ...READY, ...LAST].includes(port));
  return {
    clock,
    reset,
    // Without it no stream is recognized.
    valid: signalOf(valid!),
    ready: ready === undefined ? undefined : signalOf(ready),
    last: last === undefined ? undefined : signalOf(last),
    ports: Object.fromEntries(words.map(([port, index]) => [port, signalOf(index)])),
  };
}

/**
 * Makes the function that finds the stream of an entry: of one of its ports, of a row of its
 * packet format, or of a group in which it is the only one. Those that are gone are not found.
 */
export function streamFinder(
  streams: readonly StreamInfo[]
): (entry: WaveEntry) => StreamInfo | undefined {
  const byVar = new Map<number, StreamInfo>();
  const present = streams.filter(({ isGone }) => !isGone);
  present.forEach((stream) => stream.ports.forEach((index) => byVar.set(index, stream)));
  return (entry) => {
    const found = new Set<StreamInfo>();
    forEachEntry([entry], (each) => {
      const isOfFormat = each.kind === 'packet' || each.kind === 'field';
      const stream = isOfFormat
        ? streams[each.stream]
        : each.kind === 'signal' && byVar.get(each.varIndex);
      if (stream && !stream.isGone) {
        found.add(stream);
      }
    });
    return found.size === 1 ? [...found][0] : undefined;
  };
}
