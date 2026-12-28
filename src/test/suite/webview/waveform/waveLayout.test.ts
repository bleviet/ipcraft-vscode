import type { LayoutRow } from '../../../../shared/waveLayout';
import type { RowHistoryAction } from '../../../../webview/waveform/logic/rowHistory';
import { createSignalSearch } from '../../../../webview/waveform/logic/signalSearch';
import {
  allVars,
  flattenTree,
  nodeKey,
  varsOfSelection,
} from '../../../../webview/waveform/logic/signalTree';
import {
  act,
  add,
  load,
  openPage,
  pathOf,
  receive,
  placesOf,
  reopen,
  save,
  type LayoutPage,
} from './layoutPage';
import { file } from './runFiles';
import { showEntries } from './showEntries';

const signals = (...paths: string[]): LayoutRow[] => paths.map((signal) => ({ signal }));
const AXI = ['awaddr', 'awvalid', 'awready', 'wdata', 'wvalid', 'araddr', 'arvalid', 'arready'];
const axi = (module: string, prefix = 's_axi'): string[] =>
  AXI.map((port) => `${module}.${prefix}_${port}`);

/** The entries for comparing: their ids have no meaning. */
const withoutIds = ({ history }: LayoutPage): unknown =>
  JSON.parse(
    JSON.stringify(history.list.entries, (key, value: unknown) =>
      key === 'id' ? undefined : value
    )
  );

describe('the rows of a layout', () => {
  const design = file('tb.clk', 'tb.u.level[7:0]', 'tb.u.x', 'tb.u.y', 'tb.v.z', 'top');
  const rows: LayoutRow[] = [
    { signal: 'top', radix: 'binary', color: 'magenta', clock: 'tb.clk' },
    {
      group: 'My group',
      rows: [
        { divider: '' },
        { signal: 'tb.u.level[7:0]', radix: 'signed' },
        {
          group: 'Inner',
          collapsed: true,
          rows: [...signals('tb.v.z'), { signal: 'tb.clk', color: 'gray' }],
        },
      ],
    },
    { divider: 'Output' },
    { group: 'u', origin: { module: 'tb.u' }, rows: signals('tb.u.y', 'tb.u.x') },
  ];

  it('come back as they were saved', () => {
    const page = load(openPage(design), rows);
    expect(showEntries(page.history.list.entries)).toEqual([
      5,
      ['My group', '|', 1, ['Inner-', 4, 0]],
      '|Output',
      ['u', 3, 2],
    ]);
    expect(save(page)).toEqual(rows);
    expect(save(openPage(design, rows))).toEqual(rows);
  });

  it('are those that the page has, without what is as by default', () => {
    const page = add(openPage(design), /./);
    expect(save(page)).toEqual([
      {
        group: 'u',
        origin: { module: 'tb.u' },
        rows: signals(...['level[7:0]', 'x', 'y'].map((name) => `tb.u.${name}`)),
      },
      ...signals('tb.v.z', 'tb.clk', 'top'),
    ]);
  });

  it('can be none', () => {
    const page = load(add(openPage(design), /./), []);
    expect(page.history.list).toMatchObject({ entries: [], selection: { active: null } });
    expect(save(page)).toEqual([]);
    expect(act(page, { type: 'undo' }).history.list.rows).toHaveLength(7);
    expect(save(openPage(design, []))).toEqual([]);
  });

  it('show a signal once, and no group without a signal', () => {
    const page = openPage(design, [
      ...signals('tb.clk', 'tb.clk', 'tb.no', 'tb.no'),
      { group: 'Empty', rows: [{ divider: 'only' }, ...signals('tb.clk')] },
      { packet: 'f' },
      { field: 'f' },
    ]);
    expect(save(page)).toEqual(signals('tb.clk', 'tb.no'));
  });

  it('start with the first one active, at the top', () => {
    const page = load(add(openPage(design), /./), rows.slice(1));
    const { list } = page.history;
    expect(list.selection.active).toBe(list.keys[0]);
    // The header of a group stands for the rows below it.
    expect(list.selection.keys.size).toBe(4);
    expect(list.reveal).toEqual({ first: 0, last: 0 });
  });
});

