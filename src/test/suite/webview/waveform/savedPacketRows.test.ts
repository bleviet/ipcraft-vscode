import type { WaveStreamFormat } from '../../../../shared/messages/waveform';
import type { LayoutRow } from '../../../../shared/waveLayout';
import { entryKey, forEachEntry } from '../../../../webview/waveform/logic/rowEntries';
import type { RowHistoryAction } from '../../../../webview/waveform/logic/rowHistory';
import { act, add, load, openPage, reopen, save, setFormats, type LayoutPage } from './layoutPage';
import { field, format, packetFormat, section } from './packetData';
import { file } from './runFiles';
import { showEntries, type Shown } from './showEntries';

const DATA = 'u.s_tdata[15:0]';
const design = file('u.aclk', DATA, 'u.s_tvalid', 'u.s_tready', 'u.other');

const HEADER = field('header', 0, 8, { fields: [field('low', 0, 4), field('high', 4, 4)] });
const LANES = field('lanes', 8, 8, { array: { count: 2, stride: 4 } });
const FIELDS = [HEADER, LANES, field('crc', 16, 8)];
let lastId = 0;
/** A new version of a format, as the host sends it. */
const formatOf = (name: string, fields = FIELDS, error?: string): WaveStreamFormat => ({
  stream: 0,
  format: packetFormat({ ...format(section('all', { tdata: fields })), name }, ++lastId),
  ...(error !== undefined && { error }),
});
const WRONG: WaveStreamFormat = { stream: 0, error: 'line 3' };

const show = ({ history }: LayoutPage): Shown[] => showEntries(history.list.entries);
const steps = ({ history }: LayoutPage): number => history.steps.length;

/** Rows as a user can have arranged them: `low` and one lane are gone. */
const ARRANGED: LayoutRow[] = [
  { field: 'crc', radix: 'unsigned' },
  {
    group: 'Mine',
    collapsed: true,
    rows: [
      { divider: 'start' },
      { field: 'header', expanded: true, rows: [{ field: 'header.high', radix: 'binary' }] },
    ],
  },
  { packet: 'block' },
  { field: 'lanes', rows: [{ field: 'lanes[1]' }] },
];
const SHOWN = ['1', 'crc', ['Mine-', '|start', ['header', 'high']], 'packet', ['lanes-', '[1]']];
const GIVEN = ['1', 'packet', ['header-', 'low', 'high'], ['lanes-', '[0]', '[1]'], 'crc'];
const layout: LayoutRow[] = [
  { signal: DATA, format: 'block', rows: ARRANGED },
  { signal: 'u.other' },
];

describe('packet rows as the format gives them', () => {
  it('are not saved, only that they are collapsed', () => {
    const page = setFormats(add(openPage(design), /tdata|other/), formatOf('block'));
    expect(show(page)[0]).toEqual(['u', GIVEN, 4]);
    const rows = [{ signal: DATA }, { signal: 'u.other' }];
    const group = { group: 'u', origin: { module: 'u' } };
    expect(save(page)).toEqual([{ ...group, rows }]);
    const key = page.history.list.keys[1];
    const collapsed = act(page, { type: 'collapse', key, isCollapsed: true });
    expect(save(collapsed)).toEqual([
      { ...group, rows: [{ signal: DATA, collapsed: true }, rows[1]] },
    ]);
    const loaded = openPage(design, save(collapsed));
    expect(save(loaded)).toEqual(save(collapsed));
    expect(show(setFormats(loaded, formatOf('block')))[0]).toEqual([
      'u',
      ['1-', ...GIVEN.slice(1)],
      4,
    ]);
  });
});

