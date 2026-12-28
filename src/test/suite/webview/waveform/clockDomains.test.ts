import type {
  WaveClockDomain,
  WaveformToWebviewMessage,
  WaveHierarchy,
} from '../../../../shared/messages/waveform';
import {
  assignColors,
  CLOCK_COLORS,
  giveColor,
  NO_COLORS,
} from '../../../../webview/waveform/logic/clockColors';
import { clocksNearFirst, selectedClock } from '../../../../webview/waveform/logic/clockChoice';
import {
  createClockFinder,
  createRowClocks,
  findShownClocks,
} from '../../../../webview/waveform/logic/clockDomains';
import { readClocks } from '../../../../webview/waveform/logic/clockNames';
import {
  NO_CLOCKS,
  withDomains,
  type ClockState,
} from '../../../../webview/waveform/logic/clockState';
import {
  clockNotice,
  domainText,
  percentText,
} from '../../../../webview/waveform/logic/clockTexts';
import { nextHierarchy } from '../../../../webview/waveform/logic/nextRun';
import type { WaveSource } from '../../../../webview/waveform/logic/rowEntries';
import type { RowList } from '../../../../webview/waveform/logic/rowList';
import { findByLetters } from '../../../../webview/waveform/logic/typeAhead';
import { createWaveRows } from '../../../../webview/waveform/logic/waveRows';
import { act, add, openPage, reopen, save, setFormats, type LayoutPage } from './layoutPage';
import { field, format, section } from './packetData';
import { file } from './runFiles';

const NS = { factor: 1, exponent: -9 };
const CLOCK = { edge: 'rising', hits: 98, changes: 100 } as const;

type DomainsMessage = Extract<WaveformToWebviewMessage, { type: 'clockDomains' }>;
/** Clocks by their variables, all with 125 MHz. */
const answer = (clocks: number[], domains: WaveClockDomain[] = []): DomainsMessage => ({
  type: 'clockDomains',
  clocks: clocks.map((varIndex) => ({ varIndex, period: 8 })),
  domains,
});
const namesOf = (design: WaveHierarchy, ...clocks: number[]): string[] =>
  readClocks(design, answer(clocks).clocks).map(({ name }) => name);

describe('the names of clocks', () => {
  it('have as much of the path as tells them apart', () => {
    const design = file('tb.clk', 'tb.a.x.clk', 'tb.b.x.clk', 'tb.axi_aclk', 'clk', 'tb.c[1]');
    expect(namesOf(design, 0, 3, 5)).toEqual(['clk', 'axi_aclk', 'c[1]']);
    expect(namesOf(design, 1, 2, 3)).toEqual(['a.x.clk', 'b.x.clk', 'axi_aclk']);
    // The outermost one has no more to say.
    expect(namesOf(design, 0, 1, 4)).toEqual(['tb.clk', 'x.clk', 'clk']);
  });

  it('can be the same when the paths are', () => {
    expect(namesOf(file('tb.#a.clk', 'tb.a.clk'), 0, 1)).toEqual(['tb.a.clk', 'tb.a.clk']);
  });

  it('are found through the indices of an earlier run', () => {
    const next = nextHierarchy(file('tb.old', 'tb.clk'), file('tb.new', 'tb.clk'));
    expect(readClocks(next, answer([1]).clocks)).toEqual([
      { varIndex: 1, signalId: 1, period: 8, path: 'tb.clk', name: 'clk' },
    ]);
    expect(readClocks(next, answer([0]).clocks)[0]).toMatchObject({ varIndex: 2, name: 'new' });
  });
});

