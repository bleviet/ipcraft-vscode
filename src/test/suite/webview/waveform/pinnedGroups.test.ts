import {
  createPinnedGroups,
  pinnedHeight,
  rowsInView,
  type PinnedGroup,
} from '../../../../webview/waveform/logic/pinnedGroups';
import {
  visibleEntryRows,
  type ListRow,
  type WaveEntry,
} from '../../../../webview/waveform/logic/rowEntries';
import {
  HEADER_HEIGHT,
  ROW_HEIGHT,
  scrollToRow,
} from '../../../../webview/waveform/logic/rowGeometry';
import { wavePointAt } from '../../../../webview/waveform/logic/wavePoint';
import type { WaveRows } from '../../../../webview/waveform/logic/waveRows';

let lastId = 0;
const signal = (members?: WaveEntry[]): WaveEntry => ({
  kind: 'signal',
  varIndex: ++lastId,
  radix: 'hex',
  members,
});
const signals = (count: number): WaveEntry[] => Array.from({ length: count }, () => signal());
const divider = (): WaveEntry => ({ kind: 'divider', id: ++lastId, name: '' });
const group = (members: WaveEntry[], isCollapsed = false): WaveEntry => ({
  ...{ kind: 'group', id: ++lastId, name: 'G', origin: null },
  isCollapsed,
  members,
});

/** Room for ten pinned headers. */
const HIGH = 30 * ROW_HEIGHT;
/** The pinned headers as [row, top], at a scroll position in rows. */
const pinnedAt = (entries: WaveEntry[], scrolled: number, viewHeight = HIGH): number[][] =>
  createPinnedGroups(visibleEntryRows(entries))
    .at(scrolled * ROW_HEIGHT, viewHeight)
    .map(({ index, top }) => [index, top]);

