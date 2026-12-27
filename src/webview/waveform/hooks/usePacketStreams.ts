import { useCallback, useEffect, useMemo, useRef } from 'react';
import type { WaveformToExtensionMessage } from '../../../shared/messages/waveform';
import type { PacketState } from '../logic/packetState';
import type { StreamState } from '../logic/packetView';
import type { ListRow, WaveEntry } from '../logic/rowEntries';
import type { RowRange } from '../logic/rowGeometry';
import type { SignalTree } from '../logic/signalTree';
import {
  findClock,
  streamFinder,
  streamsLike,
  streamSignals,
  type StreamClock,
  type StreamInfo,
} from '../logic/streams';
import { keepRecent } from '../logic/valueFormat';
import { useRowsInView } from './useRowsInView';

interface PacketStreamsOptions {
  tree: SignalTree;
  streams: readonly StreamInfo[];
  packets: PacketState;
  /** The host has ended. */
  hasEnded: boolean;
  rows: readonly ListRow[];
  send: (message: WaveformToExtensionMessage) => void;
}

/** What the user can pick for the stream that a row belongs to. */
export interface StreamChoices {
  pickFormat: () => void;
  /** Absent when the clock is found by its name, or nothing can be one. */
  pickClock?: () => void;
  /** The format has nothing to show before the clock is picked. */
  needsClock: boolean;
}

export interface PacketStreams {
  /** What the rows of a stream with a format show. */
  stateOf: (stream: number) => StreamState;
  /** Takes the range of rows in view, whose beats get loaded. */
  showPackets: (range: RowRange) => void;
  /** Null for a row that belongs to no stream, and for a group with several. */
  choicesFor: (entry: WaveEntry | null) => StreamChoices | null;
}

/** The streams of a file with their packet formats and beats, which come from the host. */
export function usePacketStreams({
  tree,
  streams,
  packets,
  hasEnded,
  rows,
  send,
}: PacketStreamsOptions): PacketStreams {
  const findStream = useMemo(() => streamFinder(streams), [streams]);
  const { formats, clocks, beats } = packets;

  useEffect(() => {
    if (streams.length > 0) {
      send({ type: 'streams', streams: streams.map(({ message }) => message) });
    }
  }, [streams, send]);

  // Looks at all variables of the module, so only for the streams that need it.
  const clockOf = useMemo(
    () =>
      keepRecent(
        (stream: number): StreamClock => findClock(tree, streams[stream], clocks.get(stream))
      ),
    [tree, streams, clocks]
  );

  /** The clock that the beats of each stream were last asked for with. */
  const requested = useRef(new Map<number, number>());
  const load = useCallback(
    (inView: readonly ListRow[]) => {
      const shown = new Set(
        inView.flatMap(({ entry }) =>
          entry.kind === 'packet' || entry.kind === 'field' ? entry.stream : []
        )
      );
      shown.forEach((stream) => {
        const clock = clockOf(stream).signalId;
        const isNew = clock !== undefined && requested.current.get(stream) !== clock;
        if (isNew && formats.get(stream)?.format) {
          requested.current.set(stream, clock);
          const signals = streamSignals(tree, streams[stream], clock);
          send({ type: 'loadPackets', stream, signals });
        }
      });
    },
    [tree, streams, formats, clockOf, send]
  );
  const showPackets = useRowsInView(rows, load);

  const stateOf = useCallback(
    (stream: number): StreamState => {
      const { signalId, candidates } = clockOf(stream);
      const unknown = candidates.size > 0 ? 'choosable' : 'none';
      return {
        format: formats.get(stream)!,
        beats: beats.get(stream),
        clock: signalId === undefined ? unknown : 'known',
        hasEnded,
      };
    },
    [formats, beats, clockOf, hasEnded]
  );

  const choicesFor = (entry: WaveEntry | null): StreamChoices | null => {
    const stream = entry && findStream(entry);
    if (!stream) {
      return null;
    }
    const { index } = stream;
    const { signalId, candidates } = clockOf(index);
    const pickClock = (): void =>
      send({ type: 'pickClock', stream: index, candidates: [...candidates.keys()] });
    return {
      pickFormat: () =>
        send({ type: 'pickPacketFormat', stream: index, alike: streamsLike(streams, stream) }),
      pickClock: candidates.size > 0 ? pickClock : undefined,
      needsClock: signalId === undefined && formats.get(index)?.format !== undefined,
    };
  };

  return { stateOf, showPackets, choicesFor };
}