describe('saved packet rows', () => {
  it('come back when the stream has their format, also when it comes later', () => {
    const waiting = openPage(design, layout);
    expect(show(waiting)).toEqual([1, 4]);
    expect(save(waiting)).toEqual(layout);
    const page = setFormats(waiting, formatOf('block'));
    expect(show(page)).toEqual([SHOWN, 4]);
    expect(save(page)).toEqual(layout);
    expect(steps(page)).toBe(0);

    const again = load(setFormats(openPage(design), formatOf('block')), layout);
    expect(show(again)).toEqual([SHOWN, 4]);
    expect(save(again)).toEqual(layout);
  });

  it('wait while the format has an error', () => {
    const wrong = setFormats(openPage(design, layout), WRONG);
    expect(show(wrong)).toEqual([['1', 'packet'], 4]);
    expect(save(wrong)).toEqual(layout);
    expect(show(setFormats(wrong, formatOf('block')))).toEqual([SHOWN, 4]);
    // Read before it became wrong.
    const old = setFormats(openPage(design, layout), formatOf('block', FIELDS, 'line 3'));
    expect(show(old)).toEqual([SHOWN, 4]);
    expect(save(setFormats(wrong, { stream: 0 }))).toEqual(layout);
  });

  it('are dropped when the stream gets another format', () => {
    const other = setFormats(openPage(design, layout), formatOf('other'));
    expect(show(other)).toEqual([GIVEN, 4]);
    expect(save(other)).toEqual([{ signal: DATA }, { signal: 'u.other' }]);
    expect(show(setFormats(other, formatOf('block')))).toEqual([GIVEN, 4]);
  });

  it('wait when a layout is loaded whose format takes the place of another', () => {
    const page = load(setFormats(openPage(design), formatOf('other')), layout);
    expect(show(page)).toEqual([GIVEN, 4]);
    expect(save(page)).toEqual(layout);
    expect(save(setFormats(page, formatOf('other', [HEADER])))).toEqual(layout);
    const done = setFormats(page, formatOf('block'));
    expect(show(done)).toEqual([SHOWN, 4]);

    // What the user arranges meanwhile is newer.
    const packet = page.history.list.keys[1];
    const arranged = act(page, { type: 'select', key: packet }, { type: 'remove' });
    expect(save(arranged)[0]).toMatchObject({ format: 'other', rows: { length: 3 } });
  });

  it('are kept while the signal is missing', () => {
    const page = openPage(file('u.other'), layout);
    expect(save(page)).toEqual(layout);
    const back = setFormats(reopen(page, design), formatOf('block'));
    expect(show(back)[0]).toEqual(['1', ...SHOWN.slice(1)]);
    expect(save(back)).toEqual(layout);
  });

  it('leave out what the format does not have', () => {
    const page = setFormats(openPage(design, layout), formatOf('block', [LANES]));
    expect(show(page)).toEqual([['1', 'packet', ['lanes-', '[1]']], 4]);
    const none = setFormats(openPage(design, layout), formatOf('block', [field('new', 0, 4)]));
    expect(show(none)).toEqual([['1', 'packet', 'new'], 4]);
  });

  it('can be none, or only the packet row', () => {
    for (const rows of [[], [{ packet: 'block' }], [{ divider: 'x' }]] as LayoutRow[][]) {
      const saved: LayoutRow[] = [{ signal: DATA, format: 'block', rows }];
      const page = setFormats(openPage(design, saved), formatOf('block'));
      expect(save(page)).toEqual(saved);
    }
  });

  it('show each field once', () => {
    const rows: LayoutRow[] = [
      ...[{ field: 'header.low' }, { field: 'header' }, { field: 'crc' }, { field: 'crc' }],
      ...[{ packet: 'block' }, { packet: 'block' }],
    ];
    const page = setFormats(
      openPage(design, [{ signal: DATA, format: 'block', rows }]),
      formatOf('block')
    );
    expect(show(page)).toEqual([['1', 'low', ['header-', 'high'], 'crc', 'packet']]);
  });

  it('follow later changes of the format like any rows', () => {
    const page = setFormats(openPage(design, layout), formatOf('block'));
    const next = setFormats(page, formatOf('block', [HEADER, field('new', 8, 4), FIELDS[2]]));
    expect(show(next)).toEqual([
      ['1', 'crc', ['Mine-', '|start', ['header', 'high'], 'new'], 'packet'],
      4,
    ]);
  });
});