describe('the colors of clocks', () => {
  const [first, second, third, fourth, fifth] = CLOCK_COLORS;

  it('go to the clocks in the order of their rows, five at most', () => {
    const colors = assignColors(NO_COLORS, [7, 3, 9, 1, 2, 8]);
    expect([...colors]).toEqual([
      ...[[7, first] as const, [3, second] as const, [9, third] as const],
      ...[[1, fourth] as const, [2, fifth] as const],
    ]);
  });

  it('stay while rows come, move and go', () => {
    const start = assignColors(NO_COLORS, [1, 2, 3]);
    expect(assignColors(start, [3, 1])).toBe(start);
    expect(assignColors(start, [])).toBe(start);
    const more = assignColors(start, [9, 3, 2, 1]);
    expect(more.get(9)).toBe(fourth);
    expect([1, 2, 3].map((clock) => more.get(clock))).toEqual([first, second, third]);
    const full = assignColors(more, [8, 7, 9, 3, 2, 1]);
    expect(full.get(8)).toBe(fifth);
    expect(full.has(7)).toBe(false);
    expect(assignColors(full, [8, 7, 9, 3, 2, 1])).toBe(full);
  });

  it('of a clock without rows go to the next one that needs one', () => {
    const full = assignColors(NO_COLORS, [1, 2, 3, 4, 5, 6]);
    const next = assignColors(full, [6, 1, 3, 4, 5]);
    expect(next.get(6)).toBe(second);
    expect(next.has(2)).toBe(false);
    // When its rows come back, all are taken.
    expect(assignColors(next, [2, 6, 1, 3, 4, 5])).toBe(next);
  });

  it('are given to a chosen clock, if need be from the one that has had it the longest', () => {
    const rows = [1, 2, 3, 4, 5, 6, 7];
    const full = assignColors(NO_COLORS, rows);
    expect(giveColor(full, 3, rows)).toBe(full);
    const six = giveColor(full, 6, rows);
    expect([six.get(6), six.has(1)]).toEqual([first, false]);
    expect(assignColors(six, rows)).toBe(six);
    const seven = giveColor(six, 7, rows);
    expect([seven.get(7), seven.has(2)]).toEqual([second, false]);
    // One without rows goes first.
    expect(giveColor(full, 6, [1, 2, 4, 5, 6]).get(6)).toBe(third);
  });

  it('are never the same for two clocks, whatever the rows do', () => {
    let state = 11;
    const random = (below: number): number => (state = (state * 48271) % 2147483647) % below;
    let colors = NO_COLORS;
    for (let step = 0; step < 2000; step++) {
      const rows = [...new Set(Array.from({ length: random(12) }, () => random(300)))];
      const before = colors;
      colors = assignColors(colors, rows);
      expect(new Set(colors.values()).size).toBe(colors.size);
      expect(rows.filter((clock) => colors.has(clock)).length).toBe(Math.min(rows.length, 5));
      for (const clock of rows.filter((each) => before.has(each))) {
        expect(colors.get(clock)).toBe(before.get(clock));
      }
      if (rows.length > 0) {
        colors = giveColor(colors, rows[random(rows.length)], rows);
      }
    }
  });
});

