import {
  changeIndexAt,
  nextChange,
  previousChange,
  snapToChange,
} from '../../../../webview/waveform/logic/changes';

const times = Float64Array.from([10, 20, 30]);

describe('change lookup', () => {
  it.each([
    [0, -1],
    [10, 0],
    [19, 0],
    [20, 1],
    [99, 2],
  ])('finds the change that sets the value at %d', (time, index) => {
    expect(changeIndexAt(times, time)).toBe(index);
  });

  it('finds the next and previous change, never the current one', () => {
    expect(nextChange(times, 10)).toBe(20);
    expect(nextChange(times, 15)).toBe(20);
    expect(nextChange(times, 30)).toBeNull();
    expect(previousChange(times, 20)).toBe(10);
    expect(previousChange(times, 25)).toBe(20);
    expect(previousChange(times, 10)).toBeNull();
    expect(nextChange(new Float64Array(0), 0)).toBeNull();
  });
});

describe('snapToChange', () => {
  const viewport = { start: 0, end: 40 };

  it('takes the nearest change within the distance', () => {
    expect(snapToChange(times, viewport, 400, 106, 6)).toBe(10);
    expect(snapToChange(times, viewport, 400, 194, 6)).toBe(20);
    expect(snapToChange(times, viewport, 400, 150, 6)).toBeNull();
    // Both are within reach when zoomed out.
    expect(snapToChange(times, viewport, 40, 16, 6)).toBe(20);
  });

  it('ignores changes outside the view', () => {
    expect(snapToChange(times, { start: 11, end: 40 }, 290, 0, 20)).toBeNull();
    expect(snapToChange(times, { start: 0, end: 0 }, 400, 0, 6)).toBeNull();
  });
});