describe('the signals of a layout', () => {
  const placed = (design: string[], ...paths: string[]): string[] =>
    placesOf(openPage(file(...design), signals(...paths)));

  it('are found by path and range, then by path', () => {
    expect(placed(['a.d[7:0]', 'a.d[15:8]'], 'a.d[15:8]', 'a.d[7:0]')).toEqual([
      ...['a.d[15:8] 1', 'a.d[7:0] 0'],
    ]);
    expect(placed(['a.d[15:0]', 'a.e'], 'a.d[7:0]', 'a.e[3:0]')).toEqual(['a.d[15:0] 0', 'a.e 1']);
    expect(placed(['a.d[15:0]'], 'a.d')).toEqual(['a.d[15:0] 0']);
    // The second has its own signal, which the first must not take.
    expect(placed(['a.d[3:0]', 'a.d[9:4]'], 'a.d[7:0]', 'a.d[3:0]')).toEqual([
      ...['a.d[9:4] 1', 'a.d[3:0] 0'],
    ]);
  });

  it('are not another part of the vector when one is named twice', () => {
    expect(placed(['d[1]', 'd[0]'], 'd[1]', 'd[1]')).toEqual(['d[1] 0']);
    expect(placed(['d[9:0]'], 'd[1]', 'd[1]', 'd[1]')).toEqual(['d[9:0] 0']);
  });

  it('keep the bits that a vector does not have any more', () => {
    expect(placed(['d[1:0]'], 'd[1]', 'd[0]')).toEqual(['d[1:0] 0', 'd[0] -']);
  });

  it('of modules with one name are each found once', () => {
    const design = ['tb.u.a[7:0]', 'tb.#u.a[7:0]'];
    expect(placed(design, 'tb.u.a[7:0]', 'tb.u.a[7:0]', 'tb.u.a[7:0]')).toEqual([
      ...['tb.u.a[7:0] 0', 'tb.u.a[7:0] 1'],
    ]);
    expect(placed(design, 'tb.u.a[3:0]', 'tb.u.a[3:0]')).toEqual([
      ...['tb.u.a[7:0] 0', 'tb.u.a[7:0] 1'],
    ]);
  });

  it('that the file lacks are shown and saved, but are not in the file', () => {
    const rows = signals('tb.x', 'tb.u.v.no[7:0]', 'other.b', 'root');
    const page = openPage(file('tb.x', 'tb.u.y'), rows);
    expect(placesOf(page)).toEqual(['tb.x 0', 'tb.u.v.no[7:0] -', 'other.b -', 'root -']);
    expect(save(page)).toEqual(rows);
    const { tree } = page.state.run;
    expect(allVars(tree).map((index) => pathOf(page, index))).toEqual(['tb.u.y', 'tb.x']);
    expect(createSignalSearch(tree.hierarchy)('o').nodes).toEqual([]);
    expect(tree.hierarchy.vars[2]).toMatchObject({ width: 8, range: '[7:0]' });
    // Loading them again adds nothing.
    expect(load(page, rows).state.run).toBe(page.state.run);
  });

  it('that the file lacks are there after a reload that has them', () => {
    const page = openPage(file('tb.x'), signals('tb.u.v.no[7:0]', 'tb.x', 'root', 'tb.mem[3]'));
    const next = reopen(page, file('root', 'tb.w.k', 'tb.u.v.no[7:0]', 'tb.mem[3]', 'tb.x'));
    expect(placesOf(next)).toEqual(['tb.u.v.no[7:0] 2', 'tb.x 4', 'root 0', 'tb.mem[3] 3']);
  });

  it('are found among those of an earlier run', () => {
    const page = reopen(openPage(file('tb.x', 'tb.u.y')), file('tb.x'));
    const loaded = load(page, signals('tb.u.y', 'tb.x'));
    expect(placesOf(loaded)).toEqual(['tb.u.y -', 'tb.x 0']);
    expect(loaded.state.run).toBe(page.state.run);
  });
});

describe('the groups of a layout', () => {
  const design = ['tb.u.clk', ...axi('tb.u'), ...axi('tb.u', 'm_axi'), 'tb.v.a', 'tb.v.b'];
  const page = add(openPage(file(...design)), /clk|s_axi_aw(addr|valid)|wdata|wvalid|v\.a/);

  it('name what they were made for', () => {
    const channel = (name: string, ...ports: string[]): LayoutRow => ({
      group: name,
      origin: { module: 'tb.u', interface: 'axi s_axi_', channel: name },
      rows: signals(...ports.map((port) => `tb.u.s_axi_${port}`)),
    });
    const [module] = save(page);
    expect(module).toMatchObject({ group: 'u', origin: { module: 'tb.u' } });
    expect('rows' in module && module.rows?.[1]).toEqual({
      group: 's_axi',
      origin: { module: 'tb.u', interface: 'axi s_axi_' },
      rows: [
        channel('Write address', 'awaddr', 'awvalid'),
        channel('Write data', 'wdata', 'wvalid'),
      ],
    });
  });

  it('get the signals that are added later, as without saving', () => {
    const loaded = openPage(file(...design), save(page));
    expect(withoutIds(loaded)).toEqual(withoutIds(page));
    expect(save(add(loaded, /./))).toEqual(save(add(page, /./)));
  });

  it('get them also when the module comes with a later run', () => {
    const loaded = openPage(file('tb.v.a', 'tb.v.b'), save(page));
    expect(save(loaded)).toEqual(save(page));
    const next = reopen(loaded, file(...design));
    expect(save(add(next, /awready/))).toEqual(save(add(page, /awready/)));
  });

  it('are of the user when there are two for the same', () => {
    const origin = { module: 'tb.v' };
    const twice = openPage(file(...design), [
      { group: 'one', origin, rows: signals('tb.v.a') },
      { group: 'two', origin, rows: signals('tb.u.clk') },
    ]);
    expect(save(add(twice, /v\.b/))).toEqual([
      { group: 'one', origin, rows: signals('tb.v.a', 'tb.v.b') },
      { group: 'two', rows: signals('tb.u.clk') },
    ]);
  });

  it('belong to the module that they are in when several have its name', () => {
    const twins = file(...axi('tb.u'), ...axi('tb.#u'), 'tb.#u.b_awaddr', 'tb.#u.x');
    const all = add(openPage(twins), /aw|x$/);
    const loaded = openPage(twins, save(all));
    expect(withoutIds(loaded)).toEqual(withoutIds(all));
    expect(save(add(loaded, /./))).toEqual(save(add(all, /./)));
  });
});

