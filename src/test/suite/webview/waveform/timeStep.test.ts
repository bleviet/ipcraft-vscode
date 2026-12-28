import { LAYOUT_TIME_UNITS } from '../../../../shared/waveLayout';
import {
  shownTimescale,
  timeStepLabel,
  timeUnitOf,
} from '../../../../webview/waveform/logic/timeStep';

const FS = { factor: 1, exponent: -15 };
const assumed = { timescale: FS, isTimescaleAssumed: true };

describe('shownTimescale', () => {
  it('is that of the file when the file names it, whatever is chosen', () => {
    const timescale = { factor: 10, exponent: -12 };
    expect(shownTimescale({ timescale, isTimescaleAssumed: false }, 'ms')).toBe(timescale);
  });

  it('is the usual one of the format until one is chosen', () => {
    expect(shownTimescale(assumed, undefined)).toBe(FS);
    expect(LAYOUT_TIME_UNITS.map((unit) => shownTimescale(assumed, unit))).toEqual(
      [-15, -12, -9, -6, -3].map((exponent) => ({ factor: 1, exponent }))
    );
  });

  it('is the same object each time, so that nothing is painted again', () => {
    expect(shownTimescale(assumed, 'ps')).toBe(shownTimescale(assumed, 'ps'));
  });
});

it('names each unit, and finds the unit of a time scale', () => {
  expect(LAYOUT_TIME_UNITS.map(timeStepLabel)).toEqual(['1 fs', '1 ps', '1 ns', '1 µs', '1 ms']);
  LAYOUT_TIME_UNITS.forEach((unit) => expect(timeUnitOf(shownTimescale(assumed, unit))).toBe(unit));
});
