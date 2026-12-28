/** Finds the bus interfaces among the variables of one scope by their names. */

import { BUSES, type Bus, type BusChannel } from './busPorts';

export interface ChannelVars {
  /** Null when the bus has no channels to tell apart. */
  name: string | null;
  /** Indices into the names, ascending. */
  members: number[];
}

export interface BusInterface {
  /** The bus and the prefix. Unique in the scope, and the same whatever else the scope has. */
  key: string;
  name: string;
  bus: Bus;
  /** As written in the file, without the separator at its end; may be empty. */
  prefix: string;
  /** The index into the names by port. */
  ports: ReadonlyMap<string, number>;
  /** In the order of their first members. */
  channels: ChannelVars[];
}

/** The ports of all buses by their letters from the last to the first. */
interface PortEnding {
  next: Map<string, PortEnding>;
  /** Set where a port name is complete. */
  port?: string;
}

const PORT_ENDINGS = ((): PortEnding => {
  const root: PortEnding = { next: new Map() };
  for (const port of BUSES.flatMap(({ channels }) => channels.flatMap(({ ports }) => ports))) {
    let ending = root;
    for (const letter of [...port].reverse()) {
      const next = ending.next.get(letter) ?? { next: new Map<string, PortEnding>() };
      ending.next.set(letter, next);
      ending = next;
    }
    ending.port = port;
  }
  return root;
})();

const CHANNEL_OF_PORT = new Map<Bus, ReadonlyMap<string, BusChannel>>(
  BUSES.map((bus) => [
    bus,
    new Map(
      bus.channels.flatMap((channel) =>
        channel.ports.map((port): [string, BusChannel] => [port, channel])
      )
    ),
  ])
);

const DIRECTION = /_(i|o|in|out)$/i;
/** Whether a name can end with a direction: a cheap test before the expression. */
const DIRECTION_END = 'iontIONT';

/** A name without the direction that some projects write at its end. */
export function withoutDirection(name: string): string {
  return DIRECTION_END.includes(name.charAt(name.length - 1)) ? name.replace(DIRECTION, '') : name;
}

/** Whether a word starts at a position, so that `outdata` does not end with `tdata`. */
function startsWord(name: string, at: number): boolean {
  return at === 0 || !/[a-z]/i.test(name[at - 1]) || /[a-z][A-Z]/.test(name.slice(at - 1, at + 1));
}

/** A name that ends with at least one port name. */
interface Candidate {
  index: number;
  /** Lowercase, without the direction at the end. */
  stem: string;
  /** Longest first. */
  ports: string[];
}

function findCandidates(names: readonly string[]): Candidate[] {
  const candidates: Candidate[] = [];
  names.forEach((name, index) => {
    const stem = withoutDirection(name);
    let ports: string[] | undefined;
    let ending: PortEnding | undefined = PORT_ENDINGS;
    // Most names leave the tree of the ports after a letter or two.
    for (let at = stem.length - 1; at >= 0 && ending; at--) {
      ending = ending.next.get(stem.charAt(at).toLowerCase());
      if (ending?.port !== undefined && startsWord(stem, at)) {
        ports = [ending.port, ...(ports ?? [])];
      }
    }
    if (ports) {
      candidates.push({ index, stem: stem.toLowerCase(), ports });
    }
  });
  return candidates;
}

const prefixOf = ({ stem }: Candidate, port: string): string =>
  stem.slice(0, stem.length - port.length);

/** The prefixes that have what an interface of the bus needs, with their ports. */
function findPrefixes(bus: Bus, candidates: readonly Candidate[]): Map<string, Set<string>> {
  const prefixes = new Map<string, Set<string>>();
  for (const candidate of candidates) {
    for (const port of candidate.ports) {
      if (CHANNEL_OF_PORT.get(bus)!.has(port)) {
        const prefix = prefixOf(candidate, port);
        prefixes.set(prefix, (prefixes.get(prefix) ?? new Set()).add(port));
      }
    }
  }
  for (const [prefix, ports] of prefixes) {
    if (!bus.needs.some((need) => need.every((port) => ports.has(port)))) {
      prefixes.delete(prefix);
    }
  }
  return prefixes;
}

/** The interfaces among the names, in the order of their first members. */
export function findInterfaces(names: readonly string[]): BusInterface[] {
  const found: BusInterface[] = [];
  let open = findCandidates(names);
  for (const bus of BUSES) {
    const prefixes = findPrefixes(bus, open);
    if (prefixes.size === 0) {
      continue;
    }
    const byPrefix = new Map<string, Map<BusChannel, ChannelVars>>();
    const portsByPrefix = new Map<string, Map<string, number>>();
    const rest: Candidate[] = [];
    for (const candidate of open) {
      const { index, ports } = candidate;
      const port = ports.find((each) => prefixes.get(prefixOf(candidate, each))?.has(each));
      const channel = port && CHANNEL_OF_PORT.get(bus)!.get(port);
      if (!channel) {
        rest.push(candidate);
        continue;
      }
      const prefix = prefixOf(candidate, port);
      let channels = byPrefix.get(prefix);
      if (!channels) {
        channels = new Map();
        byPrefix.set(prefix, channels);
        portsByPrefix.set(prefix, new Map());
      }
      const portIndices = portsByPrefix.get(prefix)!;
      if (!portIndices.has(port)) {
        portIndices.set(port, index);
      }
      const members = channels.get(channel)?.members;
      if (members) {
        members.push(index);
      } else {
        channels.set(channel, { name: channel.name, members: [index] });
      }
    }
    open = rest;
    byPrefix.forEach((channelMap, prefix) => {
      const channels = [...channelMap.values()];
      // As written in the file, not in lowercase.
      const written = names[channels[0].members[0]].slice(0, prefix.length).replace(/[_.]+$/, '');
      found.push({
        key: prefix ? `${bus.key} ${prefix}` : bus.key,
        name: written || bus.nameOf(prefixes.get(prefix)!),
        bus,
        prefix: written,
        ports: portsByPrefix.get(prefix)!,
        channels,
      });
    });
  }
  return found.sort((a, b) => a.channels[0].members[0] - b.channels[0].members[0]);
}
