/** A layout is one unit: undo and redo over a load change its rows and formats together. */

import type { WaveHierarchy, WaveStreamFormat } from '../../../../shared/messages/waveform';
import type { LayoutRow } from '../../../../shared/waveLayout';
import type { RowHistoryAction } from '../../../../webview/waveform/logic/rowHistory';
import { act, load, openPage, reopen, save, setFormats, type LayoutPage } from './layoutPage';
import { field, format, packetFormat, section } from './packetData';
import { file } from './runFiles';
import { showEntries, type Shown } from './showEntries';

const DATA = 'u.s_tdata[15:0]';
const design = file('u.aclk', DATA, 'u.s_tvalid', 'u.s_tready', 'u.other');
const withoutStream = file('u.other');

const HEADER = field('header', 0, 8, { fields: [field('low', 0, 4), field('high', 4, 4)] });
const FIELDS = [HEADER, field('body', 8, 4), field('crc', 12, 4)];
const formatOf = (name: string, id: number, fields = FIELDS): WaveStreamFormat => ({
  stream: 0,
  format: packetFormat({ ...format(section('all', { tdata: fields })), name }, id),
});
const BLOCK = formatOf('block', 1);
const OTHER = formatOf('other', 2);
const WRONG: WaveStreamFormat = { stream: 0, error: 'line 3' };
const NONE: WaveStreamFormat = { stream: 0 };

const undo: RowHistoryAction = { type: 'undo' };
const redo: RowHistoryAction = { type: 'redo' };
const show = ({ history }: LayoutPage): Shown[] => showEntries(history.list.entries);

/** With groups between and in fields, radixes, states, and without `low`. */
const ARRANGED: LayoutRow[] = [
  { field: 'crc', radix: 'unsigned' },
  {
    group: 'Mine',
    collapsed: true,
    rows: [
      { divider: 'start' },
      {
        field: 'header',
        expanded: true,
        rows: [{ group: 'In', rows: [{ field: 'header.high', radix: 'binary' }] }],
      },
    ],
  },
  { packet: 'block' },
  { field: 'body' },
];
const SHOWN = ['1', 'crc', ['Mine-', '|start', ['header', ['In', 'high']]], 'packet', 'body'];
const GIVEN = ['1', 'packet', ['header-', 'low', 'high'], 'body', 'crc'];
const arranged: LayoutRow[] = [
  { signal: DATA, format: 'block', rows: ARRANGED },
  { signal: 'u.other' },
];

/** The formats of another layout, and whether the rows of `block` can show with them. */
const OTHERS: [name: string, format: WaveStreamFormat][] = [
  ['no format', NONE],
  ['another format', OTHER],
  ['an error', WRONG],
  ['a new version of the same format', formatOf('block', 3)],
];