describe('the texts about clocks', () => {
  const clocks = readClocks(file('tb.axi_aclk', 'tb.aclk_copy'), answer([0]).clocks);
  const text = (domain: object): string =>
    domainText({ signalId: 5, clock: 0, ...domain } as WaveClockDomain, clocks, NS);

  it('say which clock it is and why', () => {
    expect(text({ kind: 'sure', ...CLOCK })).toBe(
      'Clock: axi_aclk, 125 MHz, 98% of changes on its rising edges'
    );
    expect(text({ kind: 'sure', ...CLOCK, edge: 'falling', hits: 100 })).toBe(
      'Clock: axi_aclk, 125 MHz, 100% of changes on its falling edges'
    );
    expect(text({ kind: 'sure', ...CLOCK, edge: 'both' })).toMatch(/on its edges$/);
    expect(text({ kind: 'clock', signalId: 0 })).toBe('Clock: axi_aclk, 125 MHz, this signal');
    expect(text({ kind: 'clock', signalId: 1 })).toBe(
      'Clock: axi_aclk, 125 MHz, of which this is a copy'
    );
  });

  it('say why it is not sure', () => {
    const unsure = { kind: 'unsure', ...CLOCK };
    expect(text({ ...unsure, hits: 1, changes: 1 })).toBe(
      'Clock: unclear, only 1 change to judge by'
    );
    expect(text({ ...unsure, hits: 5, changes: 6 })).toBe(
      'Clock: unclear, only 6 changes to judge by'
    );
    expect(text({ ...unsure, hits: 6, changes: 7 })).toMatch(/perhaps axi_aclk/);
    expect(text(unsure)).toBe('Clock: perhaps axi_aclk, other clocks fit too');
    expect(text({ kind: 'mixed' })).toBe('Clock: several, no single clock fits');
    expect(text({ kind: 'none' })).toBe('Clock: none found, changes are not on clock edges');
    expect(text({ kind: 'constant' })).toBe('Clock: unknown, no changes');
  });

  it('round no share to all or nothing', () => {
    const shares = [
      [999, 1000],
      [1000, 1000],
      [1, 1000],
      [0, 1000],
      [199, 200],
    ];
    expect(shares.map(([part, all]) => percentText(part, all))).toEqual([
      ...['99%', '100%', '1%', '0%', '99%'],
    ]);
  });

  it('say what the bar is waiting for or cannot show', () => {
    const none = { ...NO_CLOCKS, clocks: [] };
    const known = { ...NO_CLOCKS, clocks };
    const rows = { isMissing: false, hasRows: true };
    const missing = { ...rows, isMissing: true };
    expect(clockNotice(NO_CLOCKS, 'open', missing)).toBe('Looking for clocks…');
    expect(clockNotice(none, 'open', rows)).toBe('No clock found');
    expect(clockNotice(known, 'open', missing)).toBe('');
    expect(clockNotice(known, 'open', { ...rows, hasRows: false })).toMatch(/^Add signals/);
    expect(clockNotice({ ...known, isIncomplete: true }, 'open', rows)).toBe(
      'Not all possible clocks were compared'
    );
    expect(clockNotice(NO_CLOCKS, 'outdated', missing)).toBe('Reload to see the clocks');
    expect(clockNotice(known, 'ended', missing)).toBe('Reload to see all clocks');
    expect(clockNotice(known, 'outdated', rows)).toBe('');
    // A reload is no help then.
    expect(clockNotice(none, 'outdated', missing)).toBe('No clock found');
  });
});

/** clk, slow, a (clk), b (slow), c (unsure), d (mixed), e (not known) */
const DESIGN = file(
  ...['tb.clk', 'tb.v.slow', 'tb.u.a', 'tb.u.b', 'tb.u.c', 'tb.u.d', 'tb.u.e'],
  ...['tb.w.aclk', 'tb.w.s_tdata[7:0]', 'tb.w.s_tvalid']
);
const DOMAINS: WaveClockDomain[] = [
  { signalId: 0, kind: 'clock', clock: 0 },
  { signalId: 1, kind: 'clock', clock: 1 },
  { signalId: 2, kind: 'sure', clock: 0, ...CLOCK },
  { signalId: 3, kind: 'sure', clock: 1, ...CLOCK },
  { signalId: 4, kind: 'unsure', clock: 1, ...CLOCK },
  { signalId: 5, kind: 'mixed' },
  { signalId: 8, kind: 'sure', clock: 1, ...CLOCK },
];
const domains = (page: LayoutPage, of = DOMAINS): ClockState =>
  withDomains(NO_CLOCKS, answer([0, 1], of), page.state.run.tree.hierarchy);

function finderOf(page: LayoutPage, clocks = domains(page)) {
  const { hierarchy } = page.state.run.tree;
  const { rows } = page.history.list;
  const finder = createClockFinder(hierarchy, clocks, rows);
  return { finder, hierarchy, rows, shown: findShownClocks(rows, hierarchy, finder) };
}

