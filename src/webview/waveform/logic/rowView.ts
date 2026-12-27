import type { WaveHierarchy, WaveSignalData } from '../../../shared/messages/waveform';
import type { BeatWave } from './beatWave';
import type { WaveSignal } from './rowEntries';
import { scopePath } from './signalTree';
import { changeIndexAt } from './changes';
import { getSignal, type SignalPages } from './signalPages';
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

export function varLabel(hierarchy: WaveHierarchy, varIndex: number): string {
  const { name, range } = hierarchy.vars[varIndex];
  return name + (range ?? '');
}

function noteFor(data: WaveSignalData | undefined, hasProblem: boolean): string | undefined {
  if (!data) {
    return hasProblem ? 'Not available' : 'Loading…';
  }
  return data.times.length === 0 ? 'No changes' : undefined;
}

export function createRowView(
  hierarchy: WaveHierarchy,
  { varIndex, radix }: WaveSignal,
  data: IndexedSignal | undefined,
  hasProblem: boolean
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
    note: noteFor(data, hasProblem),
    isScalar: variable.width === 1 && variable.enumId === undefined,
  };
}

export type RowViewSource = (
  signal: WaveSignal,
  signals: SignalPages,
  hasProblem: boolean
) => RowView;

/**
 * Makes the view of a row when the row is first shown and keeps it, with its formatted values,
 * until its radix or its data changes.
 */
export function createRowViewSource(hierarchy: WaveHierarchy): RowViewSource {
  // A signal with another radix is another object.
  const views = new WeakMap<WaveSignal, RowView>();
  return (signal, signals, hasProblem) => {
    const data = getSignal(signals, hierarchy.vars[signal.varIndex].signalId);
    const known = views.get(signal);
    if (known && known.data === data && known.note === noteFor(data, hasProblem)) {
      return known;
    }
    const view = createRowView(hierarchy, signal, data, hasProblem);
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
