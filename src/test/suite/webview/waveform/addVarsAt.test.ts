/** Signals of the panel that are dropped at a place in the waves. */

import type { WaveStreamFormat } from '../../../../shared/messages/waveform';
import type { LayoutRow } from '../../../../shared/waveLayout';
import {
  entryKey,
  forEachEntry,
  type WaveEntry,
} from '../../../../webview/waveform/logic/rowEntries';
import type { RowHistoryAction } from '../../../../webview/waveform/logic/rowHistory';
import {
  act,
  add,
  addAt,
  load,
  openPage,
  pathOf,
  save,
  setFormats,
  type LayoutPage,
} from './layoutPage';
import { field, format, packetFormat, section } from './packetData';
import { file } from './runFiles';

const AXI = Object.entries({
  ...{ aw: ['addr', 'valid', 'ready'], w: ['data', 'strb', 'valid', 'ready'] },
  ...{ b: ['resp', 'valid', 'ready'], ar: ['addr', 'valid', 'ready'] },
  r: ['data', 'resp', 'valid', 'ready'],
}).flatMap(([channel, names]) => names.map((name) => channel + name));
const design = file(
  ...['a', 'b', 'c', 'd'].map((name) => `tb.u0.${name}`),
  ...['e', 'f'].map((name) => `tb.u1.${name}`),
  ...['x', ...AXI.map((name) => `s_axi_${name}`), 'm_tdata', 'm_tvalid', 'm_tready'].map(
    (name) => `tb.bus.${name}`
  ),
  ...['aclk', 's_tdata[15:0]', 's_tvalid', 's_tready'].map((name) => `tb.st.${name}`),
  'top'
);
/** The stream of `s_tdata`. */
const block: WaveStreamFormat = {
  stream: 1,
  format: packetFormat(
    format(section('all', { tdata: [field('low', 0, 8), field('high', 8, 8)] }))
  ),
};

type Shown = string | Shown[];
const ADDRESS = ['Write address', 's_axi_awaddr', 's_axi_awvalid', 's_axi_awready'];
const S_AXI: Shown[] = [
  's_axi',
  ADDRESS,
  ['Write data', 's_axi_wdata', 's_axi_wstrb', 's_axi_wvalid', 's_axi_wready'],
  ['Write response', 's_axi_bresp', 's_axi_bvalid', 's_axi_bready'],
  ['Read address', 's_axi_araddr', 's_axi_arvalid', 's_axi_arready'],
  ['Read data', 's_axi_rdata', 's_axi_rresp', 's_axi_rvalid', 's_axi_rready'],
];
const M: Shown[] = ['m', 'm_tdata', 'm_tvalid', 'm_tready'];