describe('pinned groups', () => {
  it('pins nothing where the headers are in their own places', () => {
    const entries = [group([group(signals(5)), ...signals(5)])];
    expect(pinnedAt(entries, 0)).toEqual([]);
    expect(pinnedAt(entries, -0.5)).toEqual([]);
    expect(pinnedAt([signal(), ...entries], 1)).toEqual([]);
    expect(pinnedAt([], 0)).toEqual([]);
    expect(pinnedAt([], 3)).toEqual([]);
  });

  it('pins the header of a group that is scrolled out, wholly or in part', () => {
    const entries = [signal(), group(signals(5)), signal()];
    expect(pinnedAt(entries, 0.5)).toEqual([]);
    expect(pinnedAt(entries, 1.25)).toEqual([[1, 0]]);
    expect(pinnedAt(entries, 3)).toEqual([[1, 0]]);
  });

  it('pins no header that is out of its place by less than a pixel', () => {
    // 0 (1, 2 (3...)): with a zoom level the browser gives other positions than those asked for.
    const entries = [group([signal(), group(signals(9))]), ...signals(9)];
    const groups = createPinnedGroups(visibleEntryRows(entries));
    expect(groups.at(0.33, HIGH)).toEqual([]);
    expect(groups.at(24.33, HIGH)).toEqual([{ index: 0, top: 0 }]);
    expect(groups.at(24.99, HIGH)).toEqual([{ index: 0, top: 0 }]);
    expect(groups.at(25, HIGH)).toHaveLength(2);

    const next = [...signals(2), group(signals(9))];
    expect(createPinnedGroups(visibleEntryRows(next)).at(48.33, HIGH)).toEqual([]);
    expect(createPinnedGroups(visibleEntryRows(next)).at(49, HIGH)).toEqual([{ index: 2, top: 0 }]);
  });

  it('stacks the headers of nested groups', () => {
    // 0 (1, 2 (3, 4 (5...)))
    const entries = [group([signal(), group([signal(), group(signals(9))])])];
    expect(pinnedAt(entries, 0.5)).toEqual([[0, 0]]);
    // The second one is in its slot, and gets pinned right after that.
    expect(pinnedAt(entries, 1)).toEqual([[0, 0]]);
    expect(pinnedAt(entries, 1.5)).toEqual([
      [0, 0],
      [2, 24],
    ]);
    expect(pinnedAt(entries, 5)).toEqual([
      [0, 0],
      [2, 24],
      [4, 48],
    ]);
  });

  it('lets the end of a group push its header out', () => {
    // 0 (1 (2, 3, 4), 5, 6), 7
    const entries = [group([group(signals(3)), ...signals(2)]), ...signals(9)];
    expect(pinnedAt(entries, 3)).toEqual([
      [0, 0],
      [1, 24],
    ]);
    // The inner one slides behind the outer one, and that one behind the ruler.
    expect(pinnedAt(entries, 3.25)).toEqual([
      [0, 0],
      [1, 18],
    ]);
    expect(pinnedAt(entries, 4)).toEqual([[0, 0]]);
    expect(pinnedAt(entries, 6)).toEqual([[0, 0]]);
    expect(pinnedAt(entries, 6.75)).toEqual([[0, -18]]);
    expect(pinnedAt(entries, 7)).toEqual([]);
  });

  it('goes on with the next group', () => {
    // 0 (1, 2), 3 (4, 5)
    const entries = [group(signals(2)), group(signals(2)), ...signals(9)];
    expect(pinnedAt(entries, 2.5)).toEqual([[0, -12]]);
    expect(pinnedAt(entries, 3)).toEqual([]);
    expect(pinnedAt(entries, 3.5)).toEqual([[3, 0]]);
  });

  it('pins no collapsed group, divider or signal', () => {
    const entries = [
      ...[divider(), group(signals(3), true), signal()],
      signal([group(signals(3)), signal()]),
      ...signals(9),
    ];
    for (let scrolled = 0; scrolled < 9; scrolled += 0.25) {
      expect(pinnedAt(entries, scrolled)).toEqual([]);
    }
    // In a group its header is alone, also above the groups of a signal.
    const inside = [group([divider(), signal([group(signals(9))])])];
    expect(pinnedAt(inside, 5)).toEqual([[0, 0]]);
    expect(createPinnedGroups(visibleEntryRows(inside)).coverAbove(6, HIGH)).toBe(ROW_HEIGHT);
  });

  it('takes a third of the view at most, for the outermost groups', () => {
    const entries = [group([group([group(signals(20))])])];
    const groups = createPinnedGroups(visibleEntryRows(entries));
    const counts = [-30, 0, 71, 72, 143, 144, 216, 900].map((viewHeight) => {
      const pinned = pinnedAt(entries, 5, viewHeight);
      expect(pinned.map(([index]) => index)).toEqual(pinned.map((_, level) => level));
      expect(groups.coverAbove(9, viewHeight)).toBe(pinned.length * ROW_HEIGHT);
      return pinned.length;
    });
    expect(counts).toEqual([0, 0, 0, 1, 1, 2, 3, 3]);
  });

  it('pins nothing below the last row', () => {
    const entries = [group([group(signals(2))])];
    expect(pinnedAt(entries, 3)).toEqual([[0, 0]]);
    expect(pinnedAt(entries, 3.5)).toEqual([[0, -12]]);
    expect(pinnedAt(entries, 4)).toEqual([]);
    expect(pinnedAt(entries, 400)).toEqual([]);
  });

  it('counts no row as in view that is behind a pinned header, or that has a copy there', () => {
    // 0 (1, 2 (3, 4, ...))
    const rows = visibleEntryRows([group([signal(), group(signals(20))])]);
    const inView = (scrolled: number): number[] =>
      rowsInView(createPinnedGroups(rows), scrolled * ROW_HEIGHT, 6 * ROW_HEIGHT, rows.length);
    expect(inView(0)).toEqual([0, 1, 2, 3, 4, 5]);
    expect(inView(1)).toEqual([2, 3, 4, 5, 6]);
    // More than half of 2 is below the header of 0, but its own copy is above it.
    expect(inView(1.25)).toEqual([3, 4, 5, 6]);
    expect(inView(4)).toEqual([6, 7, 8, 9]);
  });

  it('handles many rows and levels', () => {
    const rows: ListRow[] = Array.from({ length: 175_000 }, (_, index) => ({
      entry: index < 1000 ? group([]) : signal(),
      depth: Math.min(index, 1000),
      modulePath: null,
    }));
    const pinned = createPinnedGroups(rows).at(170_000 * ROW_HEIGHT, HIGH);
    expect(pinned.map(({ index }) => index)).toEqual([0, 1, 2, 3, 4, 5, 6, 7, 8, 9]);
  });
});

describe('a position in the waves', () => {
  const times = Float64Array.from([0, 50]);
  const rows = { count: 9, viewAt: () => ({ data: { times } }) } as unknown as WaveRows;
  const pointAt = (y: number, pinned: PinnedGroup[]) =>
    wavePointAt(
      { rows, pinned, scrollTop: 60, viewport: { start: 0, end: 100 }, width: 100 },
      52,
      HEADER_HEIGHT + y
    );

  it('is beside the rows on a pinned header', () => {
    const pinned = [
      { index: 0, top: 0 },
      { index: 1, top: 14 },
    ];
    expect(pinnedHeight(pinned)).toBe(38);
    expect(pointAt(37, pinned)).toEqual({ x: 52, row: null, time: 52 });
    expect(pointAt(38, pinned)).toEqual({ x: 52, row: 4, time: 50 });
    expect(pointAt(0, [])).toEqual({ x: 52, row: 2, time: 50 });
  });
});

