/** Whether values are known, by change: indexed once per signal, so drawing never reads bits. */

import type { WaveSignalData } from '../../../shared/messages/waveform';

/** Ordered by weight: where one place stands for several values, the highest state shows. */
export const KNOWN = 0;
export const HIGH_Z = 1;
export const UNKNOWN = 2;
/** There is no value, such as between the beats of a stream. It never stands for other places. */
export const EMPTY = 3;
export type ValueState = typeof KNOWN | typeof HIGH_Z | typeof UNKNOWN | typeof EMPTY;

/** The changes to a value that is not known, as sorted change indices. */
export interface StateIndex {
  unknown: number[];
  highZ: number[];
  /**
   * For each change the beat that it starts, or `NO_BEAT` for the end of one. Absent for signals
   * and fields, where every change has a value. Two ends never follow each other.
   */
  beats?: Int32Array;
}

export const NO_BEAT = -1;

/** A signal as the host sent it, with the states of its values. */
export type IndexedSignal = WaveSignalData & { states: StateIndex };

/** The state of a value with the given bit, by character code; anything but 0, 1, h, l, z is x. */
const BIT_STATES = new Uint8Array(256).fill(UNKNOWN);
for (const [bit, state] of Object.entries({
  '0': KNOWN,
  '1': KNOWN,
  h: KNOWN,
  l: KNOWN,
  z: HIGH_Z,
})) {
  BIT_STATES[bit.charCodeAt(0)] = state;
}

/** The state of the bits `first`..`end - 1`, given as characters. */
export function readState(bits: Uint8Array, first: number, end: number): ValueState {
  let state: number = KNOWN;
  for (let at = first; at < end && state !== UNKNOWN; at++) {
    const bit = BIT_STATES[bits[at]];
    if (bit > state) {
      state = bit;
    }
  }
  return state as ValueState;
}

export function indexStates(data: WaveSignalData): IndexedSignal {
  const states: StateIndex = { unknown: [], highZ: [] };
  if (data.kind === 'logic') {
    for (let index = 0; index < data.times.length; index++) {
      const state = readState(data.values, index * data.width, (index + 1) * data.width);
      if (state === UNKNOWN) {
        states.unknown.push(index);
      } else if (state === HIGH_Z) {
        states.highZ.push(index);
      }
    }
  }
  return { ...data, states };
}

/** Whether the sorted `indices` have one in `first`..`end - 1`. */
function hasIndexIn(indices: number[], first: number, end: number): boolean {
  let low = 0;
  let high = indices.length;
  while (low < high) {
    const middle = (low + high) >>> 1;
    if (indices[middle] < first) {
      low = middle + 1;
    } else {
      high = middle;
    }
  }
  return low < indices.length && indices[low] < end;
}

/** The highest state among the changes `first`..`end - 1`. */
export function stateOfRange(states: StateIndex, first: number, end: number): ValueState {
  if (end === first + 1 && states.beats?.[first] === NO_BEAT) {
    return EMPTY;
  }
  if (hasIndexIn(states.unknown, first, end)) {
    return UNKNOWN;
  }
  return hasIndexIn(states.highZ, first, end) ? HIGH_Z : KNOWN;
}

export function stateOf(states: StateIndex, index: number): ValueState {
  return stateOfRange(states, index, index + 1);
}
