/** What the host has said about the packet formats of the streams. */

import type {
  PacketToWebviewMessage,
  WaveBeats,
  WavePacketFormat,
  WaveStreamFormat,
} from '../../../shared/messages/waveform';
import { packetFields, type PacketField } from './packetFields';
import type { StreamRows } from './rowEntries';
import type { StreamInfo } from './streams';

/** The format of a stream, with what its rows show. */
export interface StreamFormat extends StreamRows {
  /** Absent when the file has been invalid from the start. */
  format?: WavePacketFormat;
  error?: string;
}

/** All maps have the index of the stream as key. */
export interface PacketState {
  /** Only the streams with a format or an error. */
  formats: ReadonlyMap<number, StreamFormat>;
  /** Full paths of the clocks that the user picked. */
  clocks: ReadonlyMap<number, string>;
  /** How often the clock of a stream was given up again, each time together with its beats. */
  unpicked: ReadonlyMap<number, number>;
  /** Made with the current format of the stream. */
  beats: ReadonlyMap<number, WaveBeats>;
  /**
   * The streams whose format is still that of the run before. The first answer of a run repeats
   * it without a pick of the user.
   */
  unconfirmed: ReadonlySet<number>;
}

export const NO_PACKETS: PacketState = {
  formats: new Map(),
  clocks: new Map(),
  unpicked: new Map(),
  beats: new Map(),
  unconfirmed: new Set(),
};

/** The state for the next run: formats and clocks hold until the host says something else. */
export function packetsOfNextRun({ formats, clocks }: PacketState): PacketState {
  return { ...NO_PACKETS, formats, clocks, unconfirmed: new Set(formats.keys()) };
}

const NO_SOURCES: ReadonlyMap<number, StreamFormat> = new Map();

/** What the rows show, by the variable of the data of each stream. */
export function packetSources(
  streams: readonly StreamInfo[],
  formats: PacketState['formats']
): ReadonlyMap<number, StreamFormat> {
  // One object for none, so that a new run changes nothing for the rows.
  return formats.size === 0
    ? NO_SOURCES
    : new Map([...formats].map(([stream, format]) => [streams[stream].dataVar, format]));
}

function withFormats(state: PacketState, changed: readonly WaveStreamFormat[]): PacketState {
  const formats = new Map(state.formats);
  const beats = new Map(state.beats);
  const unconfirmed = new Set(state.unconfirmed);
  // Many streams can have the same format.
  const fieldsById = new Map<number, readonly PacketField[]>();
  formats.forEach(({ format, fields }) => format && fieldsById.set(format.id, fields));
  for (const { stream, format, error } of changed) {
    const isOfRunBefore = unconfirmed.delete(stream);
    const old = isOfRunBefore ? undefined : formats.get(stream);
    if (old?.format?.id !== format?.id) {
      beats.delete(stream);
    }
    if (!format && error === undefined) {
      formats.delete(stream);
      continue;
    }
    const fields = format ? (fieldsById.get(format.id) ?? packetFields(format.resolved)) : [];
    if (format) {
      fieldsById.set(format.id, fields);
    }
    const formatKey = format ? `${format.file}\n${format.resolved.name}` : null;
    const isRepeated = old !== undefined && old.format?.id === format?.id && old.error === error;
    formats.set(stream, { stream, formatKey, isRepeated, fields, format, error });
  }
  return { ...state, formats, beats, unconfirmed };
}

function withoutClock(state: PacketState, stream: number): PacketState {
  const clocks = new Map(state.clocks);
  const beats = new Map(state.beats);
  clocks.delete(stream);
  beats.delete(stream);
  const unpicked = new Map(state.unpicked).set(stream, (state.unpicked.get(stream) ?? 0) + 1);
  return { ...state, clocks, beats, unpicked };
}

export function reducePacketMessage(
  state: PacketState,
  message: PacketToWebviewMessage
): PacketState {
  switch (message.type) {
    case 'packetFormats':
      return withFormats(state, message.formats);
    case 'clockPicked':
      return message.clock === undefined
        ? withoutClock(state, message.stream)
        : { ...state, clocks: new Map(state.clocks).set(message.stream, message.clock) };
    case 'packets':
      // Made with a format that has changed since; the host sends another answer.
      return state.formats.get(message.stream)?.format?.id === message.formatId
        ? { ...state, beats: new Map(state.beats).set(message.stream, message.beats) }
        : state;
  }
}