describe('loading a layout', () => {
  const design = file('tb.a', 'tb.b', 'tb.c');
  const before = add(openPage(design), /[ab]$/);
  const rows: LayoutRow[] = [{ group: 'G', rows: signals('tb.no', 'tb.c') }, ...signals('tb.a')];

  it('is one step, also with signals that the file lacks', () => {
    const loaded = load(before, rows);
    expect(loaded.history.steps).toHaveLength(before.history.steps.length + 1);
    const undone = act(loaded, { type: 'undo' });
    expect(undone.history.list.entries).toBe(before.history.list.entries);
    expect(undone.history.list.selection).toBe(before.history.list.selection);
    expect(save(act(undone, { type: 'redo' }))).toEqual(rows);
  });

  it('is no step at the opening', () => {
    const { history } = openPage(design, rows);
    expect(history).toMatchObject({ steps: [], position: 0 });
  });

  it('is undone and redone over a reload', () => {
    const next = reopen(load(before, rows), file('tb.c', 'tb.no', 'tb.a', 'tb.b'));
    expect(placesOf(next)).toEqual(['tb.no 1', 'tb.c 0', 'tb.a 2']);
    const undone = act(next, { type: 'undo' });
    expect(placesOf(undone)).toEqual(['tb.a 2', 'tb.b 3']);
    expect(save(act(undone, { type: 'redo' }))).toEqual(rows);
  });

  it('does not mix up the groups of the rows before and after it', () => {
    const grouped = act(before, { type: 'selectAll' }, { type: 'group' }, { type: 'cancelRename' });
    const loaded = load(grouped, rows);
    const collapsed = act(loaded, { type: 'collapse', isCollapsed: true });
    expect(showEntries(collapsed.history.list.entries)[0]).toEqual(['G-', 3, 2]);
    const undone = act(collapsed, { type: 'undo' });
    expect(showEntries(undone.history.list.entries)).toEqual(
      showEntries(grouped.history.list.entries)
    );
  });

  it('does not come again with a reload', () => {
    const page = reopen(act(load(before, rows), { type: 'remove' }), design);
    expect(save(page)).toEqual(signals('tb.a'));
  });
});

describe('the number of the load', () => {
  const design = file('tb.a', 'tb.b', 'tb.c');
  const undo: RowHistoryAction = { type: 'undo' };
  const redo: RowHistoryAction = { type: 'redo' };
  const divider: RowHistoryAction[] = [{ type: 'insertDivider' }, { type: 'rename', name: 'x' }];
  /** The numbers after each of the actions. */
  const numbers = (page: LayoutPage, ...actions: RowHistoryAction[]): number[] =>
    actions.map((action) => {
      page = act(page, action);
      return page.history.load;
    });
  const start = add(openPage(design), /a$/);

  it('is 0 before any load, and stays with the rows of a load over other steps', () => {
    expect(start.history.load).toBe(0);
    expect(openPage(design, signals('tb.a')).history.load).toBe(0);
    const page = act(load(start, signals('tb.b')), ...divider);
    expect(page.history.load).toBe(1);
    expect(numbers(page, undo, undo, undo, redo, redo, redo)).toEqual([1, 0, 0, 0, 1, 1]);
  });

  it('is that of the rows after several loads, with other steps between them', () => {
    const one = act(load(start, signals('tb.b')), ...divider);
    const page = load(one, signals('tb.c'), 4);
    expect(numbers(page, undo, undo, undo, redo, redo, redo)).toEqual([1, 1, 0, 1, 1, 4]);
    const changed = act(page, undo, undo, undo, ...divider);
    expect(changed.history.load).toBe(0);
    expect(load(changed, [], 5).history.load).toBe(5);
  });

  it('belongs to a load that comes while the file is read again', () => {
    const reading = receive(start, { type: 'progress', fileName: '', bytesRead: 1, totalBytes: 2 });
    const page = reopen(load(reading, signals('tb.b'), 2), design);
    expect(page.history.load).toBe(2);
    expect(numbers(page, undo, redo)).toEqual([0, 2]);
    expect(reopen(act(page, undo), design).history.load).toBe(0);
  });

  it('is right when old steps are gone', () => {
    let page = load(start, signals('tb.b'), 7);
    for (let step = 0; step < 99; step++) {
      page = act(page, ...divider);
    }
    const undos = Array.from({ length: 100 }, () => undo);
    expect(numbers(page, ...undos).slice(-3)).toEqual([7, 7, 0]);
    // One more step, and the load cannot be undone any more.
    expect(numbers(act(page, ...divider), ...undos, undo).slice(-3)).toEqual([7, 7, 7]);
  });
});