describe('undo and redo over a load', () => {
  const start = setFormats(openPage(design, arranged), BLOCK);

  it.each(OTHERS)('bring back arranged packet rows after %s', (_, other) => {
    expect(show(start)).toEqual([SHOWN, 4]);
    const loaded = setFormats(load(start, [{ signal: DATA }]), other);
    const undone = act(loaded, undo);
    expect(undone.history.load).toBe(0);
    expect(save(undone)).toEqual(arranged);
    const answered = setFormats(undone, BLOCK);
    expect(show(answered)).toEqual([SHOWN, 4]);
    expect(save(answered)).toEqual(arranged);

    const redone = act(answered, redo);
    expect(save(redone)).toEqual([{ signal: DATA }]);
    expect(show(setFormats(redone, other))).toEqual(show(loaded));
  });

  it('show the rows at once when the format is the same', () => {
    const undone = act(load(start, [{ signal: 'u.other' }]), undo);
    expect(show(undone)).toEqual([SHOWN, 4]);
    expect(show(act(load(start, [{ signal: DATA }]), undo))).toEqual([SHOWN, 4]);
  });

  it('bring back what the user has made of the rows of the layout', () => {
    const rows: LayoutRow[] = [{ signal: DATA, format: 'other', rows: [{ field: 'header' }] }];
    const loaded = setFormats(load(start, rows), OTHER);
    const [, header] = loaded.history.list.keys;
    const changed = act(
      loaded,
      { type: 'collapse', key: header, isCollapsed: false },
      { type: 'select', key: header },
      { type: 'setRadix', radix: 'binary' },
      { type: 'collapse', key: header, isCollapsed: true }
    );
    const before = setFormats(act(changed, undo, undo), BLOCK);
    expect(show(before)).toEqual([SHOWN, 4]);
    expect(show(setFormats(act(before, redo), OTHER))).toEqual([['1', ['header-', 'low', 'high']]]);
    const after = setFormats(act(before, redo, redo), OTHER);
    expect(save(after)).toEqual(save(changed));
    expect(save(setFormats(act(after, undo), OTHER))).toEqual(rows);
  });

  it('keep rows that are collapsed as the format gives them', () => {
    const given: LayoutRow[] = [{ signal: DATA, collapsed: true }];
    const page = setFormats(openPage(design, given), BLOCK);
    for (const [, other] of OTHERS) {
      const undone = act(setFormats(load(page, arranged), other), undo);
      expect(save(undone)).toEqual(given);
      expect(show(setFormats(undone, BLOCK))).toEqual([['1-', ...GIVEN.slice(1)]]);
    }
  });

  it('do not bring back rows that the user removed', () => {
    const none: LayoutRow[] = [{ signal: DATA, format: 'block', rows: [] }];
    const page = act(setFormats(openPage(design, none), BLOCK), {
      type: 'setRadix',
      radix: 'binary',
    });
    // The user picks the format for the other layout that it has already.
    const loaded = setFormats(load(page, [{ signal: DATA }]), BLOCK);
    expect(show(act(loaded, undo))).toEqual([1]);
    expect(save(act(loaded, undo))).toEqual(save(page));
    expect(save(act(loaded, undo, undo))).toEqual(none);
  });

  it('go over more steps before the host has answered', () => {
    const [, , mine] = start.history.list.keys;
    const edited = act(
      start,
      { type: 'select', key: mine },
      { type: 'ungroup' },
      { type: 'setRadix', radix: 'ascii' }
    );
    const header = edited.history.list.rows.find(
      ({ entry }) => entry.kind === 'field' && entry.field.path === 'header'
    )!;
    const key = 'id' in header.entry ? -header.entry.id : 0;
    // No step, so it holds for the steps before too.
    const changed = act(edited, { type: 'collapse', key, isCollapsed: true });
    const loaded = setFormats(load(changed, [{ signal: DATA }]), OTHER);
    const [slow, quick] = [
      act(setFormats(act(loaded, undo), BLOCK), undo),
      setFormats(act(loaded, undo, undo), BLOCK),
    ];
    expect(show(quick)).toEqual(show(slow));
    expect(save(quick)).toEqual(save(slow));
    const [slowFirst, quickFirst] = [
      act(slow, undo),
      setFormats(act(loaded, undo, undo, undo), BLOCK),
    ];
    expect(show(quickFirst)).toEqual(show(slowFirst));
    expect(save(quickFirst)).toEqual(save(slowFirst));
    const again = setFormats(act(loaded, undo, undo, undo, redo, redo), BLOCK);
    expect(save(again)).toEqual(save(changed));
  });

  it('stand late answers of the host for the layout that was on show', () => {
    const rows: LayoutRow[] = [{ signal: DATA, format: 'other', rows: [{ field: 'crc' }] }];
    const loaded = setFormats(load(start, rows), OTHER);
    // Each undo and redo gets its answer only after the last one.
    const page = setFormats(act(loaded, undo, redo, undo, redo), BLOCK);
    expect(save(page)).toEqual(rows);
    const done = [OTHER, BLOCK, OTHER].reduce((each, answer) => setFormats(each, answer), page);
    expect(show(done)).toEqual([['1', 'crc']]);
    // The answer to the load comes after the undo.
    const early = setFormats(setFormats(act(load(start, rows), undo), OTHER), BLOCK);
    expect(show(early)).toEqual([SHOWN, 4]);
  });

  it('keep what the user has arranged instead of rows that still wait', () => {
    // The stream does not get the format that the layout has rows for.
    const loaded = setFormats(load(start, [{ signal: DATA }]), OTHER);
    const waiting = load(loaded, arranged, 2);
    const [, packet] = waiting.history.list.keys;
    const changed = act(waiting, { type: 'select', key: packet }, { type: 'remove' });
    const there = setFormats(act(load(changed, [], 3), undo), WRONG);
    expect(save(there)).toEqual(save(changed));
    expect(save(setFormats(there, BLOCK))).toEqual(save(changed));
    expect(show(setFormats(there, OTHER))).toEqual(show(changed));
  });

  it('leave it to the user to pick another format afterwards', () => {
    const undone = act(setFormats(load(start, [{ signal: DATA }]), OTHER), undo);
    const answered = act(setFormats(undone, BLOCK), { type: 'pickFormat' });
    const picked = setFormats(answered, OTHER);
    expect(show(picked)).toEqual([GIVEN, 4]);
    expect(save(picked)).toEqual([{ signal: DATA }, { signal: 'u.other' }]);
    expect(show(setFormats(picked, BLOCK))).toEqual([GIVEN, 4]);
  });

  it('keep the rows while the stream or its signal is not in the run', () => {
    const loaded = setFormats(load(start, [{ signal: DATA }]), OTHER);
    const gone = act(reopen(loaded, withoutStream), undo);
    expect(save(gone)).toEqual(arranged);
    const back = setFormats(reopen(gone, design), BLOCK);
    expect(show(back)).toEqual([SHOWN, 4]);

    const missing = load(openPage(withoutStream, arranged), [{ signal: 'u.other' }]);
    const undone = act(missing, undo);
    expect(save(undone)).toEqual(arranged);
    expect(save(setFormats(reopen(undone, design), BLOCK))).toEqual(arranged);
  });
});

