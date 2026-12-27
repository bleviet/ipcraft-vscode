import type { WaveSignalData } from '../../../../shared/messages/waveform';
import {
  HIGH_Z,
  indexStates,
  KNOWN,
  stateOf,
  stateOfRange,
  UNKNOWN,
} from '../../../../webview/waveform/logic/valueState';

function indexed(values: string[]) {
  const data: WaveSignalData = {
    signalId: 0,
    kind: 'logic',
    width: values[0].length,
    times: Float64Array.from(values, (_, i) => i),
    values: Uint8Array.from(values.join(''), (bit) => bit.charCodeAt(0)),
  };
  return indexStates(data).states;
}

describe('value states', () => {
  it.each([
    ['0101', KNOWN],
    ['hl01', KNOWN],
    ['zz01', HIGH_Z],
    ['zx01', UNKNOWN],
    ['u', UNKNOWN],
    ['w', UNKNOWN],
    ['-', UNKNOWN],
  ])('%s has state %d', (bits, state) => {
    expect(stateOf(indexed([bits]), 0)).toBe(state);
  });

  it('gives a range its highest state', () => {
    const states = indexed(['0', 'z', '1', 'x', '0', 'z']);
    expect(states).toEqual({ unknown: [3], highZ: [1, 5] });
    expect(stateOfRange(states, 0, 1)).toBe(KNOWN);
    expect(stateOfRange(states, 0, 3)).toBe(HIGH_Z);
    expect(stateOfRange(states, 1, 4)).toBe(UNKNOWN);
    expect(stateOfRange(states, 4, 5)).toBe(KNOWN);
    expect(stateOfRange(states, 4, 6)).toBe(HIGH_Z);
  });

  it('counts every other kind of value as known', () => {
    const data = { signalId: 0, times: Float64Array.from([0]) };
    expect(indexStates({ ...data, kind: 'string', values: ['x'] }).states).toEqual({
      unknown: [],
      highZ: [],
    });
  });
});