describe('the clocks of the rows', () => {
  const shownKeys = (page: LayoutPage) =>
    [...finderOf(page).shown.rowKeys].map(([{ name }, keys]) => [name, keys]);

  it('are in the order of the rows, only those that are sure', () => {
    const page = openPage(DESIGN, [
      ...['tb.u.b', 'tb.u.c', 'tb.u.a', 'tb.u.d', 'tb.clk'].map((signal) => ({ signal })),
    ]);
    expect(shownKeys(page)).toEqual([
      ['slow', [3]],
      ['clk', [2, 0]],
    ]);
    expect(finderOf(page).shown.isMissing).toBe(false);
    expect(finderOf(add(page, /u\.e/)).shown.isMissing).toBe(true);
  });

  it('are only those of rows on show', () => {
    const page = openPage(DESIGN, [
      { group: 'G', collapsed: true, rows: [{ signal: 'tb.u.a' }] },
      { signal: 'tb.u.b' },
    ]);
    expect(shownKeys(page)).toEqual([['slow', [3]]]);
  });

  it('are those that the user has chosen, unless the run does not have them', () => {
    const page = openPage(DESIGN, [
      { signal: 'tb.u.a', clock: 'tb.v.slow' },
      { signal: 'tb.u.b', clock: 'tb.gone' },
      { signal: 'tb.u.e', clock: 'tb.clk' },
    ]);
    expect(shownKeys(page)).toEqual([
      ['slow', [2, 3]],
      ['clk', [6]],
    ]);
    const { finder, rows } = finderOf(page);
    expect(rows.map(({ entry }) => finder.textOf(entry as WaveSource, NS))).toEqual([
      'Clock: slow, 125 MHz, chosen by you',
      'Clock: slow, 125 MHz, 98% of changes on its rising edges',
      'Clock: clk, 125 MHz, chosen by you',
    ]);
    // The path stays for a run that has it.
    expect(save(page)).toContainEqual({ signal: 'tb.u.b', clock: 'tb.gone' });
  });

  it('are those of the data for the rows of a packet format', () => {
    const resolved = format(section('all', { data: [field('low', 0, 4), field('high', 4, 4)] }));
    const page = setFormats(openPage(DESIGN, [{ signal: 'tb.w.s_tdata[7:0]' }]), {
      stream: 0,
      format: { id: 1, file: 'a.pkt.yml', reason: 'chosen', resolved },
    });
    const { finder, rows } = finderOf(page);
    expect(rows).toHaveLength(4);
    expect(rows.map(({ entry }) => finder.clockOf(entry as WaveSource)?.name)).toEqual(
      Array(4).fill('slow')
    );
    const chosen = act(page, { type: 'setClock', clock: 'tb.clk' });
    const { finder: next, rows: nextRows } = finderOf(chosen);
    expect(next.clockOf(nextRows[3].entry as WaveSource)?.name).toBe('clk');
  });

  it('are found again in the next run', () => {
    const page = reopen(
      openPage(DESIGN, [{ signal: 'tb.u.a' }]),
      file('tb.u.a', 'tb.v.slow', 'tb.clk')
    );
    const clocks = withDomains(
      NO_CLOCKS,
      answer([1, 2], [{ signalId: 0, kind: 'sure', clock: 1, ...CLOCK }]),
      page.state.run.tree.hierarchy
    );
    const [clock] = finderOf(page, clocks).shown.rowKeys.keys();
    expect(clock).toMatchObject({ varIndex: 0, signalId: 2, name: 'clk' });
  });
});