describe('a random mix of load, undo, redo, edits, runs and late answers', () => {
  const LAYOUTS: LayoutRow[][] = [
    arranged,
    [{ signal: DATA, format: 'other', rows: [{ field: 'header', expanded: true }] }],
    [{ signal: DATA, collapsed: true }],
    [{ group: 'All', rows: [{ signal: DATA }, { signal: 'u.other' }] }],
    [{ signal: 'u.other' }, { signal: 'u.not_there[3:0]' }],
  ];

  it('always gives the rows that were there before', () => {
    let seed = 11;
    const random = (limit: number): number => {
      seed = (seed * 48271) % 2147483647;
      return seed % limit;
    };
    let compared = 0;
    for (let round = 0; round < 300; round++) {
      let page = openPage(design);
      /** The formats of each layout, by its number. */
      const formats = [[NONE, BLOCK][random(2)]];
      /** What the host has sent, and the page has not received. */
      let pending = [formats[0]];
      /** The rows after each number of steps, unless the user has collapsed something since. */
      let known: (string | undefined)[] = [];
      let loads = [0];
      const collapsedIn = new Set<number>();
      let isGone = false;
      const receiveAll = (): void => {
        page = pending.reduce((each, answer) => setFormats(each, answer), page);
        pending = [];
      };
      const showLoad = (): void => {
        pending.push(formats[page.history.load]);
      };
      const open = (run: WaveHierarchy): void => {
        receiveAll();
        page = reopen(page, run);
        isGone = run !== design;
        showLoad();
      };
      const step = (change: () => LayoutPage): void => {
        receiveAll();
        const { position } = page.history;
        check();
        page = change();
        if (page.history.position > position) {
          known = known.slice(0, position + 1);
          loads = [...loads.slice(0, position + 1), page.history.load];
        }
      };
      const check = (): void => {
        const { position } = page.history;
        const [saved, all] = [JSON.stringify(save(page)), JSON.stringify(show(page))];
        const before = known[position];
        if (before !== undefined) {
          compared++;
          // Complete also while the formats of another layout are there.
          expect(saved).toBe(before.split('\n')[0]);
        }
        // A stream that is gone gets no format.
        if (pending.length === 0 && !isGone) {
          known[position] = known[position] ?? `${saved}\n${all}`;
          expect(`${saved}\n${all}`).toBe(known[position]);
        }
      };
      const edit = (...changes: RowHistoryAction[]): void =>
        step(() => {
          if (isGone) {
            open(design);
            receiveAll();
          }
          // The row of an error alone has no format to save it for.
          return formats[page.history.load] === WRONG ? page : act(page, ...select(), ...changes);
        });
      const go = (action: RowHistoryAction): void => {
        const { load: before, position } = page.history;
        page = act(page, action);
        if (page.history.load !== before) {
          showLoad();
        } else if (collapsedIn.has(before)) {
          // A step that is undone does not remember what was collapsed after it.
          known[position] = undefined;
        }
      };
      const select = (): RowHistoryAction[] => {
        const { keys } = page.history.list;
        return keys.length === 0 ? [] : [{ type: 'select', key: keys[random(keys.length)] }];
      };
      const actions: (() => void)[] = [
        () => {
          step(() => load(page, LAYOUTS[random(LAYOUTS.length)], formats.length));
          formats.push([NONE, BLOCK, OTHER, WRONG][random(4)]);
          showLoad();
        },
        () => go(undo),
        () => go(undo),
        () => go(redo),
        () => go(redo),
        () => edit({ type: 'remove' }),
        () => edit({ type: 'setRadix', radix: 'binary' }),
        () => edit({ type: 'group' }, { type: 'cancelRename' }),
        () => {
          receiveAll();
          const { position, load: now } = page.history;
          page = act(page, ...select(), { type: 'collapse' });
          // It holds for the other steps of this layout too.
          known = known.map((each, at) => (loads[at] === now ? undefined : each));
          known[position] = undefined;
          collapsedIn.add(now);
        },
        () => open([design, withoutStream][random(2)]),
        receiveAll,
        receiveAll,
      ];
      for (let at = 0; at < 30; at++) {
        actions[random(actions.length)]();
        check();
      }
    }
    expect(compared).toBeGreaterThan(1000);
  });
});
