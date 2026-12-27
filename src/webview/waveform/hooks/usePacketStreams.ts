import { useCallback, useLayoutEffect, useMemo } from 'react';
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
import type { Supply } from '../logic/supply';
import { keepRecent } from '../logic/valueFormat';
import { useRowsInView } from './useRowsInView';
import type { RunRequest } from './useWaveformHost';

interface PacketStreamsOptions {
  tree: SignalTree;
  streams: readonly StreamInfo[];
  packets: PacketState;
  supply: Supply;
  rows: readonly ListRow[];
  /** Called before the user is asked for a format. */
  onPickFormat: () => void;
  send: (request: RunRequest) => void;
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
  supply,
  rows,
  onPickFormat,
  send,
}: PacketStreamsOptions): PacketStreams {
  const findStream = useMemo(() => streamFinder(streams), [streams]);
  const { formats, clocks, unpicked, beats } = packets;

  // Before the next frame, which can ask for beats: formats of the run before are there already.
  useLayoutEffect(() => {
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

  /**
   * The clock that the beats of each stream of this run were last asked for with, and how often a
   * clock had been given up by then: the beats are dropped with it, also when the next is the same.
   */
  const requested = useMemo(
    () => new Map<number, { clock: number; unpicked?: number }>(),
    [streams]
  );
  const load = useCallback(
    (inView: readonly ListRow[]) => {
      if (supply !== 'open') {
        return;
      }
      const shown = new Set(
        inView.flatMap(({ entry }) =>
          entry.kind === 'packet' || entry.kind === 'field' ? entry.stream : []
        )
      );
      shown.forEach((stream) => {
        const clock = clockOf(stream).signalId;
        const last = requested.get(stream);
        const isNew = last?.clock !== clock || last?.unpicked !== unpicked.get(stream);
        if (
          clock !== undefined &&
          isNew &&
          !streams[stream].isGone &&
          formats.get(stream)?.format
        ) {
          requested.set(stream, { clock, unpicked: unpicked.get(stream) });
          const signals = streamSignals(tree, streams[stream], clock);
          send({ type: 'loadPackets', stream, signals });
        }
      });
    },
    [tree, streams, formats, unpicked, clockOf, supply, requested, send]
  );
  const showPackets = useRowsInView(rows, load);

  const stateOf = useCallback(
    (stream: number): StreamState => {
      const { signalId, candidates } = clockOf(stream);
      const unknown = candidates.size > 0 ? 'choosable' : 'none';
      return {
        format: formats.get(stream)!,
        // Those that are late were made with a clock that has been given up.
        beats: signalId === undefined ? undefined : beats.get(stream),
        clock: signalId === undefined ? unknown : 'known',
        supply,
        isGone: streams[stream].isGone === true,
      };
    },
    [streams, formats, beats, clockOf, supply]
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
      pickFormat: () => {
        onPickFormat();
        send({ type: 'pickPacketFormat', stream: index, alike: streamsLike(streams, stream) });
      },
      pickClock: candidates.size > 0 ? pickClock : undefined,
      needsClock: signalId === undefined && formats.get(index)?.format !== undefined,
    };
  };

  return { stateOf, showPackets, choicesFor };
}
