import type { WaveHierarchy } from '../../../../shared/messages/waveform';
import { createGroupPlanner } from '../../../../webview/waveform/logic/groupPlan';
import { NOT_IN_RUN } from '../../../../webview/waveform/logic/nextRun';
import { packetFields } from '../../../../webview/waveform/logic/packetFields';
import {
  NO_PACKETS,
  packetSources,
  packetsOfNextRun,
  reducePacketMessage,
  type PacketState,
  type StreamFormat,
} from '../../../../webview/waveform/logic/packetState';
import { signalsOf } from '../../../../webview/waveform/logic/rowEntries';
import {
  EMPTY_ROW_HISTORY,
  reduceRowHistory,
  type RowHistory,
  type RowHistoryAction,
} from '../../../../webview/waveform/logic/rowHistory';
import { allVars } from '../../../../webview/waveform/logic/signalTree';
import { streamFinder, streamsLike } from '../../../../webview/waveform/logic/streams';
import { openRun, type WaveRun } from '../../../../webview/waveform/logic/waveRun';
import { field, format, packetFormat, section } from './packetData';
import { file } from './runFiles';
import { showEntries, type Shown } from './showEntries';

/** The last of several runs with these files. */
const runs = (...files: WaveHierarchy[]): WaveRun =>
  files.reduce<WaveRun | undefined>(
    (before, hierarchy, at) =>
      openRun(
        {
          type: 'opened',
          run: at + 1,
          fileName: 'a.vcd',
          timescale: { factor: 1, exponent: -9 },
          endTime: 10,
          hierarchy,
        },
        before
      ),
    undefined
  )!;

const pathIn = ({ tree }: WaveRun, index: number): string => {
  const { name, scope } = tree.hierarchy.vars[index];
  return `${scope === -1 ? '' : `${tree.hierarchy.scopes[scope].name}.`}${name}`;
};

const change = (history: RowHistory, ...actions: RowHistoryAction[]): RowHistory =>
  actions.reduce(reduceRowHistory, history);
/** Adds the variables of a run whose paths fit. */
const add = (run: WaveRun, fits: RegExp): RowHistoryAction => ({
  type: 'add',
  request: createGroupPlanner(
    run.tree,
    run.interfaces
  )(allVars(run.tree).filter((index) => fits.test(pathIn(run, index)))),
});
/** The rows, with the variables by their names in a run. */
const show = (run: WaveRun, { list }: RowHistory): Shown[] => {
  const named = (shown: Shown): Shown => {
    if (Array.isArray(shown)) {
      return shown.map(named);
    }
    return typeof shown === 'number' ? run.tree.hierarchy.vars[shown].name : shown;
  };
  return showEntries(list.entries).map(named);
};

const AXI = ['awaddr', 'awvalid', 'awready', 'wdata', 'wvalid', 'araddr', 'arvalid'];
const axi = (module: string, prefix = 'a'): string[] =>
  AXI.map((port) => `${module}.${prefix}_${port}`);

describe('adding signals after a new run', () => {
  const first = file('u.clk', ...axi('u'));
  // The file has everything in another order, and a new channel and new signals between them.
  const second = file('v.x', 'u.rst', ...axi('u').reverse(), 'u.a_bvalid', 'u.a_bready', 'u.clk');

  it('puts them into the groups of their module and channel', () => {
    const one = runs(first);
    const two = runs(first, second);
    const rows = change(EMPTY_ROW_HISTORY, add(one, /clk|awaddr|awvalid|wdata|wvalid/));
    expect(show(two, change(rows, add(two, /./)))).toEqual([
      [
        'u',
        ...['clk', 'rst'],
        // First in the file now; those that are shown stay where they are.
        ['Read address', 'a_arvalid', 'a_araddr'],
        ['Write address', 'a_awaddr', 'a_awvalid', 'a_awready'],
        ['Write data', 'a_wdata', 'a_wvalid'],
        ['Write response', 'a_bvalid', 'a_bready'],
      ],
      'x',
    ]);
  });

  it('finds the channels of a module that has a second interface now', () => {
    const next = file('u.clk', ...axi('u'), ...axi('u', 'b'));
    const rows = change(EMPTY_ROW_HISTORY, add(runs(first), /awaddr|awvalid/));
    const two = runs(first, next);
    expect(show(two, change(rows, add(two, /_awready/)))).toEqual([
      ['u', 'b_awready', ['Write address', 'a_awaddr', 'a_awvalid', 'a_awready']],
    ]);
  });

  it('sorts a group whose first signal is gone behind the others', () => {
    const rows = change(EMPTY_ROW_HISTORY, add(runs(first), /awaddr|awvalid/));
    const two = runs(first, file(...axi('u').filter((path) => !path.endsWith('awaddr'))));
    // Without the address the channel is no interface any more, but the read channel is.
    expect(show(two, change(rows, add(two, /ar/)))).toEqual([
      ['u', 'a_araddr', 'a_arvalid', ['Write address', 'a_awaddr', 'a_awvalid']],
    ]);
  });

  it('has unique names for the modules that the file has', () => {
    const one = runs(file('a.u.x', 'a.u.y', 'b.u.x', 'b.u.y'), file('b.u.x', 'b.u.y'));
    expect(show(one, change(EMPTY_ROW_HISTORY, add(one, /./)))).toEqual([['u', 'x', 'y']]);
  });
});

