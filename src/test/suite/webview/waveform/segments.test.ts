import {
  collectEventColumns,
  collectSegments,
  createSegmentBuffer,
  DENSE,
  OVERHANG,
} from '../../../../webview/waveform/logic/segments';
import {
  EMPTY,
  HIGH_Z,
  KNOWN,
  NO_BEAT,
  UNKNOWN,
} from '../../../../webview/waveform/logic/valueState';
import type { Viewport } from '../../../../webview/waveform/logic/viewport';

function segmentsOf(times: number[], viewport: Viewport, width: number, minWidth = 1): number[][] {
  const buffer = createSegmentBuffer();
  const signal = { times: Float64Array.from(times), states: { unknown: [], highZ: [] } };
  collectSegments(signal, viewport, width, minWidth, buffer);
  return Array.from({ length: buffer.count }, (_, i) => [
    buffer.from[i],
    buffer.to[i],
    buffer.index[i],
  ]);
}

describe('collectSegments', () => {
  const viewport = { start: 100, end: 200 };

  it('gives one piece per change and extends the outer ones past the view', () => {
    expect(segmentsOf([50, 120, 150, 250], viewport, 100)).toEqual([
      [-OVERHANG, 20, 0],
      [20, 50, 1],
      [50, 100 + OVERHANG, 2],
    ]);
  });

  it('starts at the first change when there is no value before it', () => {
    expect(segmentsOf([150], viewport, 100)).toEqual([[50, 100 + OVERHANG, 0]]);
    expect(segmentsOf([], viewport, 100)).toEqual([]);
    expect(segmentsOf([300], viewport, 100)).toEqual([]);
  });

  it('turns a column with several changes into a block, then shows the last value', () => {
    // Ten steps per pixel: 110 and 115 share column 1.
    expect(segmentsOf([100, 110, 115, 160], viewport, 10)).toEqual([
      [0, 1, 0],
      [1, 2, DENSE],
      [2, 6, 2],
      [6, 10 + OVERHANG, 3],
    ]);
  });

  it('merges neighboring blocks into one', () => {
    const times = Array.from({ length: 101 }, (_, i) => 100 + i);
    expect(segmentsOf(times, viewport, 10)).toEqual([[0, 10, DENSE]]);
  });

  it('merges neighboring narrow pieces but keeps a lone pulse', () => {
    expect(segmentsOf([0, 120, 122, 150], viewport, 100, 3)).toEqual([
      [-OVERHANG, 20, 0],
      [20, 22, 1],
      [22, 50, 2],
      [50, 100 + OVERHANG, 3],
    ]);
    expect(segmentsOf([0, 120, 122, 124, 150], viewport, 100, 3)).toEqual([
      [-OVERHANG, 20, 0],
      [20, 24, DENSE],
      [24, 50, 3],
      [50, 100 + OVERHANG, 4],
    ]);
  });

  it('shows the only value of a file that ends at 0', () => {
    expect(segmentsOf([0], { start: 0, end: 0 }, 100)).toEqual([[0, 100 + OVERHANG, 0]]);
  });

  it('keeps the time between beats apart from the beats', () => {
    const buffer = createSegmentBuffer();
    const beats = Int32Array.from([0, 1, NO_BEAT, 2, NO_BEAT]);
    const signal = {
      times: Float64Array.from([110, 111, 112, 114, 150]),
      states: { unknown: [], highZ: [], beats },
    };
    collectSegments(signal, viewport, 100, 4, buffer);
    const pieces = Array.from({ length: buffer.count }, (_, i) => [
      buffer.from[i],
      buffer.to[i],
      buffer.state[i],
    ]);
    expect(pieces).toEqual([
      [10, 12, KNOWN],
      [12, 14, EMPTY],
      [14, 50, KNOWN],
      [50, 100 + OVERHANG, EMPTY],
    ]);
  });

  it('covers the view without gaps or overlaps, whatever the density', () => {
    let seed = 1;
    const random = (): number => (seed = (seed * 48271) % 2147483647) / 2147483647;
    for (let round = 0; round < 200; round++) {
      const times = [0];
      for (let i = 0; i < 300; i++) {
        times.push(times[i] + 1 + Math.floor(random() ** 6 * 5000));
      }
      const start = random() * times[150];
      const end = start + 10 + random() * times[300];
      const pieces = segmentsOf(times, { start, end }, 97);
      expect(pieces.length).toBeLessThanOrEqual(2 * 97 + 2);
      expect(pieces[0][0]).toBeLessThanOrEqual(0);
      expect(pieces[pieces.length - 1][1]).toBeGreaterThanOrEqual(97);
      pieces.forEach(([from, to, index], i) => {
        expect(to).toBeGreaterThan(from);
        expect(from).toBe(i === 0 ? from : pieces[i - 1][1]);
        // A piece shows the value in the middle of its columns.
        if (index !== DENSE && from >= 0 && to <= 97) {
          const middle = start + ((from + to) / 2) * ((end - start) / 97);
          expect(times[index]).toBeLessThanOrEqual(middle + (end - start) / 97);
          expect(times[index + 1] ?? Infinity).toBeGreaterThanOrEqual(middle);
        }
      });
    }
  });

  it('visits a bounded number of changes', () => {
    const times = Float64Array.from({ length: 1000000 }, (_, i) => i);
    let reads = 0;
    const counted = new Proxy(times, {
      get(target, key) {
        if (key === 'length') {
          return target.length;
        }
        reads += 1;
        return target[Number(key)];
      },
    });
    const buffer = createSegmentBuffer();
    const signal = { times: counted, states: { unknown: [], highZ: [] } };
    collectSegments(signal, { start: 0, end: 999999 }, 1000, 1, buffer);
    expect(buffer.count).toBe(1);
    expect(reads).toBeLessThan(1000 * 30);
  });
});

