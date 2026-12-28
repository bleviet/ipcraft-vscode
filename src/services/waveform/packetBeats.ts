import {
  LAST_BEAT,
  TRUNCATED_FRAME,
  type WaveBeats,
  type WaveSignalData,
  type WaveStreamSignals,
  type WaveWords,
} from '../../shared/messages/waveform';
import { DATA, type ResolvedFormat } from '../../shared/packetFormat/types';
import { isSameSignal, type FieldBits } from '../../shared/packetFormat/sectionCount';
import {
  acceptedBeats,
  FRAME_ENDS,
  FRAME_GOES_ON,
  type AcceptedBeats,
  type StreamControl,
} from './acceptedBeats';
import { isBitSignal, readBits, wordsBefore, type BitSignal } from './beatWords';
import { FrameSections, type FieldReader } from './frameSections';

/** The signals to load for `findBeats`. */
export function signalIdsOf({ clock, reset, valid, ready, last, ports }: WaveStreamSignals) {
  return [clock, reset?.signalId, valid, ready, last, ...Object.values(ports)].filter(
    (id): id is number => id !== undefined
  );
}

const portNamed = (names: string[], signal: string): string | undefined =>
  names.find((name) => isSameSignal(name, signal));

/** Finds the accepted beats of a stream and places them in the sections of its format. */
export function findBeats(
  loaded: readonly WaveSignalData[],
  signals: WaveStreamSignals,
  format: ResolvedFormat
): WaveBeats {
  const byId = new Map(loaded.map((signal) => [signal.signalId, signal]));
  const bits = (id: number | undefined): BitSignal | undefined => {
    const signal = id === undefined ? undefined : byId.get(id);
    return isBitSignal(signal) ? signal : undefined;
  };
  const accepted = accept(signals, bits);
  const ports = Object.fromEntries(
    Object.entries(signals.ports).flatMap(([name, id]) => {
      const signal = bits(id);
      return signal ? [[name, wordsBefore(signal, accepted.ends)]] : [];
    })
  );
  return {
    starts: accepted.starts,
    ends: accepted.ends,
    ...placeInSections(accepted, format, readerOf(ports), bits(signals.last) !== undefined),
    ports,
  };
}

function accept(
  { clock, reset, valid, ready, last, ports }: WaveStreamSignals,
  bits: (id: number | undefined) => BitSignal | undefined
): AcceptedBeats {
  const [clockBits, validBits, resetBits] = [bits(clock), bits(valid), bits(reset?.signalId)];
  if (!clockBits || !validBits) {
    return { starts: new Float64Array(0), ends: new Float64Array(0), frameEnds: [] };
  }
  const data = portNamed(Object.keys(ports), DATA);
  const control: StreamControl = {
    clock: clockBits,
    valid: validBits,
    reset: reset && resetBits && { signal: resetBits, activeLow: reset.activeLow },
    ready: bits(ready),
    last: bits(last),
    data: data === undefined ? undefined : bits(ports[data]),
  };
  return acceptedBeats(control);
}

/** Reads fields from the words of the ports; a signal the stream does not have reads as 0. */
function readerOf(ports: Record<string, WaveWords>): FieldReader {
  return (beat: number, { signal, lsb, width }: FieldBits) => {
    const port = portNamed(Object.keys(ports), signal);
    return port === undefined ? 0 : readBits(ports[port], beat, lsb, width);
  };
}

function placeInSections(
  { frameEnds }: AcceptedBeats,
  format: ResolvedFormat,
  readField: FieldReader,
  hasLast: boolean
): Pick<WaveBeats, 'sections' | 'positions' | 'flags'> {
  const sections = new Int16Array(frameEnds.length);
  const positions = new Uint32Array(frameEnds.length);
  const flags = new Uint8Array(frameEnds.length);
  const frame = new FrameSections(format, readField);
  let firstBeat = 0;
  frameEnds.forEach((end, beat) => {
    const place = frame.place(beat);
    sections[beat] = place.section;
    positions[beat] = place.position;
    if (end === FRAME_GOES_ON && (hasLast || !frame.isComplete())) {
      return;
    }
    if (end === FRAME_ENDS && frame.isTruncated()) {
      flags.fill(TRUNCATED_FRAME, firstBeat, beat + 1);
    }
    flags[beat] |= LAST_BEAT;
    firstBeat = beat + 1;
    frame.startFrame();
  });
  return { sections, positions, flags };
}
