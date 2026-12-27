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
  /** Made with the current format of the stream. */
  beats: ReadonlyMap<number, WaveBeats>;
}

export const NO_PACKETS: PacketState = { formats: new Map(), clocks: new Map(), beats: new Map() };

/** What the rows show, by the variable of the data of each stream. */
export function packetSources(
  streams: readonly StreamInfo[],
  formats: PacketState['formats']
): ReadonlyMap<number, StreamFormat> {
  return new Map([...formats].map(([stream, format]) => [streams[stream].dataVar, format]));
}

function withFormats(state: PacketState, changed: readonly WaveStreamFormat[]): PacketState {
  const formats = new Map(state.formats);
  const beats = new Map(state.beats);
  // Many streams can have the same format.
  const fieldsById = new Map<number, readonly PacketField[]>();
  formats.forEach(({ format, fields }) => format && fieldsById.set(format.id, fields));
  for (const { stream, format, error } of changed) {
    const old = formats.get(stream);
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
  return { ...state, formats, beats };
}

export function reducePacketMessage(
  state: PacketState,
  message: PacketToWebviewMessage
): PacketState {
  switch (message.type) {
    case 'packetFormats':
      return withFormats(state, message.formats);
    case 'clockPicked':
      return { ...state, clocks: new Map(state.clocks).set(message.stream, message.clock) };
    case 'packets':
      // Made with a format that has changed since; the host sends another answer.
      return state.formats.get(message.stream)?.format?.id === message.formatId
        ? { ...state, beats: new Map(state.beats).set(message.stream, message.beats) }
        : state;
  }
}
