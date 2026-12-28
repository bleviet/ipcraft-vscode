import type { WaveHierarchy, WaveVar } from '../../../shared/messages/waveform';
import type { BeatWave } from './beatWave';
import type { WaveSignal } from './rowEntries';
import { scopePath } from './signalTree';
import { changeIndexAt } from './changes';
import { hasEdges } from './edges';
import { NOT_IN_RUN } from './nextRun';
import { getSignal, type SignalPages } from './signalPages';
import { NO_DATA_NOTES, NOT_IN_RUN_NOTE, type Supply } from './supply';
import { createValueTexts, type ValueTexts } from './valueFormat';
import { EMPTY, stateOf, type IndexedSignal, type ValueState } from './valueState';

/** What the row list and the canvas need to show a row with a wave. */
export interface RowView {
  /** Name with its bit range. */
  name: string;
  /** Path of its scope; empty for the rows of a packet format. */
  scope: string;
  /** Tooltip of the name. */
  title: string;
  /** What is wrong with the row although it may show values. */
  error?: string;
  /** Absent until the host has sent it. */
  data?: IndexedSignal | BeatWave;
  /** The values of `data` as text. */
  values?: ValueTexts;
  /** Shown instead of a wave when there is none. */
  note?: string;
  /** Drawn as a line between two levels instead of a lane. */
  isScalar: boolean;
}

/** A row with a wave to draw. */
export type LoadedRow = RowView & Required<Pick<RowView, 'data' | 'values'>>;

export function isLoaded(row: RowView): row is LoadedRow {
  return row.note === undefined;
}

/** Whether a row has values, or gets them when they are read. */
export function canHaveValues({ note }: RowView): boolean {
  return note === undefined || note === NO_DATA_NOTES.open;
}

export function varLabel(hierarchy: WaveHierarchy, varIndex: number): string {
  const { name, range } = hierarchy.vars[varIndex];
  return name + (range ?? '');
}

function noteFor(
  { signalId }: WaveVar,
  data: IndexedSignal | undefined,
  supply: Supply
): string | undefined {
  if (signalId === NOT_IN_RUN) {
    return NOT_IN_RUN_NOTE;
  }
  if (!data) {
    return NO_DATA_NOTES[supply];
  }
  return data.times.length === 0 ? 'No changes' : undefined;
}

export function createRowView(
  hierarchy: WaveHierarchy,
  { varIndex, radix }: WaveSignal,
  data: IndexedSignal | undefined,
  supply: Supply
): RowView {
  const variable = hierarchy.vars[varIndex];
  const name = varLabel(hierarchy, varIndex);
  const scope = scopePath(hierarchy, variable.scope);
  return {
    name,
    scope,
    title: scope ? `${scope}.${name}` : name,
    data,
    values: data && createValueTexts(data, variable, hierarchy.enums, radix),
    note: noteFor(variable, data, supply),
    isScalar: variable.width === 1 && variable.enumId === undefined,
  };
}

export type RowViewSource = (signal: WaveSignal, signals: SignalPages, supply: Supply) => RowView;

/**
 * Makes the view of a row when the row is first shown and keeps it, with its formatted values,
 * until its radix or its data changes.
 */
export function createRowViewSource(hierarchy: WaveHierarchy): RowViewSource {
  // A signal with another radix is another object.
  const views = new WeakMap<WaveSignal, RowView>();
  return (signal, signals, supply) => {
    const variable = hierarchy.vars[signal.varIndex];
    const data = getSignal(signals, variable.signalId);
    const known = views.get(signal);
    if (known && known.data === data && known.note === noteFor(variable, data, supply)) {
      return known;
    }
    const view = createRowView(hierarchy, signal, data, supply);
    views.set(signal, view);
    return view;
  };
}

export interface ValueAt {
  text: string;
  state: ValueState;
}

/** The times that the cursor jumps to: the changes of a signal or field, and where a beat starts. */
export function jumpTimes({ data }: RowView): Float64Array | undefined {
  return data?.kind === 'beats' ? data.stops : data?.times;
}

/** The signal whose edges the cursor jumps to; undefined when it has none. */
export function edgeSignal({ data }: RowView): IndexedSignal | undefined {
  // A field has beats, not edges.
  return data && data.kind !== 'beats' && hasEdges(data) ? data : undefined;
}

/**
 * The value of a row at `time`; null without data, without a cursor, before the first change and
 * between beats.
 */
export function valueAt({ data, values }: RowView, time: number | null): ValueAt | null {
  if (!data || !values || time === null) {
    return null;
  }
  const index = changeIndexAt(data.times, time);
  const state = index === -1 ? EMPTY : stateOf(data.states, index);
  return state === EMPTY ? null : { text: values.text(index), state };
}