describe('random lists', () => {
  /** The same numbers in each run (mulberry32). */
  function createRandom(seed: number): (below: number) => number {
    let state = seed;
    return (below) => {
      state = (state + 0x6d2b79f5) | 0;
      let bits = Math.imul(state ^ (state >>> 15), 1 | state);
      bits = (bits + Math.imul(bits ^ (bits >>> 7), 61 | bits)) ^ bits;
      return ((bits ^ (bits >>> 14)) >>> 0) % below;
    };
  }

  function randomEntries(random: (below: number) => number, depth: number): WaveEntry[] {
    return Array.from({ length: 1 + random(5) }, () => {
      const kind = depth < 5 ? random(8) : 0;
      if (kind < 3) {
        return random(6) === 0 ? divider() : signal();
      }
      const members = randomEntries(random, depth + 1);
      return kind === 3 ? signal(members) : group(members, random(6) === 0);
    });
  }

  /** The rows around a row, the outermost first. */
  function around(rows: readonly ListRow[], row: number): number[] {
    const found: number[] = [];
    for (let index = row - 1, depth = rows[row].depth; index >= 0; index--) {
      if (rows[index].depth < depth) {
        found.unshift(index);
        depth = rows[index].depth;
      }
    }
    return found;
  }
  const isGroup = ({ entry }: ListRow): boolean => entry.kind === 'group';
  const isOpen = ({ entry }: ListRow): boolean => entry.kind === 'group' && !entry.isCollapsed;

  function naivePinned(rows: readonly ListRow[], scrollTop: number, limit: number): PinnedGroup[] {
    const pinned: PinnedGroup[] = [];
    for (let level = 0; level < limit; level++) {
      const slot = level * ROW_HEIGHT;
      const under = rows.findIndex((_, row) => (row + 1) * ROW_HEIGHT > scrollTop + slot);
      const index = under === -1 ? undefined : [...around(rows, under), under][level];
      const isOut = index !== undefined && scrollTop + slot - index * ROW_HEIGHT >= 1;
      if (!isOut || !isOpen(rows[index])) {
        break;
      }
      const after = rows.findIndex(({ depth }, row) => row > index && depth <= level);
      const end = (after === -1 ? rows.length : after) * ROW_HEIGHT - scrollTop;
      pinned.push({ index, top: Math.min(slot, end - ROW_HEIGHT) });
    }
    return pinned;
  }

  const random = createRandom(7);
  const lists = Array.from({ length: 60 }, () => visibleEntryRows(randomEntries(random, 0)));

  it('pin the headers around the rows below the ruler', () => {
    let most = 0;
    for (const rows of lists) {
      const groups = createPinnedGroups(rows);
      for (let round = 0; round < 40; round++) {
        const scrollTop = random(rows.length * ROW_HEIGHT * 4 + 40) / 4;
        const limit = random(6);
        const pinned = groups.at(scrollTop, limit * 3 * ROW_HEIGHT);
        expect(pinned).toEqual(naivePinned(rows, scrollTop, limit));
        most = Math.max(most, pinned.length);
        pinned.forEach(({ index, top }, level) => {
          expect(top).toBeGreaterThan(level === 0 ? -ROW_HEIGHT : pinned[level - 1].top);
          const under = Math.floor(scrollTop / ROW_HEIGHT) + level;
          expect([...around(rows, under), under]).toContain(index);
        });
      }
    }
    expect(most).toBe(5);
  });

  it('cover no row that is scrolled to, and as little more as possible', () => {
    for (const rows of lists) {
      const groups = createPinnedGroups(rows);
      rows.forEach((_, row) => {
        const viewHeight = (3 + random(20)) * ROW_HEIGHT;
        const cover = groups.coverAbove(row, viewHeight);
        const levels = around(rows, row).map((index) => isGroup(rows[index]));
        const unbroken = levels.includes(false) ? levels.indexOf(false) : levels.length;
        const limit = Math.floor(viewHeight / 3 / ROW_HEIGHT);
        expect(cover).toBe(Math.min(unbroken, limit) * ROW_HEIGHT);

        const from = random(rows.length * ROW_HEIGHT);
        const scrollTop = scrollToRow(row, from, viewHeight, ROW_HEIGHT, row, cover);
        const topAt = (scrolled: number): number => row * ROW_HEIGHT - scrolled;
        const coveredAt = (scrolled: number): number =>
          pinnedHeight(groups.at(scrolled, viewHeight));
        expect(topAt(scrollTop)).toBeGreaterThanOrEqual(coveredAt(scrollTop));
        expect(topAt(scrollTop) + ROW_HEIGHT).toBeLessThanOrEqual(viewHeight);
        // Anywhere below that place the row is in full view, and right above it is not.
        const lower = random(row * ROW_HEIGHT - cover + 1);
        expect(topAt(lower)).toBeGreaterThanOrEqual(coveredAt(lower));
        if (cover > 0) {
          const above = row * ROW_HEIGHT - cover + 1;
          // Its own pinned copy can be what is there.
          const others = groups.at(above, viewHeight).filter(({ index }) => index !== row);
          expect(topAt(above)).toBeLessThan(pinnedHeight(others));
        }
      });
    }
  });
});