describe('the rows with colors of clocks', () => {
  const page = openPage(DESIGN, [
    { signal: 'tb.u.a' },
    { signal: 'tb.u.b', color: 'magenta' },
    ...['tb.u.b', 'tb.u.c', 'tb.u.d', 'tb.u.e', 'tb.v.slow'].map((signal) => ({ signal })),
    { divider: '' },
  ]);
  const { finder, rows: listRows } = finderOf(page);
  const view = { name: 'n', scope: '', title: 'title', isScalar: true };

  it('have that of the user first, then that of the clock, or gray', () => {
    const colors = new Map([[0, 'cyan' as const]]);
    const rows = createWaveRows(page.history.list, () => view, createRowClocks(finder, colors, NS));
    expect(listRows.map((_, index) => rows.colorAt(index))).toEqual([
      ...['cyan', 'magenta', 'gray', 'gray', undefined, 'gray', undefined],
    ]);
    expect(rows.titleAt(0)).toBe('title\nClock: clk, 125 MHz, 98% of changes on its rising edges');
    expect(rows.titleAt(4)).toBe('title');
  });

  it('are as before when the run has no clock', () => {
    const clocks = withDomains(
      NO_CLOCKS,
      answer([], [{ signalId: 2, kind: 'none' }]),
      page.state.run.tree.hierarchy
    );
    const rowClocks = createRowClocks(finderOf(page, clocks).finder, new Map(), NS);
    const rows = createWaveRows(page.history.list, () => view, rowClocks);
    expect([rows.colorAt(0), rows.titleAt(0)]).toEqual([undefined, 'title']);
  });

  it('are as before without it', () => {
    const rows = createWaveRows(page.history.list, () => view);
    expect(listRows.map((_, index) => rows.colorAt(index))).toEqual([
      ...[undefined, 'magenta', undefined, undefined, undefined, undefined, undefined],
    ]);
    expect(rows.titleAt(0)).toBe('title');
  });
});

describe('choosing a clock', () => {
  const selectAll = { type: 'selectAll' } as const;
  const clocksOf = (page: LayoutPage) => domains(page).clocks!;
  const common = (page: LayoutPage) => {
    const { entries, selection }: RowList = page.history.list;
    return selectedClock(entries, selection.keys, clocksOf(page));
  };

  it('knows what the selected signals have', () => {
    const page = openPage(DESIGN, [
      { group: 'G', rows: [{ signal: 'tb.u.a' }, { signal: 'tb.u.b', clock: 'tb.gone' }] },
      { divider: 'D' },
    ]);
    // A clock that is gone has no effect.
    expect(common(page)).toBeNull();
    const chosen = act(page, { type: 'setClock', clock: 'tb.clk' });
    expect(common(chosen)?.name).toBe('clk');
    const other = act(
      chosen,
      { type: 'select', key: 2 },
      { type: 'setClock', clock: 'tb.v.slow' },
      selectAll
    );
    expect(common(other)).toBeUndefined();
  });

  it('offers those of the rows first, then those near them', () => {
    const design = file('tb.far.clk', 'tb.clk', 'tb.u.x.clk', 'tb.u.clk', 'tb.v.clk', 'tb.u.a');
    const page = openPage(design, [{ signal: 'tb.u.a' }]);
    const { hierarchy } = page.state.run.tree;
    const clocks = readClocks(hierarchy, answer([0, 1, 2, 3, 4]).clocks);
    const near = clocksNearFirst(clocks, [clocks[4]], page.history.list.rows, hierarchy);
    expect(near.map(({ varIndex }) => varIndex)).toEqual([4, 1, 3, 0, 2]);
  });
});

describe('findByLetters', () => {
  const labels = ['Automatic', 'axi_aclk', 'axi_b', 'clk', 'cclk'];

  it('finds the next label that starts with a letter, around the end', () => {
    expect(findByLetters(labels, 'a', 0)).toBe(1);
    expect(findByLetters(labels, 'A', 2)).toBe(0);
    expect(findByLetters(labels, 'x', 2)).toBe(-1);
  });

  it('stays with the active one while more letters fit it', () => {
    expect(findByLetters(labels, 'axi', 1)).toBe(1);
    expect(findByLetters(labels, 'axi_b', 1)).toBe(2);
    expect(findByLetters(labels, 'axx', 1)).toBe(-1);
  });

  it('goes on with the same letter again, unless a label starts with both', () => {
    expect(findByLetters(labels, 'aa', 1)).toBe(2);
    expect(findByLetters(labels, 'cc', 3)).toBe(4);
  });
});