describe('undo after a new run', () => {
  it('gives back the same signals', () => {
    const files = [file('u.a', 'u.b', 'u.c', 'v.d'), file('v.d', 'u.new', 'u.c', 'u.a')];
    const one = runs(files[0]);
    const two = runs(files[0], files[1]);
    const removed = change(
      EMPTY_ROW_HISTORY,
      add(one, /[abd]/),
      { type: 'select', key: 0 },
      { type: 'setRadix', radix: 'binary' },
      { type: 'setColor', color: 'cyan' },
      { type: 'setClock', clock: 'v.d' },
      { type: 'remove' },
      add(one, /c/)
    );
    const undone = change(removed, add(two, /new/), { type: 'undo' }, { type: 'undo' });
    expect(show(two, undone)).toEqual([['u', 'b'], 'd']);
    const all = change(undone, { type: 'undo' });
    expect(show(two, all)).toEqual([['u', 'a', 'b'], 'd']);
    expect(signalsOf(all.list.entries)[0]).toMatchObject({
      ...{ radix: 'binary', color: 'cyan', clock: 'v.d' },
    });
    expect(all.list.selection.active).toBe(0);
    const again = change(all, { type: 'redo' }, { type: 'redo' }, { type: 'redo' });
    expect(show(two, again)).toEqual([['u', 'b', 'c', 'new'], 'd']);
  });
});

const STREAM = ['aclk', 's_tdata[15:0]', 's_tvalid', 's_tready'];
const stream = (module: string): string[] => STREAM.map((name) => `${module}.${name}`);

