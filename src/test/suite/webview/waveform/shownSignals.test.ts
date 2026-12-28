import type { LayoutRow } from '../../../../shared/waveLayout';
import { createShownMarks, type ShownMark } from '../../../../webview/waveform/logic/shownSignals';
import { act, add, openPage, pathOf, reopen, setFormats, type LayoutPage } from './layoutPage';
import { field, format, packetFormat, section } from './packetData';
import { file } from './runFiles';

/** The marks of all scopes and variables of the file, by their paths. */
function marksOf(page: LayoutPage): Record<string, string> {
  const { tree } = page.state.run;
  const markOf = createShownMarks(tree)(page.history.list.entries);
  const marks: Record<string, string> = {};
  const put = (path: string, mark: ShownMark | undefined): void => {
    if (mark) {
      marks[path] = `${mark.isAll ? 'all' : 'some'}: ${mark.text}`;
    }
  };
  const visit = (scope: number, path: string): void => {
    tree.scopes[scope].forEach((index) => {
      const own = path + tree.hierarchy.scopes[index].name;
      put(own, markOf({ kind: 'scope', index }));
      visit(index, `${own}.`);
    });
    tree.vars[scope].forEach((index) => put(pathOf(page, index), markOf({ kind: 'var', index })));
  };
  visit(tree.hierarchy.scopes.length, '');
  return marks;
}

const SHOWN = 'all: In the waves';
const design = file('top', 'tb.clk', 'tb.u.a', 'tb.u.v.b', 'tb.u.v.c', 'tb.w.d');

describe('the marks of what is in the waves', () => {
  it('are none for an empty list', () => {
    expect(marksOf(openPage(design))).toEqual({});
  });

  it('count the signals at every level below a module', () => {
    const some = add(openPage(design), /v\.b/);
    expect(marksOf(some)).toEqual({
      tb: 'some: 1 of 5 signals in the waves',
      'tb.u': 'some: 1 of 3 signals in the waves',
      'tb.u.v': 'some: 1 of 2 signals in the waves',
      'tb.u.v.b': SHOWN,
    });
    expect(marksOf(add(some, /v\.c|w\.d/))).toMatchObject({
      tb: 'some: 3 of 5 signals in the waves',
      'tb.u': 'some: 2 of 3 signals in the waves',
      'tb.u.v': 'all: All 2 signals in the waves',
      'tb.w': 'all: Its signal is in the waves',
    });
    expect(marksOf(add(some, /./)).tb).toBe('all: All 5 signals in the waves');
  });

  it('are on a signal outside any module, which counts for none', () => {
    expect(marksOf(add(openPage(design), /top/))).toEqual({ top: SHOWN });
  });

  it('are the same for signals in collapsed groups inside others', () => {
    const rows: LayoutRow[] = [
      {
        group: 'Outer',
        collapsed: true,
        rows: [
          { divider: 'x' },
          { group: 'Inner', collapsed: true, rows: [{ signal: 'tb.u.v.b' }] },
          { signal: 'tb.u.v.c' },
        ],
      },
    ];
    expect(marksOf(openPage(design, rows))['tb.u.v']).toBe('all: All 2 signals in the waves');
  });

  it('do not count packet rows', () => {
    const stream = file('u.aclk', 'u.s_tdata[15:0]', 'u.s_tvalid', 'u.s_tready');
    const resolved = format(section('all', { tdata: [field('a', 0, 4), field('b', 4, 4)] }));
    const page = setFormats(add(openPage(stream), /tdata/), {
      stream: 0,
      format: packetFormat(resolved),
    });
    expect(page.history.list.rows.length).toBeGreaterThan(3);
    expect(marksOf(page)).toEqual({
      u: 'some: 1 of 4 signals in the waves',
      'u.s_tdata[15:0]': SHOWN,
    });
  });

  it('are for the very signal, not for another name of it', () => {
    const { vars, ...rest } = design;
    const aliases = { ...rest, vars: vars.map((each) => ({ ...each, signalId: 0 })) };
    expect(marksOf(add(openPage(aliases), /clk/))).toEqual({
      tb: 'some: 1 of 5 signals in the waves',
      'tb.clk': SHOWN,
    });
  });

  it('count a signal once', () => {
    const page = add(openPage(design), /v\.b/);
    const { entries } = page.history.list;
    const markOf = createShownMarks(page.state.run.tree)([...entries, ...entries]);
    const { scopes } = page.state.run.tree.hierarchy;
    const index = scopes.findIndex(({ name }) => name === 'v');
    expect(markOf({ kind: 'scope', index })?.text).toBe('1 of 2 signals in the waves');
  });

  it('follow a new run, without the signals that it does not have', () => {
    const page = add(openPage(design), /v\./);
    const next = reopen(page, file('tb.u.v.new', 'tb.u.v.c', 'tb.u.a'));
    expect(marksOf(next)).toEqual({
      tb: 'some: 1 of 3 signals in the waves',
      'tb.u': 'some: 1 of 3 signals in the waves',
      'tb.u.v': 'some: 1 of 2 signals in the waves',
      'tb.u.v.c': SHOWN,
    });
    const gone = reopen(page, file('tb.u.v.new'));
    expect(marksOf(gone)).toEqual({});
    expect(marksOf(reopen(gone, design))).toEqual(marksOf(page));
  });

  it('follow removing and undo', () => {
    const page = add(openPage(design), /w\.d/);
    const removed = act(page, { type: 'remove' });
    expect(marksOf(removed)).toEqual({});
    expect(marksOf(act(removed, { type: 'undo' }))).toEqual(marksOf(page));
  });

  it('are none for a module without signals', () => {
    const empty = file('tb.a');
    empty.scopes.push({ name: 'package', parent: -1 });
    const page = add(openPage(empty), /./);
    const markOf = createShownMarks(page.state.run.tree)(page.history.list.entries);
    expect(markOf({ kind: 'scope', index: 1 })).toBeUndefined();
  });
});
