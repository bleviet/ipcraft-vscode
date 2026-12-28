import { layoutRuler } from '../../../../webview/waveform/logic/ruler';
import {
  formatFrequency,
  formatTime,
  stepRatio,
} from '../../../../webview/waveform/logic/timeFormat';
import { timeToX } from '../../../../webview/waveform/logic/viewport';

const PS = { factor: 1, exponent: -12 };

describe('formatTime', () => {
  it.each([
    [0, PS, '0 ps'],
    [999, PS, '999 ps'],
    [1000, PS, '1 ns'],
    [1234567, PS, '1.234567 µs'],
    [-2500, PS, '-2.5 ns'],
    [5, { factor: 100, exponent: -12 }, '500 ps'],
    [25, { factor: 10, exponent: -9 }, '250 ns'],
    [3, { factor: 1, exponent: 0 }, '3 s'],
    [7200, { factor: 1, exponent: 0 }, '7200 s'],
    [9007199254740991, { factor: 100, exponent: -15 }, '900.7199254740991 s'],
  ])('shows %d steps of %j as %s', (steps, timescale, text) => {
    expect(formatTime(steps, timescale)).toBe(text);
  });
});

describe('formatFrequency', () => {
  it.each([
    [10000, '100 MHz'],
    [-10000, '100 MHz'],
    [1000, '1 GHz'],
    [3000, '333.333 MHz'],
    [2e12, '0.5 Hz'],
  ])('shows a period of %d ps as %s', (steps, text) => {
    expect(formatFrequency(steps, PS)).toBe(text);
  });
});

it('shows a frequency with fewer digits in the unit that fits after rounding', () => {
  const texts = [8000, 13468, 30517578, 1000010, 3000].map((steps) =>
    formatFrequency(steps, PS, 4)
  );
  expect(texts).toEqual(['125 MHz', '74.25 MHz', '32.77 kHz', '1 MHz', '333.3 MHz']);
});

describe('layoutRuler', () => {
  it('puts labels in one unit at round times', () => {
    const ruler = layoutRuler({ start: 0, end: 2000000 }, 1000, PS, 7);
    expect(ruler.major.slice(0, 4).map(({ label }) => label)).toEqual([
      '0 µs',
      '0.2 µs',
      '0.4 µs',
      '0.6 µs',
    ]);
    expect(ruler.minor.slice(0, 4)).toEqual([50000, 100000, 150000, 250000]);
  });

  it('keeps room for every label, also far from 0 and when zoomed in', () => {
    for (const start of [0, 999990, 123456789012]) {
      for (const span of [10, 77, 1000, 123456]) {
        const viewport = { start, end: start + span };
        const { major } = layoutRuler(viewport, 900, PS, 7);
        expect(major.length).toBeGreaterThan(0);
        for (let i = 1; i < major.length; i++) {
          const gap =
            timeToX(viewport, 900, major[i].time) - timeToX(viewport, 900, major[i - 1].time);
          expect(gap).toBeGreaterThan(major[i - 1].label.length * 7);
        }
      }
    }
  });

  it('labels a file that ends at 0', () => {
    expect(layoutRuler({ start: 0, end: 0 }, 900, PS, 7).major).toEqual([
      { time: 0, label: '0 ps' },
    ]);
  });
});

describe('stepRatio', () => {
  it.each([
    [1, -9, 1, -9, 1],
    [1, -9, 1, -12, 1000],
    [1, -12, 1, -9, 0.001],
    [10, -12, 1, -12, 10],
    [100, -12, 1, -9, 0.1],
    [1, 0, 1, -15, 1e15],
  ])('%d * 10^%d to %d * 10^%d', (factor, exponent, nextFactor, nextExponent, ratio) => {
    const next = { factor: nextFactor, exponent: nextExponent };
    expect(stepRatio({ factor, exponent }, next)).toBe(ratio);
  });
});