describe('a deep layout', () => {
  /** `count` modules inside each other. */
  const modules = (count: number): string =>
    Array.from({ length: count }, (_, i) => `m${i}`).join('.');

  it('can name a signal at any depth that the file lacks', () => {
    const rows = signals(`${'m.'.repeat(20000)}x`);
    expect(save(openPage(file('top'), rows))).toEqual(rows);
  });

  it('works like others with 1,000 modules and 200 groups inside each other', () => {
    const module = modules(1000);
    const names = [`${module}.x`, `${module}.y`];
    let rows: LayoutRow[] = [{ group: 'inner', origin: { module }, rows: signals(names[0]) }];
    for (let level = 1; level < 200; level++) {
      rows = [{ group: `g${level}`, rows }];
    }
    const page = openPage(file('top'), rows);
    expect(save(page)).toEqual(rows);
    // Also when modules of one name need long names to tell them apart.
    const twin = names.map((name) => `other.${name}`);
    const next = reopen(load(page, rows), file('top', ...names, ...twin));
    expect(placesOf(next)).toEqual([`${names[0]} 1`]);
    const added = add(next, /y$/);
    expect(placesOf(added)).toEqual([`${names[0]} 1`, `${names[1]} 2`, `${twin[1]} 4`]);
    expect(JSON.stringify(save(added)[0])).toContain(names[1]);
    const undone = act(added, { type: 'undo' }, { type: 'undo' }, { type: 'redo' });
    expect(save(undone)).toEqual(rows);
    expect(createSignalSearch(next.state.run.tree.hierarchy)(twin[0]).nodes).toHaveLength(1);
    const { tree } = next.state.run;
    expect(flattenTree(tree, new Set(tree.hierarchy.scopes.keys()))).toHaveLength(2001 + 5);
    expect(
      varsOfSelection(tree, new Set([nodeKey({ kind: 'scope', index: 0 })]), true)
    ).toHaveLength(2);
  });
});

describe('any layout', () => {
  it('comes back as it was saved, whatever the file has', () => {
    let seed = 11;
    const random = (limit: number): number => {
      seed = (seed * 48271) % 2147483647;
      return seed % limit;
    };
    const RADIXES = ['binary', 'unsigned', 'signed', 'ascii'] as const;
    for (let round = 0; round < 400; round++) {
      const all = Array.from({ length: 12 }, (_, i) => `u${i % 3}.v${i % 2}.s${i}[${i}:0]`);
      const left = all.filter(() => random(4) > 0);
      const randomRows = (depth: number): LayoutRow[] =>
        Array.from({ length: 1 + random(4) }, (): LayoutRow[] => {
          const signal = left.pop();
          if (random(4) === 0 || !signal) {
            return [{ divider: ['', 'x'][random(2)] }];
          }
          if (depth < 3 && random(3) === 0) {
            const collapsed = random(2) === 0 && { collapsed: true };
            return [
              {
                group: `g${random(3)}`,
                ...collapsed,
                rows: [{ signal }, ...randomRows(depth + 1)],
              },
            ];
          }
          return [{ signal, ...(random(3) === 0 && { radix: RADIXES[random(4)] }) }];
        }).flat();
      const rows = randomRows(0);
      const page = openPage(file(...all.filter(() => random(3) > 0), 'other.x'), rows);
      expect(save(page)).toEqual(rows);
      expect(save(load(page, save(page)))).toEqual(rows);
      expect(save(reopen(page, file(...all.filter(() => random(3) > 0))))).toEqual(rows);
    }
  });
});