describe('the streams of the next run', () => {
  const summary = ({ streams, tree }: WaveRun) =>
    streams.map(({ index, message, dataVar, isGone }) => {
      const { signalId } = tree.hierarchy.vars[dataVar];
      return [index, message.scope, message.dataWidth, isGone ? 'gone' : signalId];
    });

  it('keep their index, and follow the data in the new file', () => {
    const [a, b, c] = ['a', 'b', 'c'].map(stream);
    expect(summary(runs(file(...a, ...b)))).toEqual([
      [0, 'a', 16, 1],
      [1, 'b', 16, 5],
    ]);
    const wide = b.map((path) => path.replace('15', '31'));
    expect(summary(runs(file(...a, ...b), file(...c, ...wide)))).toEqual([
      [0, 'a', 16, 'gone'],
      [1, 'b', 32, 5],
      [2, 'c', 16, 1],
    ]);
    expect(summary(runs(file(...a, ...b), file(...c), file(...a, ...c)))).toEqual([
      [0, 'a', 16, 1],
      [1, 'b', 16, 'gone'],
      [2, 'c', 16, 5],
    ]);
  });

  it('are gone without a signal that they need, though the data is there', () => {
    const next = runs(
      file(...stream('a'), ...stream('b')),
      file('a.s_tdata[15:0]', ...stream('b'))
    );
    expect(next.streams.map(({ isGone }) => isGone === true)).toEqual([true, false]);
    expect(next.tree.hierarchy.vars[1].signalId).not.toBe(NOT_IN_RUN);
    expect(streamsLike(next.streams, next.streams[1])).toEqual([]);
    const find = streamFinder(next.streams);
    expect(find({ kind: 'signal', varIndex: 1, radix: 'hex' })).toBeUndefined();
    expect(find({ kind: 'packet', id: 1, stream: 0 })).toBeUndefined();
    expect(find({ kind: 'packet', id: 1, stream: 1 })?.index).toBe(1);
  });

  it('leave their rows as the user has arranged them, also what comes back with undo', () => {
    const resolved = format(section('all', { data: [field('x', 0, 4), field('y', 4, 4)] }));
    /** As the host sends it, in new objects for each run. */
    const formatOf = (id: number): StreamFormat => ({
      stream: 0,
      formatKey: 'a',
      fields: packetFields(resolved),
      format: packetFormat(resolved, id),
    });
    const setFormat = (run: WaveRun, id: number): RowHistoryAction => ({
      type: 'setPackets',
      packets: packetSources(run.streams, new Map([[0, formatOf(id)]])),
    });
    const one = runs(file(...stream('a'), 'b.z'));
    const rows = change(EMPTY_ROW_HISTORY, setFormat(one, 1), add(one, /tdata|z/));
    const [, , x] = rows.list.keys;
    const arranged = change(rows, { type: 'select', key: x }, { type: 'remove' });
    const shown = [['1', 'packet', 'y'], 'z'];
    expect(show(one, arranged)).toEqual(shown);

    const files = [file(...stream('a'), 'b.z'), file('b.z'), file('b.z', ...stream('a'))];
    const without = runs(files[0], files[1]);
    const gone = change(arranged, setFormat(without, 1));
    expect(show(without, gone)).toEqual(shown);
    const back = change(gone, setFormat(runs(...files), 7));
    expect(show(one, back)).toEqual(shown);
    expect(show(one, change(back, { type: 'undo' }))).toEqual([['1', 'packet', 'x', 'y'], 'z']);
  });

  it('leave their rows while the format is wrong after a new run, and when it is right again', () => {
    const fields = [field('x', 0, 4), field('y', 4, 4), field('z', 8, 4)];
    const answer = (state: PacketState, id: number, more: typeof fields, error?: string) =>
      reducePacketMessage(state, {
        type: 'packetFormats',
        formats: [
          {
            stream: 0,
            format: packetFormat(format(section('all', { data: [...fields, ...more] })), id),
            error,
          },
        ],
      });
    const run = runs(file(...stream('a')), file('new', ...stream('a')));
    const update = (history: RowHistory, state: PacketState): RowHistory =>
      change(history, { type: 'setPackets', packets: packetSources(run.streams, state.formats) });

    // `x` is gone, `y` is in a group, and `z` has another radix.
    const first = answer(NO_PACKETS, 1, []);
    const added = change(update(EMPTY_ROW_HISTORY, first), add(run, /tdata/));
    const [, , x, y, z] = added.list.keys;
    const arranged = change(
      added,
      { type: 'select', key: x },
      { type: 'remove' },
      { type: 'select', key: y },
      { type: 'group' },
      { type: 'rename', name: 'Mine' },
      { type: 'select', key: z },
      { type: 'setRadix', radix: 'binary' }
    );
    const radixOf = ({ list }: RowHistory) => {
      const { entry } = list.rows[list.keys.indexOf(z)];
      return entry.kind === 'field' && entry.radix;
    };
    const shown = [['1', 'packet', ['Mine', 'y'], 'z']];
    expect(show(run, arranged)).toEqual(shown);

    const wrong = answer(packetsOfNextRun(first), 1, [], 'line 3');
    expect(wrong.formats.get(0)).toMatchObject({ error: 'line 3', format: { id: 1 } });
    const during = update(arranged, wrong);
    expect([show(run, during), radixOf(during)]).toEqual([shown, 'binary']);
    const after = update(during, answer(wrong, 2, [field('w', 12, 4)]));
    expect(show(run, after)).toEqual([['1', 'packet', ['Mine', 'y'], 'z', 'w']]);
    expect(radixOf(after)).toBe('binary');
    const undone = change(after, { type: 'undo' }, { type: 'undo' }, { type: 'undo' });
    expect(show(run, undone)).toEqual([['1', 'packet', 'x', 'y', 'z', 'w']]);
  });
});