describe('undo with saved packet rows', () => {
  const undo: RowHistoryAction = { type: 'undo' };
  const redo: RowHistoryAction = { type: 'redo' };
  const before = add(openPage(design), /tdata|other/);

  it('brings them back in every state of the format', () => {
    const loaded = load(before, layout);
    expect(save(act(loaded, undo, redo))).toEqual(layout);
    // The format comes before the undo, after it, or after the redo.
    const orders = [
      act(setFormats(loaded, formatOf('block')), undo, redo),
      act(setFormats(act(loaded, undo), formatOf('block')), redo),
      setFormats(act(loaded, undo, redo), formatOf('block')),
    ];
    for (const page of orders) {
      expect(show(page)).toEqual([SHOWN, 4]);
      expect(save(page)).toEqual(layout);
      expect(show(act(page, undo))).toEqual([['u', GIVEN, 4]]);
    }
  });

  it('gives the rows before with their own state', () => {
    const page = load(setFormats(before, formatOf('block')), layout);
    const [stream] = page.history.list.keys;
    const collapsed = act(page, { type: 'collapse', key: stream });
    expect(show(act(collapsed, undo))).toEqual([['u', GIVEN, 4]]);
  });

  it('keeps them waiting over other steps', () => {
    const loaded = load(before, layout);
    const [, other] = loaded.history.list.keys;
    const removed = act(loaded, { type: 'select', key: other }, { type: 'remove' });
    expect(save(removed)).toEqual([layout[0]]);
    const page = setFormats(removed, formatOf('block'));
    expect(show(page)).toEqual([SHOWN]);
    expect(show(act(page, undo))).toEqual([SHOWN, 4]);
    expect(save(act(page, undo, redo))).toEqual([layout[0]]);
  });

  it('does not bring them back after another format', () => {
    const loaded = load(before, layout);
    const [, other] = loaded.history.list.keys;
    const removed = act(loaded, { type: 'select', key: other }, { type: 'remove' });
    const dropped = setFormats(setFormats(removed, formatOf('other')), { stream: 0 });
    expect(save(act(dropped, undo))).toEqual([{ signal: DATA }, { signal: 'u.other' }]);
  });

  it('gives all rows keys of their own, whatever comes in between', () => {
    let seed = 5;
    const random = (limit: number): number => {
      seed = (seed * 48271) % 2147483647;
      return seed % limit;
    };
    for (let round = 0; round < 150; round++) {
      let page = before;
      for (let step = 0; step < 25; step++) {
        const { keys } = page.history.list;
        const key = keys.length > 0 ? keys[random(keys.length)] : null;
        const select: RowHistoryAction[] = key === null ? [] : [{ type: 'select', key }];
        const changes: (() => LayoutPage)[] = [
          () => load(page, layout),
          () => load(page, save(page)),
          () => setFormats(page, formatOf(['block', 'other'][random(2)], FIELDS.slice(random(3)))),
          () => setFormats(page, [WRONG, { stream: 0 }][random(2)]),
          () => reopen(page, [design, file('u.other')][random(2)]),
          () => add(page, /./),
          () => act(page, undo),
          () => act(page, redo),
          () => act(page, ...select, { type: 'remove' }),
          () => act(page, ...select, { type: 'group' }, { type: 'cancelRename' }),
          () => act(page, ...select, { type: 'collapse' }),
        ];
        page = changes[random(changes.length)]();
        const all: number[] = [];
        forEachEntry(page.history.list.entries, (entry) => all.push(entryKey(entry)));
        expect(new Set(all).size).toBe(all.length);
        const { selection } = page.history.list;
        selection.keys.forEach((each) => expect(page.history.list.keys).toContain(each));
        // What is saved shows the same again.
        const { formats } = page.state.packets;
        const [now] = [...formats.values()];
        const fresh = now ? setFormats(openPage(design), now) : openPage(design);
        const same = load(fresh, save(page));
        expect(save(same)).toEqual(save(page));
      }
    }
  });
});

describe('colors', () => {
  const colored = (name: string): LayoutPage => {
    const page = setFormats(openPage(design, [{ signal: DATA }]), formatOf('block'));
    const { rows, keys } = page.history.list;
    const at = rows.findIndex(({ entry }) =>
      entry.kind === 'field' ? entry.field.name === name : entry.kind === name
    );
    return act(page, { type: 'select', key: keys[at] }, { type: 'setColor', color: 'green' });
  };
  const given = [{ packet: 'block' }, { field: 'header' }, { field: 'lanes' }, { field: 'crc' }];

  it.each([
    ['packet', 0],
    ['crc', 3],
  ])('alone are enough to save the rows: %s', (name, at) => {
    const rows = given.map((each, index) => (index === at ? { ...each, color: 'green' } : each));
    const saved = [{ signal: DATA, format: 'block', rows }];
    const page = colored(name);
    expect(save(page)).toEqual(saved);
    // They come back, also from before the format is there.
    const again = openPage(design, save(page));
    expect(save(again)).toEqual(saved);
    expect(save(setFormats(again, formatOf('block')))).toEqual(saved);
    expect(save(act(page, { type: 'setColor' }))).toEqual([{ signal: DATA }]);
    expect(save(act(page, { type: 'undo' }))).toEqual([{ signal: DATA }]);
  });

  it('of fields stay after a new version of the format', () => {
    const next = setFormats(colored('crc'), formatOf('block', [...FIELDS, field('new', 24, 8)]));
    expect(save(next)).toEqual([
      {
        ...{ signal: DATA, format: 'block' },
        rows: [...given.slice(0, 3), { field: 'crc', color: 'green' }, { field: 'new' }],
      },
    ]);
  });
});
