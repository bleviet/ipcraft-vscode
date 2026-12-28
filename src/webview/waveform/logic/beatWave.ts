/** The beats of a stream as changes over time, so that their rows work like those of signals. */

import {
  LAST_BEAT,
  TRAILING_SECTION,
  TRUNCATED_FRAME,
  type WaveBeats,
  type WaveWords,
} from '../../../shared/messages/waveform';
import type { PacketField } from './packetFields';
import { HIGH_Z, NO_BEAT, readState, UNKNOWN, type StateIndex } from './valueState';

/** What a row of a packet format draws. */
export interface BeatWave {
  kind: 'beats';
  times: Float64Array;
  states: StateIndex;
  /** For each change the beat whose value it brings, or `NO_BEAT` where the value ends. */
  beats: Int32Array;
  /** The times that the cursor jumps to. */
  stops: Float64Array;
}

/** A change starts a beat, which holds until the next one of its frame, or ends a frame. */
function packetWave({ starts, ends, sections, flags }: WaveBeats): BeatWave {
  const times = new Float64Array(2 * starts.length);
  const beats = new Int32Array(2 * starts.length);
  const unknown: number[] = [];
  let count = 0;
  for (let beat = 0; beat < starts.length; beat++) {
    if (sections[beat] === TRAILING_SECTION || isTruncated(flags[beat])) {
      unknown.push(count);
    }
    times[count] = starts[beat];
    beats[count] = beat;
    count++;
    if ((flags[beat] & LAST_BEAT) !== 0 && starts[beat + 1] !== ends[beat]) {
      times[count] = ends[beat];
      beats[count] = NO_BEAT;
      count++;
    }
  }
  const shown = beats.slice(0, count);
  return {
    kind: 'beats',
    times: times.slice(0, count),
    states: { unknown, highZ: [], beats: shown },
    beats: shown,
    stops: starts,
  };
}

/** Compares some bits of two words, without making numbers or texts of them. */
function bitsComparer(
  { kind, width, values }: WaveWords,
  lsb: number,
  fieldWidth: number
): (a: number, b: number) => boolean {
  // Bits above the word are always 0.
  const msb = Math.min(lsb + fieldWidth, width) - 1;
  if (msb < lsb) {
    return () => true;
  }
  const isBinary = kind === 'binary';
  const size = isBinary ? Math.ceil(width / 8) : width;
  // The most significant bit comes first: a byte for 8 bits, or a character for each.
  const first = size - 1 - (isBinary ? msb >> 3 : msb);
  const last = size - 1 - (isBinary ? lsb >> 3 : lsb);
  const highMask = isBinary ? 255 >> (7 - (msb & 7)) : 255;
  const lowMask = isBinary ? 255 << (lsb & 7) : 255;
  const firstMask = first === last ? highMask & lowMask : highMask;
  return (a, b) => {
    const from = a * size;
    const other = b * size;
    if (((values[from + first] ^ values[other + first]) & firstMask) !== 0) {
      return false;
    }
    for (let at = first + 1; at < last; at++) {
      if (values[from + at] !== values[other + at]) {
        return false;
      }
    }
    return first === last || ((values[from + last] ^ values[other + last]) & lowMask) === 0;
  };
}

/** A change is a beat with the field that brings other bits. */
function fieldWave(
  { starts }: WaveBeats,
  carriers: Int32Array,
  { lsb, width }: PacketField,
  words: WaveWords
): BeatWave {
  const isSame = bitsComparer(words, lsb, width);
  const beats = new Int32Array(carriers.length);
  const times = new Float64Array(carriers.length);
  const states: StateIndex = { unknown: [], highZ: [] };
  let count = 0;
  let before = NO_BEAT;
  for (const beat of carriers) {
    const isHeld = before !== NO_BEAT && isSame(before, beat);
    before = beat;
    if (isHeld) {
      continue;
    }
    if (words.kind === 'logic') {
      const end = (beat + 1) * words.width - lsb;
      const state = readState(words.values, Math.max(end - width, beat * words.width), end);
      if (state === UNKNOWN) {
        states.unknown.push(count);
      } else if (state === HIGH_Z) {
        states.highZ.push(count);
      }
    }
    times[count] = starts[beat];
    beats[count] = beat;
    count++;
  }
  // Copies, as a field that rarely changes must not keep room for a change at each beat.
  const changes = times.slice(0, count);
  return { kind: 'beats', times: changes, states, beats: beats.slice(0, count), stops: changes };
}

export interface BeatWaves {
  /** One box for each beat, without gaps in a frame; those of damaged frames count as not known. */
  packet: () => BeatWave;
  /** The values of a field, each held until a beat brings another. */
  field: (field: PacketField, words: WaveWords) => BeatWave;
}

/** The waves of the rows of a stream. Each is computed once, when needed. */
export function createBeatWaves(beats: WaveBeats): BeatWaves {
  const bySection = new Map<number, Int32Array>();
  const byField = new WeakMap<PacketField, BeatWave>();
  const beatsWith = (section: number): Int32Array => {
    let carriers = bySection.get(section);
    if (!carriers) {
      const all = new Int32Array(beats.sections.length);
      let count = 0;
      beats.sections.forEach((each, beat) => {
        if (each === section) {
          all[count++] = beat;
        }
      });
      carriers = all.slice(0, count);
      bySection.set(section, carriers);
    }
    return carriers;
  };
  return {
    packet: () => packetWave(beats),
    field: (field, words) => {
      let wave = byField.get(field);
      if (!wave) {
        wave = fieldWave(beats, beatsWith(field.section), field, words);
        byField.set(field, wave);
      }
      return wave;
    },
  };
}

/** Whether the frame of a beat ended before its sections were complete. */
export function isTruncated(flags: number): boolean {
  return (flags & TRUNCATED_FRAME) !== 0;
}