/** As `showEntries`, with the names of signals and without packet rows. */
function show(page: LayoutPage, entries = page.history.list.entries): Shown[] {
  return entries.map((entry): Shown => {
    switch (entry.kind) {
      case 'signal':
        return pathOf(page, entry.varIndex).replace(/^tb\.\w+\.|\[.*/g, '');
      case 'group':
        return [entry.name + (entry.isCollapsed ? '-' : ''), ...show(page, entry.members)];
      case 'divider':
        return `|${entry.name}`;
      default:
        return entry.kind;
    }
  });
}
/** The key of an entry by what `show` gives for it, also when a collapsed group hides it. */
function keyOf(page: LayoutPage, name: string): number {
  const found: WaveEntry[] = [];
  forEachEntry(page.history.list.entries, (entry) => {
    const [shown] = show(page, [entry]);
    if ((Array.isArray(shown) ? shown[0] : shown) === name) {
      found.push(entry);
    }
  });
  expect(found).toHaveLength(1);
  return entryKey(found[0]);
}
const before = (page: LayoutPage, name: string, parent?: string) => ({
  parent: parent === undefined ? null : keyOf(page, parent),
  before: keyOf(page, name),
});
const endOf = (page: LayoutPage, parent: string) => ({ parent: keyOf(page, parent), before: null });
const END = { parent: null, before: null };

const click = (key: number, ctrlKey = false): RowHistoryAction => ({
  type: 'click',
  key,
  modifiers: { ctrlKey, shiftKey: false, metaKey: false },
});
const group = (page: LayoutPage, name: string, ...names: string[]): LayoutPage =>
  act(
    page,
    ...names.map((each, at) => click(keyOf(page, each), at > 0)),
    { type: 'group' },
    { type: 'rename', name }
  );
const collapse = (page: LayoutPage, name: string): LayoutPage =>
  act(page, { type: 'collapse', key: keyOf(page, name), isCollapsed: true });
const selected = (page: LayoutPage): Shown[] => {
  const { rows, keys, selection } = page.history.list;
  return rows
    .filter((_, row) => selection.keys.has(keys[row]))
    .map(({ entry }) => show(page, [entry])[0])
    .map((shown) => (Array.isArray(shown) ? shown[0] : shown));
};

const empty = openPage(design);
const U0 = /u0/;
/** u0 (a, b, c, d) */
const shown0 = add(empty, U0);

describe('dropping signals that are new', () => {
  it('puts single ones at the place, in the order of the tree', () => {
    expect(show(addAt(empty, /u0\.c/, END))).toEqual(['c']);
    const next = addAt(shown0, /u1\.f|top/, before(shown0, 'b', 'u0'));
    expect(show(next)).toEqual([['u0', 'a', 'f', 'top', 'b', 'c', 'd']]);
    expect(selected(next)).toEqual(['f', 'top']);
  });

  it('makes the groups of a module at the place', () => {
    const next = addAt(shown0, /u1/, before(shown0, 'c', 'u0'));
    expect(show(next)).toEqual([['u0', 'a', 'b', ['u1', 'e', 'f'], 'c', 'd']]);
    expect(selected(next)).toEqual(['u1', 'e', 'f']);
    // What is added later finds it there.
    const part = addAt(shown0, /bus\.(x|s_axi_aw)/, before(shown0, 'c', 'u0'));
    const more = add(part, /bus/);
    expect(show(more)).toEqual([['u0', 'a', 'b', show(add(empty, /bus/))[0], 'c', 'd']]);
  });

  it('keeps the groups for interfaces and channels in one for the module', () => {
    const all = addAt(shown0, /bus/, before(shown0, 'u0'));
    expect(show(all)).toEqual([...show(add(empty, /bus/)), ...show(shown0)]);
    expect(show(all)[0]).toEqual(['bus', 'x', S_AXI, M]);
  });

  it('puts several modules in one block', () => {
    const page = add(empty, /top/);
    const next = addAt(page, /u0|u1/, before(page, 'top'));
    expect(show(next)).toEqual([['u0', 'a', 'b', 'c', 'd'], ['u1', 'e', 'f'], 'top']);
  });

  it('goes last into a collapsed group, which stays so', () => {
    const page = collapse(shown0, 'u0');
    const next = addAt(page, /u1/, endOf(page, 'u0-'));
    expect(show(next)).toEqual([['u0-', 'a', 'b', 'c', 'd', ['u1', 'e', 'f']]]);
    expect(selected(next)).toEqual(['u0-']);
  });

  it('gives data the rows of its format', () => {
    const page = setFormats(shown0, block);
    const next = addAt(page, /s_tdata/, END);
    expect(show(next)).toEqual([...show(shown0), 's_tdata']);
    expect(next.history.list.rows).toHaveLength(5 + 4);
  });
});

describe('dropping signals of a module that has a group', () => {
  /** u0 (a, b), top */
  const part = add(add(empty, /u0\.[ab]/), /top/);

  it('makes no second group for some of them', () => {
    const next = addAt(part, /u0\.[cd]/, END);
    expect(show(next)).toEqual([['u0', 'a', 'b'], 'top', 'c', 'd']);
    const mixed = addAt(part, /u0\.[bc]/, END);
    expect(show(mixed)).toEqual([['u0', 'a'], 'top', 'b', 'c']);
    // The group is still the one that others join.
    const both = addAt(mixed, /u0\.d/, before(mixed, 'top'));
    expect(show(both)).toEqual([['u0', 'a'], 'd', 'top', 'b', 'c']);
    expect(show(addAt(add(empty, /u0\.[ab]|top/), /u0/, END))).toEqual([
      'top',
      ['u0', 'a', 'b', 'c', 'd'],
    ]);
  });

  it('makes the group for the new ones only when others are there without it', () => {
    const loose = addAt(add(empty, /u0\.a/), /u0\.b|top/, END);
    expect(show(loose)).toEqual(['a', 'b', 'top']);
    // As adding does.
    expect(show(add(loose, U0))).toEqual(['a', 'b', 'top', ['u0', 'c', 'd']]);
    expect(show(addAt(loose, U0, END))).toEqual(['top', 'a', 'b', ['u0', 'c', 'd']]);
  });

  it('leaves a collapsed group so that they only pass through', () => {
    const page = collapse(part, 'u0');
    expect(show(addAt(page, /u0\.[cd]/, END))).toEqual([['u0-', 'a', 'b'], 'top', 'c', 'd']);
    const around = collapse(group(page, 'Mine', 'u0-', 'top'), 'Mine');
    expect(show(addAt(around, /u0\.c/, END))).toEqual([['Mine-', ['u0-', 'a', 'b'], 'top'], 'c']);
  });

  it('moves the group as a whole with all of them, as the user has arranged it', () => {
    const named = act(
      shown0,
      click(keyOf(shown0, 'u0')),
      { type: 'startRename' },
      {
        ...{ type: 'rename', name: 'DUT' },
      }
    );
    const divided = act(
      named,
      click(keyOf(named, 'c')),
      { type: 'insertDivider' },
      {
        ...{ type: 'rename', name: 'Rest' },
      }
    );
    const inner = group(divided, 'In', 'd', 'a');
    const arranged = add(inner, /top/);
    const DUT = ['DUT', ['In', 'a', 'd'], 'b', '|Rest', 'c'];
    expect(show(arranged)).toEqual([DUT, 'top']);
    const next = addAt(arranged, U0, END);
    expect(show(next)).toEqual(['top', DUT]);
    expect(show(addAt(collapse(arranged, 'DUT'), U0, END))).toEqual([
      'top',
      ['DUT-', ...DUT.slice(1)],
    ]);
  });

  it('moves the signals when the place is in their group', () => {
    expect(show(addAt(shown0, /u0\.[ad]/, before(shown0, 'c', 'u0')))).toEqual([
      ['u0', 'b', 'a', 'd', 'c'],
    ]);
    const mixed = act(shown0, click(keyOf(shown0, 'd')), {
      ...{ type: 'moveRows', direction: -1, isRepeat: false },
    });
    expect(show(mixed)).toEqual([['u0', 'a', 'b', 'd', 'c']]);
    expect(show(addAt(mixed, U0, before(mixed, 'd', 'u0')))).toEqual(show(shown0));
    // The groups in it still go as a whole, but not those that the place is in.
    const bus = add(empty, /bus/);
    expect(show(addAt(bus, /bus/, before(bus, 's_axi_awready', 'Write address')))).toEqual([
      ['bus', ['s_axi', [ADDRESS[0], 'x', ...ADDRESS.slice(1), ...S_AXI.slice(2), M]]],
    ]);
  });

  it('finds the group of a channel or an interface that is outside of that of its module', () => {
    const bus = add(empty, /bus/);
    const next = addAt(bus, /s_axi_aw/, END);
    expect(show(next)).toEqual([['bus', 'x', [S_AXI[0], ...S_AXI.slice(2)], M], ADDRESS]);
    expect(show(addAt(next, /bus/, before(next, 'bus')))).toEqual([
      ...[['bus', 'x', [S_AXI[0], ...S_AXI.slice(2)], M], ADDRESS],
    ]);
    // One signal of it joins the group there, but only passes through.
    const less = act(next, click(keyOf(next, 's_axi_awready')), { type: 'remove' });
    const alone = addAt(less, /s_axi_awready/, before(less, 'bus'));
    expect(show(alone)).toEqual(['s_axi_awready', ...show(less)]);
    expect(show(add(less, /s_axi_awready/))).toEqual(show(next));
  });

  it('makes a new group inside of one that is there, and takes it to the place', () => {
    const page = add(empty, /bus\.x|bus\.s_axi_b|top/);
    expect(show(page)).toEqual([['bus', 'x', ['s_axi', S_AXI[3]]], 'top']);
    expect(show(addAt(page, /bus\.m_/, END))).toEqual([...show(page), M]);
  });
});

describe('dropping a module whose group has signals of others', () => {
  const shown1 = add(add(empty, /u1/), /top/);
  /** u1 (e, a, f), top */
  const mixed = addAt(shown1, /u0\.a/, before(shown1, 'f', 'u1'));
  const U1 = ['u1', 'e', 'a', 'f'];

  it('takes them along', () => {
    expect(show(mixed)).toEqual([U1, 'top']);
    const next = addAt(mixed, /u1/, END);
    expect(show(next)).toEqual(['top', U1]);
    expect(selected(next)).toEqual(U1);
    // Not without all of its own.
    expect(show(addAt(mixed, /u1\.e/, END))).toEqual([['u1', 'a', 'f'], 'top', 'e']);
    expect(show(addAt(mixed, /u1\.e|u0\.a/, END))).toEqual([['u1', 'f'], 'top', 'a', 'e']);
  });

  it('leaves them in it when they are dragged too', () => {
    const next = addAt(mixed, /u1|u0\.[ab]/, END);
    expect(show(next)).toEqual(['top', ['u0', 'b'], U1]);
    expect(selected(next)).toEqual(['u0', 'b', ...U1]);
  });

  it('moves only them when only they are dragged', () => {
    expect(show(addAt(mixed, /u0\.a/, END))).toEqual([['u1', 'e', 'f'], 'top', 'a']);
    const alone = act(mixed, click(keyOf(mixed, 'e')), click(keyOf(mixed, 'f'), true), {
      type: 'remove',
    });
    expect(show(alone)).toEqual([['u1', 'a'], 'top']);
    expect(show(addAt(alone, /u0\.a/, END))).toEqual(['top', 'a']);
    expect(show(addAt(alone, /u1/, END))).toEqual(['top', ['u1', 'a', 'e', 'f']]);
  });

  it('moves its own ones when the place is in it', () => {
    expect(show(addAt(mixed, /u1/, before(mixed, 'a', 'u1')))).toEqual([
      ['u1', 'e', 'f', 'a'],
      'top',
    ]);
  });

  it('does the same for an interface and a channel', () => {
    const bus = add(empty, /bus/);
    const page = addAt(bus, /u0\.a/, before(bus, 's_axi_awready', 'Write address'));
    const address = ['Write address', 's_axi_awaddr', 's_axi_awvalid', 'a', 's_axi_awready'];
    const axi = [S_AXI[0], address, ...S_AXI.slice(2)];
    expect(show(page)).toEqual([['bus', 'x', axi, M]]);
    expect(show(addAt(page, /s_axi_aw/, END))).toEqual([
      ['bus', 'x', [S_AXI[0], ...S_AXI.slice(2)], M],
      address,
    ]);
    expect(show(addAt(page, /s_axi/, END))).toEqual([['bus', 'x', M], axi]);
    const all = add(page, /top/);
    expect(show(addAt(all, /bus/, END))).toEqual(['top', ['bus', 'x', axi, M]]);
    // Another signal of the same module is one of its own.
    const own = addAt(bus, /bus\.x/, endOf(bus, 'Write address'));
    expect(show(addAt(own, /s_axi_aw/, END))).toEqual([
      ['bus', [S_AXI[0], ['Write address', 'x'], ...S_AXI.slice(2)], M],
      ...ADDRESS.slice(1),
    ]);
  });

  it('decides about groups in each other from the outermost', () => {
    const page = collapse(addAt(shown1, U0, before(shown1, 'f', 'u1')), 'u0');
    const inner = ['u0-', 'a', 'b', 'c', 'd'];
    expect(show(page)).toEqual([['u1', 'e', inner, 'f'], 'top']);
    expect(show(addAt(page, /u1/, END))).toEqual(['top', ['u1', 'e', inner, 'f']]);
    expect(show(addAt(page, /u0|u1/, END))).toEqual(['top', ['u1', 'e', inner, 'f']]);
    expect(show(addAt(page, U0, END))).toEqual([['u1', 'e', 'f'], 'top', inner]);
    expect(show(addAt(page, /u0|u1\.f/, END))).toEqual([['u1', 'e'], 'top', inner, 'f']);
    // Its own signals can be further inside.
    const deep = group(mixed, 'Mine', 'f');
    expect(show(addAt(deep, /u1\.e/, END))).toEqual([['u1', 'a', ['Mine', 'f']], 'top', 'e']);
    expect(show(addAt(deep, /u1/, END))).toEqual(['top', ['u1', 'e', 'a', ['Mine', 'f']]]);
  });

  it('is not held back by signals that the run does not have, as nobody can drag them', () => {
    const rows = (gone: string): LayoutRow[] => [
      {
        group: 'u1',
        origin: { module: 'tb.u1' },
        rows: [{ signal: 'tb.u1.e' }, { signal: gone }, { signal: 'tb.u1.f' }],
      },
      { signal: 'top' },
    ];
    for (const gone of ['tb.u1.gone', 'tb.u0.gone', 'tb.u9.gone', 'gone']) {
      const page = load(empty, rows(gone));
      const [shown] = show(page);
      expect(shown).toHaveLength(4);
      expect(show(addAt(page, /u1/, END))).toEqual(['top', shown]);
    }
    const own = load(empty, rows('tb.u1.gone'));
    expect(show(addAt(own, /u1\.e/, END))).toEqual([['u1', 'gone', 'f'], 'top', 'e']);
  });
});

describe('dropping signals that are elsewhere', () => {
  it('takes them out of groups of the user, which do not go with them', () => {
    const page = add(group(add(add(empty, /u1\.e/), /top/), 'Mine', 'e'), /u1\.f/);
    expect(show(page)).toEqual([['Mine', 'e'], 'top', 'f']);
    expect(show(addAt(page, /u1\.e/, END))).toEqual(['top', 'f', 'e']);
    // They can stay in it all the same.
    expect(show(addAt(page, /u1\.[ef]/, endOf(page, 'Mine')))).toEqual([['Mine', 'e', 'f'], 'top']);
  });

  it('keeps their radix and packet rows', () => {
    const page = setFormats(add(add(empty, /s_tdata/), /top/), block);
    const radix = act(page, click(keyOf(page, 's_tdata')), { type: 'setRadix', radix: 'binary' });
    const removed = act(radix, click(keyOf(radix, 'packet')), { type: 'remove' });
    const [data] = removed.history.list.entries;
    const next = addAt(removed, /s_tdata|u0\.a/, END);
    expect(show(next)).toEqual(['top', 'a', 's_tdata']);
    expect(next.history.list.entries[2]).toBe(data);
  });

  it('does nothing but select them where they are already', () => {
    const page = act(shown0, click(keyOf(shown0, 'a')));
    const { history } = addAt(page, /u0\.[bc]/, before(page, 'd', 'u0'));
    expect(history.list.entries).toBe(page.history.list.entries);
    expect(history.steps).toBe(page.history.steps);
    expect(selected({ ...page, history })).toEqual(['b', 'c']);
    const whole = addAt(page, U0, END).history;
    expect(whole.list.entries).toBe(page.history.list.entries);
    // Another order is a change.
    const swapped = addAt(page, /u0\.[ab]/, before(page, 'a', 'u0'));
    expect(swapped.history.steps).toBe(page.history.steps);
    const turned = addAt(page, /u0\.b/, before(page, 'a', 'u0'));
    expect(show(addAt(turned, /u0\.[ab]/, before(turned, 'b', 'u0')))).toEqual(show(page));
    expect(turned.history.steps).toHaveLength(page.history.steps.length + 1);
  });
});

describe('a drop of signals', () => {
  it('is refused among packet rows and at a place that is gone', () => {
    const page = setFormats(add(empty, /s_tdata/), block);
    for (const place of [
      endOf(page, 's_tdata'),
      before(page, 'packet', 's_tdata'),
      { parent: null, before: -99 },
      { parent: -99, before: null },
      { parent: null, before: keyOf(page, 'packet') },
    ]) {
      expect(addAt(page, /top/, place).history).toBe(page.history);
    }
    expect(addAt(page, /nothing/, END).history).toBe(page.history);
  });

  it('is one step and does not scroll', () => {
    const page = act(shown0, click(keyOf(shown0, 'b')));
    const next = addAt(page, /u1|u0\.b/, before(page, 'u0'));
    expect(next.history.steps).toHaveLength(page.history.steps.length + 1);
    expect(next.history.list.reveal).toBe(page.history.list.reveal);
    const undone = act(next, { type: 'undo' });
    expect(undone.history.list.entries).toBe(page.history.list.entries);
    expect(selected(undone)).toEqual(['b']);
    const redone = act(undone, { type: 'redo' });
    expect(show(redone)).toEqual(show(next));
    expect(selected(redone)).toEqual(selected(next));
  });

  it('is there in a saved layout', () => {
    const next = addAt(shown0, /bus/, before(shown0, 'c', 'u0'));
    const again = load(openPage(design), save(next));
    expect(show(again)).toEqual(show(next));
    // The groups are still those that others join.
    expect(show(add(again, /u1|top/))).toEqual([...show(next), ['u1', 'e', 'f'], 'top']);
  });
});