describe('states of the pieces', () => {
  const statesOf = (
    times: number[],
    states: { unknown?: number[]; highZ?: number[] },
    viewport: Viewport,
    width: number,
    minWidth = 3
  ): number[][] => {
    const buffer = createSegmentBuffer();
    const signal = {
      times: Float64Array.from(times),
      states: { unknown: [], highZ: [], ...states },
    };
    collectSegments(signal, viewport, width, minWidth, buffer);
    return Array.from({ length: buffer.count }, (_, i) => [
      buffer.from[i],
      buffer.to[i],
      buffer.index[i],
      buffer.state[i],
    ]);
  };
  const everyStep = Array.from({ length: 201 }, (_, i) => i);
  const viewport = { start: 0, end: 200 };

  it('merges dense columns only while their state is the same', () => {
    expect(statesOf(everyStep, { unknown: [90, 91, 92], highZ: [40] }, viewport, 100)).toEqual([
      [0, 20, DENSE, KNOWN],
      [20, 21, DENSE, HIGH_Z],
      [21, 45, DENSE, KNOWN],
      [45, 47, DENSE, UNKNOWN],
      [47, 100, DENSE, KNOWN],
    ]);
  });

  it('gives a column its highest state', () => {
    expect(statesOf([0, 100, 101], { unknown: [1], highZ: [2] }, viewport, 100)).toEqual([
      [0, 50, 0, KNOWN],
      [50, 51, DENSE, UNKNOWN],
      [51, 100 + OVERHANG, 2, HIGH_Z],
    ]);
  });

  it('turns a lone narrow piece that is not known into a block', () => {
    expect(statesOf([0, 100, 102], { unknown: [1] }, viewport, 100)).toEqual([
      [0, 50, 0, KNOWN],
      [50, 51, DENSE, UNKNOWN],
      [51, 100 + OVERHANG, 2, KNOWN],
    ]);
    expect(statesOf([0, 100, 102], { unknown: [0] }, viewport, 100)[1]).toEqual([50, 51, 1, KNOWN]);
  });

  it('counts the value from before the view when it shows for less than a pixel', () => {
    const view = { start: 100, end: 300 };
    expect(statesOf([50, 101], { unknown: [0] }, view, 100)).toEqual([
      [0, 1, DENSE, UNKNOWN],
      [1, 100 + OVERHANG, 1, KNOWN],
    ]);
    // It ends where the view starts, so none of it shows.
    expect(statesOf([50, 100], { unknown: [0] }, view, 100)).toEqual([
      [0, 100 + OVERHANG, 1, KNOWN],
    ]);
  });

  it('shows every unknown change, whatever the density', () => {
    let seed = 7;
    const random = (): number => (seed = (seed * 48271) % 2147483647) / 2147483647;
    for (let round = 0; round < 200; round++) {
      const times = [0];
      for (let i = 0; i < 300; i++) {
        times.push(times[i] + 1 + Math.floor(random() ** 6 * 500));
      }
      const unknown = times.map((_, i) => i).filter(() => random() < 0.05);
      const start = Math.floor(random() * times[100]) + 0.5;
      const end = start + 10 + random() * times[200];
      const pieces = statesOf(times, { unknown }, { start, end }, 97);
      const scale = 97 / (end - start);
      for (const index of unknown) {
        const from = (times[index] - start) * scale;
        const to = ((times[index + 1] ?? Infinity) - start) * scale;
        if (to > 0 && from < 97) {
          const column = Math.max(0, Math.floor(from));
          const piece = pieces.find(([first, last]) => first <= column && column < last);
          expect(piece?.[3]).toBe(UNKNOWN);
        }
      }
      expect(pieces.length).toBeLessThanOrEqual(2 * 97 + 2);
    }
  });
});

describe('collectEventColumns', () => {
  const columnsOf = (times: number[], viewport: Viewport, width: number): number[][] => {
    const buffer = createSegmentBuffer();
    collectEventColumns(Float64Array.from(times), viewport, width, buffer);
    return Array.from({ length: buffer.count }, (_, i) => [buffer.from[i], buffer.to[i]]);
  };

  it('has a mark for every column with an event', () => {
    const viewport = { start: 0, end: 1000 };
    expect(columnsOf([100, 105, 110, 300], viewport, 100)).toEqual([
      [10, 12],
      [30, 31],
    ]);
  });

  it('leaves out events outside the view', () => {
    expect(columnsOf([50, 100, 299, 300, 400], { start: 100, end: 300 }, 100)).toEqual([
      [0, 1],
      [99, 100],
    ]);
    expect(columnsOf([0], { start: 0, end: 0 }, 100)).toEqual([[0, 1]]);
    expect(columnsOf([], { start: 0, end: 10 }, 100)).toEqual([]);
  });
});
