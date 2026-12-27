/** What the packet rows and the rows of fields show. */

import {
  TRAILING_SECTION,
  type WaveBeats,
  type WaveWords,
} from '../../../shared/messages/waveform';
import { bitRange } from '../../../shared/packetFormat/lanes';
import { isSameSignal } from '../../../shared/packetFormat/sectionCount';
import type { ResolvedFormat } from '../../../shared/packetFormat/types';
import { createBeatWaves, isTruncated, type BeatWaves } from './beatWave';
import { createFieldText } from './fieldText';
import type { StreamFormat } from './packetState';
import type { WaveField, WavePacket } from './rowEntries';
import type { RowView } from './rowView';
import { NO_DATA_NOTES, NOT_IN_RUN_NOTE, type Supply } from './supply';
import { formatVector, keepRecent, sliceWord, type ValueTexts } from './valueFormat';
import { NO_BEAT } from './valueState';

/** What the rows of a stream depend on. */
export interface StreamState {
  /** Changes with the format and its error. */
  format: StreamFormat;
  /** Absent until the host has sent them. */
  beats?: WaveBeats;
  /** Unknown until the user picks one: `choosable`, or `none` without anything to pick from. */
  clock: 'known' | 'choosable' | 'none';
  supply: Supply;
  /** Only an earlier run has the stream. */
  isGone: boolean;
}

const NO_NAME = 'Packet format';
const NO_CLOCK = 'No clock';

function packetTitle({ format, error }: StreamFormat): string {
  const lines: string[] = [];
  if (format) {
    const { file, resolved, reason } = format;
    lines.push(
      `Format ${resolved.name}`,
      `File ${file}`,
      reason === 'chosen' ? 'Chosen for this stream' : `Named by ${reason.ipFile}`
    );
  }
  if (error !== undefined) {
    lines.push(format ? `Shown as before this error: ${error}` : error);
  }
  return lines.join('\n');
}

/** Why there are no beats to show; undefined with beats. */
function noteFor({ beats, clock, supply, isGone }: StreamState): string | undefined {
  if (isGone) {
    return NOT_IN_RUN_NOTE;
  }
  if (beats) {
    return beats.starts.length === 0 ? 'No beats' : undefined;
  }
  if (clock !== 'known') {
    return NO_CLOCK;
  }
  return NO_DATA_NOTES[supply];
}

/** The texts of the changes that bring the value of a beat; the others have none. */
function beatTexts(beats: Int32Array, textOf: (beat: number) => string): ValueTexts {
  const text = keepRecent((change) => {
    const beat = beats[change];
    return beat === NO_BEAT ? '' : textOf(beat);
  });
  return {
    text,
    shortText: (change, maxLength) => {
      const full = text(change);
      return full.length <= maxLength ? full : null;
    },
  };
}

/** The name of the section of a beat, with its number when the section can have several. */
function beatText(format: ResolvedFormat, beats: WaveBeats, beat: number): string {
  const section = beats.sections[beat];
  if (section === TRAILING_SECTION) {
    return 'trailing';
  }
  const { name, count } = format.beats[section];
  const text = count === 1 ? name : `${name} ${beats.positions[beat] + 1}`;
  return isTruncated(beats.flags[beat]) ? `${text} (truncated)` : text;
}

function packetView(state: StreamState, waves: BeatWaves | undefined): RowView {
  const { format: resolved } = state.format;
  const { error } = state.format;
  const common = {
    name: resolved?.resolved.name ?? NO_NAME,
    scope: '',
    title: packetTitle(state.format),
    error,
    isScalar: false,
  };
  if (!resolved) {
    return { ...common, note: error };
  }
  const note = noteFor(state);
  if (note !== undefined || !state.beats || !waves) {
    return {
      ...common,
      note: note === NO_CLOCK && state.clock === 'choosable' ? `${note}, press P to pick it` : note,
    };
  }
  const { beats } = state;
  const data = waves.packet();
  return {
    ...common,
    data,
    values: beatTexts(data.beats, (beat) => beatText(resolved.resolved, beats, beat)),
  };
}

function wordsOf(beats: WaveBeats, signal: string): WaveWords | undefined {
  const port = Object.keys(beats.ports).find((name) => isSameSignal(name, signal));
  return port === undefined ? undefined : beats.ports[port];
}

function fieldView(
  { field, radix }: WaveField,
  state: StreamState,
  waves: BeatWaves | undefined
): RowView {
  const { name, path, signal, lsb, width, definition } = field;
  const place = `${signal}${bitRange(lsb + width - 1, lsb)}`;
  const common = {
    name,
    scope: '',
    title: [path, place, definition.description].filter(Boolean).join('\n'),
    isScalar: false,
  };
  const note = noteFor(state);
  if (note !== undefined || !state.beats || !waves) {
    return { ...common, note };
  }
  const words = wordsOf(state.beats, signal);
  if (!words) {
    // The decoder reads 0 there, which would look like a value of the design.
    return { ...common, title: `${common.title}\nThe interface has no ${signal}`, note: '' };
  }
  const data = waves.field(field, words);
  if (data.times.length === 0) {
    return { ...common, note: 'No beats' };
  }
  const format =
    radix === 'format'
      ? createFieldText(definition)
      : (word: WaveWords): string => formatVector(word, 0, radix);
  return {
    ...common,
    data,
    values: beatTexts(data.beats, (beat) => format(sliceWord(words, beat, lsb, width))),
  };
}

export type PacketViewSource = (row: WavePacket | WaveField, state: StreamState) => RowView;

function isSameState(a: StreamState, b: StreamState): boolean {
  return (
    a.format === b.format &&
    a.beats === b.beats &&
    a.clock === b.clock &&
    a.supply === b.supply &&
    a.isGone === b.isGone
  );
}

/** Makes the view of a row when it is first shown and keeps it until what it shows changes. */
export function createPacketViewSource(): PacketViewSource {
  // A field with another radix or definition is another object.
  const views = new WeakMap<WavePacket | WaveField, { state: StreamState; view: RowView }>();
  const wavesOf = new WeakMap<WaveBeats, BeatWaves>();
  return (row, state) => {
    const known = views.get(row);
    if (known && isSameState(known.state, state)) {
      return known.view;
    }
    const { beats } = state;
    let waves = beats && wavesOf.get(beats);
    if (beats && !waves) {
      waves = createBeatWaves(beats);
      wavesOf.set(beats, waves);
    }
    const view = row.kind === 'packet' ? packetView(state, waves) : fieldView(row, state, waves);
    views.set(row, { state, view });
    return view;
  };
}
