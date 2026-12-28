/** @jest-environment node */
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import * as vscode from 'vscode';
import {
  WaveformStreams,
  type StreamRequest,
  type WaveformStreamsOptions,
} from '../../../../providers/waveform/WaveformStreams';
import { ShownLayout } from '../../../../providers/waveform/ShownLayout';
import { LayoutUnit, type StreamChoice } from '../../../../providers/waveform/LayoutUnit';
import { FormatSearch } from '../../../../providers/waveform/FormatSearch';
import { PanelFormats } from '../../../../providers/waveform/PanelFormats';
import type {
  PacketToWebviewMessage,
  WaveBeats,
  WaveStream,
  WaveStreamFormat,
  WaveStreamSignals,
} from '../../../../shared/messages/waveform';
import { normalizePath, type ResolvedFormat } from '../../../../shared/packetFormat';
import { builtinBusLibrary } from '../../../helpers/busLibrary';

type Listener = (uri: { fsPath: string }) => void;
interface Watcher {
  pattern: string | { base: { fsPath: string }; pattern: string };
  created: Listener;
  changed: Listener;
  deleted: Listener;
  dispose: jest.Mock;
}
type Item = vscode.QuickPickItem & { value?: unknown };

const video: WaveStream = {
  scope: 'tb.u_video.u_source',
  prefix: 'axis',
  bus: 'axi_stream',
  dataWidth: 64,
};
const audio: WaveStream = { ...video, scope: 'tb.u_audio.u_source' };
const signals: WaveStreamSignals = { clock: 1, valid: 2, ports: { tdata: 3 } };

const pkt = (name: string, { width = 64, bus = 'axi_stream', field = 'id' } = {}) => `pktVersion: 1
packetFormats:
  - name: ${name}
    dataWidth: ${width}
    busTypes: [${bus}]
    beats:
      - name: body
        signals:
          data:
            - { name: ${field}, bits: '[7:0]' }
`;
const ip = (
  name: string,
  ref: string
) => `vlnv: { vendor: v, library: l, name: ${name}, version: 1.0.0 }
busInterfaces:
  - name: axis
    type: ipcraft:busif:axi_stream:1.0
    mode: master
    physicalPrefix: axis_
    portWidthOverrides: { TDATA: 64 }
    packetFormatRef: ${ref}
`;

describe('WaveformStreams', () => {
  let temp: string;
  let root: string;
  let watchers: Watcher[];
  let hasWorkspace: boolean;
  let memory: Map<string, unknown>;
  let posted: PacketToWebviewMessage[];
  let loads: Array<{
    signals: WaveStreamSignals;
    format: ResolvedFormat;
    resolve(beats: WaveBeats): void;
    reject(error: Error): void;
  }>;
  let opened: Array<{ dispose(): void }>;
  /** For the runs of one panel; `open` makes one for a panel of its own. */
  const newSearch = (loadLibrary = () => Promise.resolve(builtinBusLibrary())) => {
    const search = new FormatSearch(loadLibrary);
    opened.push(search);
    return search;
  };
  const onReadError = jest.fn();
  const showQuickPick = vscode.window.showQuickPick as jest.Mock;
  const showOpenDialog = vscode.window.showOpenDialog as jest.Mock;
  const showErrorMessage = vscode.window.showErrorMessage as jest.Mock;

  beforeEach(() => {
    jest.useFakeTimers({ doNotFake: ['setImmediate', 'nextTick'] });
    temp = fs.mkdtempSync(path.join(os.tmpdir(), 'waveform-streams-'));
    root = path.join(temp, 'ws');
    fs.mkdirSync(path.join(root, 'sim'), { recursive: true });
    watchers = [];
    hasWorkspace = true;
    memory = new Map();
    posted = [];
    loads = [];
    opened = [];
    const isInside = (file: string) =>
      hasWorkspace && normalizePath(file).startsWith(`${normalizePath(root)}/`);
    const uriOf = (file: string) => {
      const fsPath = path.normalize(file);
      return { fsPath, toString: () => fsPath };
    };
    (vscode.Uri.file as jest.Mock).mockImplementation(uriOf);
    (vscode.Uri.joinPath as jest.Mock).mockImplementation(
      (base: { fsPath: string }, ...rest: string[]) => uriOf(path.join(base.fsPath, ...rest))
    );
    (vscode.workspace.getWorkspaceFolder as jest.Mock).mockImplementation(
      (uri: { fsPath: string }) => (isInside(uri.fsPath) ? { uri: uriOf(root) } : undefined)
    );
    (vscode.workspace.asRelativePath as jest.Mock).mockImplementation(
      (file: string | { fsPath: string }) => {
        const full = typeof file === 'string' ? file : file.fsPath;
        return isInside(full) ? normalizePath(path.relative(root, full)) : full;
      }
    );
    (vscode.workspace.findFiles as jest.Mock).mockImplementation((glob: string) =>
      Promise.resolve(
        hasWorkspace
          ? fs
              .readdirSync(root)
              .filter((name) => name.endsWith(glob.replace('**/*', '')))
              .map((name) => uriOf(path.join(root, name)))
          : []
      )
    );
    (vscode.workspace.createFileSystemWatcher as jest.Mock).mockImplementation(
      (pattern: Watcher['pattern']) => {
        const watcher = { pattern, dispose: jest.fn() } as unknown as Watcher;
        watchers.push(watcher);
        return {
          onDidCreate: (listener: Listener) => (watcher.created = listener),
          onDidChange: (listener: Listener) => (watcher.changed = listener),
          onDidDelete: (listener: Listener) => (watcher.deleted = listener),
          dispose: watcher.dispose,
        };
      }
    );
  });

  afterEach(() => {
    opened.forEach((item) => item.dispose());
    jest.useRealTimers();
    fs.rmSync(temp, { recursive: true, force: true });
  });

  /** Lets promises settle, and the wait after a file event pass. */
  const settle = async () => {
    for (let i = 0; i < 5; i++) {
      await new Promise((resolve) => setImmediate(resolve));
      jest.advanceTimersByTime(200);
    }
  };

  async function open(
    streams: WaveStream[] = [video, audio],
    overrides: Partial<WaveformStreamsOptions> = {}
  ) {
    const memento = {
      get: (key: string, fallback: unknown) => memory.get(key) ?? fallback,
      update: (key: string, value: unknown) => Promise.resolve(void memory.set(key, value)),
    };
    const waveform = vscode.Uri.file(path.join(root, 'sim/run.vcd'));
    const shown = new ShownLayout(memento as unknown as vscode.Memento, waveform);
    const controller = new WaveformStreams({
      waveform,
      streams,
      shown,
      formats: new PanelFormats(),
      search: newSearch(),
      loadBeats: (requested, format) =>
        new Promise((resolve, reject) =>
          loads.push({ signals: requested, format, resolve, reject })
        ),
      post: (message) => posted.push(message),
      onReadError,
      ...overrides,
    });
    opened.push(controller);
    await settle();
    return {
      controller,
      shown,
      send: async (request: StreamRequest) => {
        controller.handle(request);
        await settle();
      },
    };
  }

  /** The messages since the last call. */
  const take = () => posted.splice(0);
  /** The formats in the only message since the last call. */
  const takeFormats = (): WaveStreamFormat[] => {
    const messages = take();
    expect(messages.map((message) => message.type)).toEqual(['packetFormats']);
    return (messages[0] as { formats: WaveStreamFormat[] }).formats;
  };

  const suffixOf = (name: string) => `**/*${/\.(pkt|ip)\.yml$/.exec(name)![0]}`;
  const workspaceWatchers = (name: string) =>
    watchers.filter((w) => w.pattern === suffixOf(name) && w.dispose.mock.calls.length === 0);
  async function write(name: string, text: string) {
    fs.writeFileSync(path.join(root, name), text);
    workspaceWatchers(name).forEach((w) => w.changed({ fsPath: path.join(root, name) }));
    await settle();
  }
  async function remove(name: string) {
    fs.rmSync(path.join(root, name));
    workspaceWatchers(name).forEach((w) => w.deleted({ fsPath: path.join(root, name) }));
    await settle();
  }

  /** Answers the pick lists in turn: chooses the item with the label, or dismisses the list. */
  function answerPicks(...labels: Array<string | undefined>) {
    for (const label of labels) {
      showQuickPick.mockImplementationOnce((items: Item[]) => {
        const item = items.find((i) => i.label === label);
        expect(label === undefined || item !== undefined).toBe(true);
        return Promise.resolve(item);
      });
    }
  }
  const labelsOf = (call: number) =>
    (showQuickPick.mock.calls[call] as [Item[]])[0].map((item) => item.label);

  describe('automatic choice', () => {
    it('takes the format that an .ip.yml names, and shares its id between streams', async () => {
      await write('x.pkt.yml', pkt('a'));
      await write('source.ip.yml', ip('source', 'x.pkt.yml#a'));
      await open();
      const formats = takeFormats();
      expect(formats).toEqual([
        {
          stream: 0,
          format: {
            id: 1,
            file: 'x.pkt.yml',
            resolved: expect.objectContaining({ name: 'a' }) as unknown,
            reason: { ipFile: 'source.ip.yml' },
          },
        },
        { stream: 1, format: expect.objectContaining({ id: 1 }) as unknown },
      ]);
    });

    it('settles a conflict by the name of the IP, else takes none', async () => {
      await write('x.pkt.yml', pkt('a'));
      await write('y.pkt.yml', pkt('b'));
      await write('source.ip.yml', ip('source', 'x.pkt.yml#a'));
      await write('sink.ip.yml', ip('sink', 'y.pkt.yml#b'));
      await open([video, { ...video, scope: 'tb.u_other' }]);
      const [first, second] = takeFormats();
      expect(first.format?.resolved.name).toBe('a');
      expect(second).toEqual({ stream: 1 });
    });

    it.each([
      ['wrong width', pkt('a', { width: 32 }), 'x.pkt.yml: format a is 32 bits wide'],
      ['wrong bus', pkt('a', { bus: 'avalon_st' }), 'x.pkt.yml: format a is for avalon_st'],
      ['unknown format', pkt('b'), 'x.pkt.yml: unknown format a'],
      ['invalid file', 'pktVersion: 1\npacketFormats: 3\n', 'x.pkt.yml'],
    ])('reports a format that cannot be used: %s', async (_name, text, message) => {
      await write('x.pkt.yml', text);
      await write('source.ip.yml', ip('source', 'x.pkt.yml#a'));
      await open([video]);
      expect(takeFormats()).toEqual([
        { stream: 0, error: expect.stringContaining(message) as unknown },
      ]);
    });

    it('follows the .ip.yml, and keeps to it while it is no YAML', async () => {
      await write('x.pkt.yml', pkt('a'));
      await open([video]);
      expect(takeFormats()).toEqual([{ stream: 0 }]);
      await write('source.ip.yml', ip('source', 'x.pkt.yml#a'));
      expect(takeFormats()[0].format?.resolved.name).toBe('a');
      await write('source.ip.yml', `${ip('source', 'x.pkt.yml#a')}  - [`);
      expect(take()).toEqual([]);
      await remove('source.ip.yml');
      expect(takeFormats()).toEqual([{ stream: 0 }]);
    });
  });

  describe('another layout on show', () => {
    /** Loads a layout with these choices and returns the one before. */
    async function load(shown: ShownLayout, choices: StreamChoice[]) {
      const before = shown.unit;
      await shown.show(
        before.loaded(vscode.Uri.file(path.join(root, 'b.wave.yml')), {
          streams: choices,
          settings: {},
        })
      );
      return before;
    }
    const formatA = () => ({ file: normalizePath(path.join(root, 'x.pkt.yml')), name: 'a' });

    it('posts the clocks and formats that change, and only those', async () => {
      await write('x.pkt.yml', pkt('a'));
      const { controller, shown } = await open();
      take();
      const before = await load(shown, [{ ...video, format: formatA(), clock: 'tb.clk' }]);
      controller.onChoicesReplaced();
      await settle();
      expect(take()).toEqual([
        { type: 'clockPicked', stream: 0, clock: 'tb.clk' },
        {
          type: 'packetFormats',
          formats: [
            { stream: 0, format: expect.objectContaining({ file: 'x.pkt.yml' }) as unknown },
          ],
        },
      ]);
      controller.onChoicesReplaced();
      await settle();
      expect(take()).toEqual([]);

      await shown.show(before);
      controller.onChoicesReplaced();
      await settle();
      expect(take()).toEqual([
        { type: 'clockPicked', stream: 0 },
        { type: 'packetFormats', formats: [{ stream: 0 }] },
      ]);
    });

    it('reports a format whose file is gone', async () => {
      const { controller, shown } = await open([video]);
      take();
      const format = { file: normalizePath(path.join(root, 'gone.pkt.yml')), name: 'a' };
      await load(shown, [{ ...video, format }]);
      controller.onChoicesReplaced();
      await settle();
      expect(takeFormats()).toEqual([
        { stream: 0, error: expect.stringContaining('gone.pkt.yml') as unknown },
      ]);
    });

    it('does not get what was picked for the one before', async () => {
      await write('x.pkt.yml', pkt('a'));
      const { controller, shown, send } = await open([video]);
      take();
      let before!: ShownLayout['unit'];
      const pickAfterLoad = (label: string) =>
        showQuickPick.mockImplementationOnce(async (items: Item[]) => {
          before = await load(shown, []);
          controller.onChoicesReplaced();
          return items.find((item) => item.label === label);
        });
      pickAfterLoad('tb.clk');
      await send({ type: 'pickClock', run: 1, stream: 0, candidates: ['tb.clk'] });
      expect(take()).toEqual([]);
      expect(shown.unit.clockOf(video)).toBeUndefined();
      expect(before.clockOf(video)).toBe('tb.clk');

      pickAfterLoad('a');
      await send({ type: 'pickPacketFormat', run: 1, stream: 0, alike: [] });
      expect(takeFormats()).toEqual([{ stream: 0 }]);
      expect(before.formatOf(video)).toEqual(formatA());
    });
  });

  it('logs a failure after a file event, and catches up with the next one', async () => {
    await write('x.pkt.yml', pkt('a'));
    await write('source.ip.yml', ip('source', 'x.pkt.yml#a'));
    await open();
    take();
    const asRelativePath = vscode.workspace.asRelativePath as jest.Mock;
    const working = asRelativePath.getMockImplementation()!;
    let calls = 0;
    // Fails for the second stream, after the first one has its new state.
    asRelativePath.mockImplementation((file: string) => {
      if (++calls > 2) {
        throw new Error('trap');
      }
      return working(file) as string;
    });
    await write('x.pkt.yml', pkt('a', { field: 'code' }));
    expect(calls).toBe(3);
    expect(take()).toEqual([]);

    asRelativePath.mockImplementation(working);
    await write('x.pkt.yml', pkt('a', { field: 'code' }));
    expect(takeFormats().map(({ format }) => format?.id)).toEqual([2, 2]);
  });

  describe('changes of the format file', () => {
    beforeEach(async () => {
      await write('x.pkt.yml', pkt('a'));
      await write('source.ip.yml', ip('source', 'x.pkt.yml#a'));
      await open([video]);
      take();
    });

    it('sends a new id for new content only', async () => {
      await write('x.pkt.yml', pkt('a', { field: 'code' }));
      expect(takeFormats()[0].format).toMatchObject({
        id: 2,
        resolved: { beats: [{ signals: { data: [{ name: 'code' }] } }] },
      });
      await write('x.pkt.yml', `# comment\n${pkt('a', { field: 'code' })}`);
      expect(take()).toEqual([]);
    });

    it('keeps the last good state of an invalid file until it is repaired', async () => {
      await write('x.pkt.yml', 'pktVersion: 1\npacketFormats: 3\n');
      expect(takeFormats()[0]).toMatchObject({
        format: { id: 1, resolved: { name: 'a' } },
        error: expect.stringContaining('x.pkt.yml') as unknown,
      });
      await write('x.pkt.yml', pkt('a'));
      const [repaired] = takeFormats();
      expect(repaired.format?.id).toBe(1);
      expect(repaired).not.toHaveProperty('error');
    });

    it('keeps the last good state of a deleted file', async () => {
      await remove('x.pkt.yml');
      const [{ format, error }] = takeFormats();
      expect(format?.id).toBe(1);
      expect(error).toContain('x.pkt.yml');
    });

    it('watches imported files outside the workspace', async () => {
      const shared = path.join(temp, 'shared.pkt.yml');
      fs.writeFileSync(shared, pkt('base'));
      await write('x.pkt.yml', `imports: [../shared.pkt.yml]\n${pkt('a')}`);
      const outside = watchers.find(
        ({ pattern }) => typeof pattern === 'object' && pattern.pattern === 'shared.pkt.yml'
      );
      expect((outside!.pattern as { base: { fsPath: string } }).base.fsPath).toBe(temp);
      take();
      fs.rmSync(shared);
      outside!.deleted({ fsPath: shared });
      await settle();
      expect(takeFormats()[0].error).toContain('shared.pkt.yml');
    });
  });

  describe('over a reload', () => {
    const BROKEN = 'pktVersion: 1\npacketFormats: 3\n';
    const good = (id: number) => ({ id, resolved: { name: 'a' } });
    const error = expect.stringContaining('x.pkt.yml') as unknown;
    let formats: PanelFormats;
    let search: FormatSearch;
    let run: Awaited<ReturnType<typeof open>> | undefined;

    beforeEach(async () => {
      formats = new PanelFormats();
      search = newSearch();
      run = undefined;
      await write('x.pkt.yml', pkt('a'));
      await write('source.ip.yml', ip('source', 'x.pkt.yml#a'));
    });

    /** Opens the next run and returns the format of its only stream. */
    async function reload(stream = video) {
      run?.controller.dispose();
      run = await open([stream], { formats, search });
      return takeFormats()[0];
    }
    const choose = (format: string) =>
      memory.set('ipcraft.waveform.streams:sim/run.vcd', {
        'tb.u_video.u_source|axis': { format },
      });

    it('keeps the id unless the content has changed', async () => {
      const first = await reload();
      expect(await reload()).toEqual(first);
      fs.writeFileSync(path.join(root, 'x.pkt.yml'), pkt('a', { field: 'code' }));
      expect((await reload()).format).toMatchObject(good(2));
    });

    it.each([
      ['invalid', () => fs.writeFileSync(path.join(root, 'x.pkt.yml'), BROKEN)],
      ['gone', () => fs.rmSync(path.join(root, 'x.pkt.yml'))],
    ])('keeps the last good state of a file that is %s', async (_name, damage) => {
      await reload();
      damage();
      expect(await reload()).toMatchObject({ format: good(1), error });
      expect(await reload()).toMatchObject({ format: good(1), error });
      await run!.send({ type: 'loadPackets', run: 3, stream: 0, signals });
      expect(loads).toMatchObject([{ format: { name: 'a' } }]);

      await write('x.pkt.yml', pkt('a'));
      const [repaired] = takeFormats();
      expect(repaired.format).toMatchObject(good(1));
      expect(repaired).not.toHaveProperty('error');
    });

    it.each([32, 128])('keeps the format when the data has %i bits now', async (dataWidth) => {
      choose('x.pkt.yml#a');
      await reload();
      const changed = { ...video, dataWidth };
      expect(await reload(changed)).toMatchObject({ format: good(1), error });
      await write('x.pkt.yml', pkt('a', { width: dataWidth }));
      const [adapted] = takeFormats();
      expect(adapted.format).toMatchObject({ id: 2, resolved: { dataWidth } });
      expect(adapted).not.toHaveProperty('error');
    });

    it.each(['none', 'other.pkt.yml#b'])(
      'forgets the format after the choice %s',
      async (other) => {
        choose('x.pkt.yml#a');
        await reload();
        fs.writeFileSync(path.join(root, 'x.pkt.yml'), BROKEN);
        choose(other);
        expect(await reload()).not.toHaveProperty('format');
        choose('x.pkt.yml#a');
        expect(await reload()).toEqual({ stream: 0, error });
      }
    );

    it('forgets the format when no .ip.yml names it any more', async () => {
      await reload();
      await remove('source.ip.yml');
      take();
      expect(await reload()).toEqual({ stream: 0 });
      fs.writeFileSync(path.join(root, 'x.pkt.yml'), BROKEN);
      await write('source.ip.yml', ip('source', 'x.pkt.yml#a'));
      expect(takeFormats()).toEqual([{ stream: 0, error }]);
    });

    it('searches and watches once, from the first streams to the end of the panel', async () => {
      run = await open([], { formats, search });
      expect(vscode.workspace.findFiles).not.toHaveBeenCalled();
      expect(take()).toEqual([]);
      await reload();
      await reload();
      expect(vscode.workspace.findFiles).toHaveBeenCalledTimes(2);
      expect(watchers).toHaveLength(2);
      expect(watchers.every((w) => w.dispose.mock.calls.length === 0)).toBe(true);
      // Only the run on show is told.
      await write('x.pkt.yml', pkt('a', { field: 'code' }));
      expect(takeFormats()).toMatchObject([{ stream: 0, format: good(2) }]);

      search.dispose();
      expect(watchers.every((w) => w.dispose.mock.calls.length === 1)).toBe(true);
    });

    it.each(['ends well', 'fails'])(
      'gives the new run the search of the old one, which %s',
      async (end) => {
        let finish!: { resolve(library: unknown): void; reject(error: Error): void };
        const loadLibrary = jest.fn(
          () => new Promise<never>((resolve, reject) => (finish = { resolve, reject }))
        );
        search = newSearch(loadLibrary);
        const first = await open([video], { formats, search });
        first.controller.dispose();
        await open([video], { formats, search });
        expect(take()).toEqual([]);
        expect(loadLibrary).toHaveBeenCalledTimes(1);
        if (end === 'fails') {
          finish.reject(new Error('no definitions'));
          await settle();
          expect(takeFormats()).toEqual([
            { stream: 0, error: expect.stringContaining('no definitions') as unknown },
          ]);
          // The next run tries again.
          await open([video], { formats, search });
          expect(loadLibrary).toHaveBeenCalledTimes(2);
        }
        finish.resolve(builtinBusLibrary());
        await settle();
        expect(takeFormats()).toMatchObject([{ stream: 0, format: good(1) }]);
      }
    );

    it('watches nothing when the panel closes during the search', async () => {
      let finish!: (library: unknown) => void;
      search = newSearch(() => new Promise<never>((resolve) => (finish = resolve as never)));
      const { controller } = await open([video], { formats, search });
      controller.dispose();
      search.dispose();
      finish(builtinBusLibrary());
      await settle();
      expect(watchers).toEqual([]);
      expect(take()).toEqual([]);
    });

    it('keeps to an .ip.yml that is no YAML at the moment', async () => {
      await reload();
      await write('source.ip.yml', `${ip('source', 'x.pkt.yml#a')}  - [`);
      expect(take()).toEqual([]);
      const kept = await reload();
      expect(kept.format).toMatchObject(good(1));
      expect(kept).not.toHaveProperty('error');
    });

    describe('with another data width than the .ip.yml', () => {
      const narrow = { ...video, dataWidth: 32 };
      const misfit = 'source.ip.yml: the interface has 64 data bits, the stream has 32';
      const narrowIp = (ref: string) => ip('source', ref).replace('TDATA: 64', 'TDATA: 32');

      it('keeps the format until the .ip.yml fits again', async () => {
        await reload();
        const kept = { format: { ...good(1), reason: { ipFile: 'source.ip.yml' } }, error: misfit };
        expect(await reload(narrow)).toMatchObject(kept);
        expect(await reload(narrow)).toMatchObject(kept);

        await write('x.pkt.yml', pkt('a', { width: 32 }));
        expect(take()).toEqual([]);
        await write('source.ip.yml', narrowIp('x.pkt.yml#a'));
        const [adapted] = takeFormats();
        expect(adapted.format).toMatchObject({ id: 2, resolved: { dataWidth: 32 } });
        expect(adapted).not.toHaveProperty('error');
      });

      it('has no error when the old width is back', async () => {
        const first = await reload();
        await reload(narrow);
        expect(await reload()).toEqual(first);
      });

      it('gives way to an .ip.yml that fits', async () => {
        await write('y.pkt.yml', pkt('b', { width: 32 }));
        await reload();
        await reload(narrow);
        await write('other.ip.yml', narrowIp('y.pkt.yml#b'));
        const [other] = takeFormats();
        expect(other.format?.resolved.name).toBe('b');
        expect(other).not.toHaveProperty('error');
      });

      it.each([
        ['names another format', () => write('source.ip.yml', ip('source', 'y.pkt.yml#b'))],
        ['goes away', () => remove('source.ip.yml')],
      ])('ends when the .ip.yml %s', async (_name, change) => {
        await reload();
        await reload(narrow);
        await change();
        expect(takeFormats()).toEqual([{ stream: 0 }]);
        expect(await reload(narrow)).toEqual({ stream: 0 });
      });

      it('has no format when the stream never had it', async () => {
        expect(await reload(narrow)).toEqual({ stream: 0 });
        await write('x.pkt.yml', BROKEN);
        expect(await reload()).toEqual({ stream: 0, error });
        expect(await reload(narrow)).toEqual({ stream: 0 });
      });
    });

    it('has only the error when there was no good state, or for another stream', async () => {
      fs.writeFileSync(path.join(root, 'x.pkt.yml'), BROKEN);
      expect(await reload()).toEqual({ stream: 0, error });
      fs.writeFileSync(path.join(root, 'x.pkt.yml'), pkt('a'));
      await reload();
      fs.writeFileSync(path.join(root, 'x.pkt.yml'), BROKEN);
      expect(await reload(audio)).toEqual({ stream: 0, error });
    });
  });

  describe('picking a format', () => {
    beforeEach(async () => {
      await write('a.pkt.yml', pkt('other'));
      await write('narrow.pkt.yml', pkt('narrow', { width: 32 }));
      await write('st.pkt.yml', pkt('st', { bus: 'avalon_st' }));
      await write('x.pkt.yml', pkt('a'));
      await write('source.ip.yml', ip('source', 'x.pkt.yml#a'));
    });

    it('offers the fitting formats, the named ones first', async () => {
      const { send } = await open([video]);
      take();
      answerPicks(undefined);
      await send({ type: 'pickPacketFormat', run: 1, stream: 0, alike: [] });
      expect(labelsOf(0)).toEqual([
        'Named by an .ip.yml',
        'a',
        'Other formats that fit',
        'other',
        'Other',
        'None',
        'Browse...',
      ]);
      expect(take()).toEqual([]);
      expect(memory.size).toBe(0);
    });

    it('remembers the choice for the next run', async () => {
      const { send, controller } = await open();
      take();
      answerPicks('other', 'Only tb.u_video.u_source.axis');
      await send({ type: 'pickPacketFormat', run: 1, stream: 0, alike: [1] });
      expect(takeFormats()).toMatchObject([
        { stream: 0, format: { resolved: { name: 'other' }, reason: 'chosen' } },
      ]);
      expect([...memory]).toEqual([
        [
          'ipcraft.waveform.streams:sim/run.vcd',
          { 'tb.u_video.u_source|axis': { format: 'a.pkt.yml#other' } },
        ],
      ]);
      controller.dispose();
      await open();
      expect(takeFormats().map(({ format }) => format?.resolved.name)).toEqual(['other', 'a']);
    });

    it('applies "None" to all streams like it, against the .ip.yml', async () => {
      const { send } = await open();
      take();
      answerPicks('None', 'All 2 streams like this');
      await send({ type: 'pickPacketFormat', run: 1, stream: 1, alike: [0] });
      expect(takeFormats()).toEqual([{ stream: 0 }, { stream: 1 }]);
      await open();
      expect(takeFormats()).toEqual([{ stream: 0 }, { stream: 1 }]);
    });

    it('returns to the .ip.yml with "Automatic", which only a choice brings up', async () => {
      const { send } = await open([video]);
      const pick: StreamRequest = { type: 'pickPacketFormat', run: 1, stream: 0, alike: [] };
      take();
      answerPicks('other');
      await send(pick);
      expect(labelsOf(0)).not.toContain('Automatic');
      take();
      answerPicks('Automatic');
      await send(pick);
      expect(takeFormats()).toMatchObject([
        { stream: 0, format: { resolved: { name: 'a' }, reason: { ipFile: 'source.ip.yml' } } },
      ]);
      answerPicks(undefined);
      await send(pick);
      expect(labelsOf(2)).not.toContain('Automatic');
    });

    it('changes nothing when the question about the other streams is dismissed', async () => {
      const { send } = await open();
      take();
      answerPicks('None', undefined);
      await send({ type: 'pickPacketFormat', run: 1, stream: 0, alike: [1] });
      expect(take()).toEqual([]);
      expect(memory.size).toBe(0);
    });

    it('answers also when the choice changes nothing', async () => {
      const { send } = await open([video]);
      take();
      answerPicks('other');
      await send({ type: 'pickPacketFormat', run: 1, stream: 0, alike: [] });
      take();
      answerPicks('other');
      await send({ type: 'pickPacketFormat', run: 1, stream: 0, alike: [] });
      expect(takeFormats()).toHaveLength(1);
    });

    it('takes a file outside the workspace, and watches it', async () => {
      const outside = normalizePath(path.join(temp, 'my-format.yml'));
      fs.writeFileSync(outside, pkt('mine'));
      showOpenDialog.mockResolvedValue([{ fsPath: outside }]);
      const { send } = await open([video]);
      take();
      answerPicks('Browse...');
      await send({ type: 'pickPacketFormat', run: 1, stream: 0, alike: [] });
      expect(takeFormats()[0].format).toMatchObject({ file: outside, resolved: { name: 'mine' } });
      expect(JSON.stringify([...memory])).toContain(`${outside}#mine`);

      fs.writeFileSync(outside, pkt('mine', { field: 'code' }));
      const watcher = watchers.find((w) => typeof w.pattern === 'object')!;
      watcher.changed({ fsPath: outside });
      await settle();
      expect(takeFormats()[0].format).toMatchObject({
        resolved: { beats: [{ signals: { data: [{ name: 'code' }] } }] },
      });
    });

    it('offers named formats of files that are elsewhere or named differently', async () => {
      const outside = normalizePath(path.join(temp, 'outside.pkt.yml'));
      fs.writeFileSync(outside, `${pkt('far')}${pkt('near').split('\n').slice(2).join('\n')}`);
      await write('b.ip.yml', ip('b', '../outside.pkt.yml#far'));
      await write('c.ip.yml', ip('c', 'plain.yml#plain'));
      await write('d.ip.yml', ip('d', 'plain.yml#plain'));
      await write('e.ip.yml', ip('e', 'narrow.pkt.yml#narrow'));
      fs.writeFileSync(path.join(root, 'plain.yml'), pkt('plain'));
      const { send } = await open([video]);
      answerPicks('far');
      take();
      await send({ type: 'pickPacketFormat', run: 1, stream: 0, alike: [] });
      expect(labelsOf(0)).toEqual([
        'Named by an .ip.yml',
        'far',
        'plain',
        'a',
        'Other formats that fit',
        'other',
        'Other',
        'None',
        'Browse...',
      ]);
      expect(takeFormats()[0].format?.file).toBe(outside);
    });

    describe('after the viewer closed', () => {
      const pick = (alike: number[] = []): StreamRequest => ({
        type: 'pickPacketFormat',
        run: 1,
        stream: 0,
        alike,
      });
      /** Closes the viewer while the list is open, then chooses the item with the label. */
      const closeAndPick = (controller: WaveformStreams, label: string) =>
        showQuickPick.mockImplementationOnce((items: Item[]) => {
          controller.dispose();
          return Promise.resolve(items.find((item) => item.label === label));
        });

      it('shows nothing when the search ends', async () => {
        let loaded!: (library: ReturnType<typeof builtinBusLibrary>) => void;
        const loadLibrary = () => new Promise<never>((resolve) => (loaded = resolve as never));
        const { send, controller } = await open([video], { search: newSearch(loadLibrary) });
        await send(pick());
        controller.dispose();
        loaded(builtinBusLibrary());
        await settle();
        expect(showQuickPick).not.toHaveBeenCalled();
        expect(showErrorMessage).not.toHaveBeenCalled();
      });

      it('asks nothing more after the first list', async () => {
        const { send, controller } = await open();
        closeAndPick(controller, 'other');
        await send(pick([1]));
        expect(showQuickPick).toHaveBeenCalledTimes(1);
        expect(memory.size).toBe(0);
      });

      it('stores nothing after the second list', async () => {
        const { send, controller } = await open();
        answerPicks('other');
        closeAndPick(controller, 'All 2 streams like this');
        await send(pick([1]));
        expect(showQuickPick).toHaveBeenCalledTimes(2);
        expect(memory.size).toBe(0);
      });

      it('does not open the file dialog', async () => {
        const { send, controller } = await open([video]);
        closeAndPick(controller, 'Browse...');
        await send(pick());
        expect(showOpenDialog).not.toHaveBeenCalled();
      });

      it('says nothing about the file from the dialog', async () => {
        const { send, controller } = await open([video]);
        answerPicks('Browse...');
        showOpenDialog.mockImplementation(() => {
          controller.dispose();
          return Promise.resolve([{ fsPath: path.join(root, 'narrow.pkt.yml') }]);
        });
        await send(pick());
        expect(showErrorMessage).not.toHaveBeenCalled();
      });
    });

    it('says so when the file has no format that fits', async () => {
      showOpenDialog.mockResolvedValue([{ fsPath: path.join(root, 'narrow.pkt.yml') }]);
      const { send } = await open([video]);
      take();
      answerPicks('Browse...');
      await send({ type: 'pickPacketFormat', run: 1, stream: 0, alike: [] });
      expect(showErrorMessage).toHaveBeenCalledWith(expect.stringContaining('narrow.pkt.yml'));
      expect(take()).toEqual([]);
    });

    it('works without a workspace folder', async () => {
      hasWorkspace = false;
      showOpenDialog.mockResolvedValue([{ fsPath: path.join(root, 'x.pkt.yml') }]);
      const { send, controller } = await open([video]);
      expect(takeFormats()).toEqual([{ stream: 0 }]);
      answerPicks('Browse...');
      await send({ type: 'pickPacketFormat', run: 1, stream: 0, alike: [] });
      expect(labelsOf(0)).toEqual(['Other', 'None', 'Browse...']);
      expect(takeFormats()[0].format?.file).toBe(normalizePath(path.join(root, 'x.pkt.yml')));
      controller.dispose();
      await open([video]);
      expect(takeFormats()[0].format?.resolved.name).toBe('a');
    });
  });

  it('remembers the picked clock and sends it before the formats', async () => {
    const { send, controller } = await open();
    take();
    answerPicks('tb.clk_b');
    await send({ type: 'pickClock', run: 1, stream: 1, candidates: ['tb.clk_a', 'tb.clk_b'] });
    expect(take()).toEqual([{ type: 'clockPicked', stream: 1, clock: 'tb.clk_b' }]);
    answerPicks(undefined);
    await send({ type: 'pickClock', run: 1, stream: 1, candidates: ['tb.clk_a', 'tb.clk_b'] });
    expect(take()).toEqual([]);
    controller.dispose();
    await open();
    expect(take()).toMatchObject([
      { type: 'clockPicked', stream: 1, clock: 'tb.clk_b' },
      { type: 'packetFormats' },
    ]);
  });

  it('takes back a clock of the run before that is not chosen any more', async () => {
    const key = 'ipcraft.waveform.streams:sim/run.vcd';
    memory.set(key, { 'tb.u_video.u_source|axis': { clock: 'tb.clk' } });
    const formats = new PanelFormats();
    const clocks = () => take().filter(({ type }) => type === 'clockPicked');
    const first = await open(undefined, { formats });
    expect(clocks()).toEqual([{ type: 'clockPicked', stream: 0, clock: 'tb.clk' }]);

    // The run ends, and another layout comes on show without one.
    first.controller.dispose();
    await first.shown.show(new LayoutUnit());
    first.controller.onChoicesReplaced();
    await open(undefined, { formats });
    expect(clocks()).toEqual([{ type: 'clockPicked', stream: 0 }]);
    await open(undefined, { formats });
    expect(clocks()).toEqual([]);
  });

  it('ignores requests after the end', async () => {
    await write('x.pkt.yml', pkt('a'));
    await write('source.ip.yml', ip('source', 'x.pkt.yml#a'));
    const { send, controller } = await open();
    controller.dispose();
    take();
    await send({ type: 'pickClock', run: 1, stream: 0, candidates: ['tb.clk'] });
    await send({ type: 'pickPacketFormat', run: 1, stream: 0, alike: [1] });
    await send({ type: 'loadPackets', run: 1, stream: 0, signals });
    expect(showQuickPick).not.toHaveBeenCalled();
    expect(loads).toEqual([]);
    expect(take()).toEqual([]);
  });

  it('still answers picks when the file has changed and no beats can be loaded', async () => {
    await write('x.pkt.yml', pkt('a'));
    const loadBeats = () => Promise.reject(new Error('The file has changed.'));
    const { send } = await open([video], { loadBeats });
    await send({ type: 'loadPackets', run: 1, stream: 0, signals });
    take();
    answerPicks('a', 'tb.clk');
    await send({ type: 'pickPacketFormat', run: 1, stream: 0, alike: [] });
    expect(takeFormats()).toMatchObject([{ stream: 0, format: { resolved: { name: 'a' } } }]);
    expect(onReadError).toHaveBeenCalledTimes(1);
    await send({ type: 'pickClock', run: 1, stream: 0, candidates: ['tb.clk'] });
    expect(take()).toEqual([{ type: 'clockPicked', stream: 0, clock: 'tb.clk' }]);
  });

  it('stores no clock that is picked after the end', async () => {
    const { send, controller } = await open();
    showQuickPick.mockImplementationOnce((items: Item[]) => {
      controller.dispose();
      return Promise.resolve(items[0]);
    });
    await send({ type: 'pickClock', run: 1, stream: 1, candidates: ['tb.clk'] });
    expect(memory.size).toBe(0);
  });

  it('reports a failed search with the formats, and when the user picks', async () => {
    const loadLibrary = () => Promise.reject(new Error('no definitions'));
    const { send } = await open([video, audio], { search: newSearch(loadLibrary) });
    const error = expect.stringContaining('no definitions') as unknown;
    expect(takeFormats()).toEqual([
      { stream: 0, error },
      { stream: 1, error },
    ]);
    await send({ type: 'pickPacketFormat', run: 1, stream: 0, alike: [] });
    expect(showQuickPick).not.toHaveBeenCalled();
    expect(showErrorMessage).toHaveBeenCalledTimes(1);
  });

  describe('beats', () => {
    const beatsNamed = (name: string) => ({ name }) as unknown as WaveBeats;
    const load = (requested = signals): StreamRequest => ({
      type: 'loadPackets',
      run: 1,
      stream: 0,
      signals: requested,
    });

    it('keeps the request until there is a format, and answers again when it changes', async () => {
      await write('x.pkt.yml', pkt('a'));
      const { send } = await open([video]);
      await send(load());
      expect(loads).toHaveLength(0);
      take();

      await write('source.ip.yml', ip('source', 'x.pkt.yml#a'));
      loads[0].resolve(beatsNamed('first'));
      await settle();
      expect(take()).toMatchObject([
        { type: 'packetFormats' },
        { type: 'packets', stream: 0, formatId: 1, beats: { name: 'first' } },
      ]);

      await write('x.pkt.yml', pkt('a', { field: 'code' }));
      expect(loads[1]).toMatchObject({ signals, format: { name: 'a' } });
      loads[1].resolve(beatsNamed('second'));
      await settle();
      expect(take()).toMatchObject([{ type: 'packetFormats' }, { type: 'packets', formatId: 2 }]);

      // Not for an error: the last good format is still the one on show.
      await write('x.pkt.yml', 'broken');
      expect(loads).toHaveLength(2);
    });

    it('drops answers for an outdated format or request, and after the end', async () => {
      await write('x.pkt.yml', pkt('a'));
      await write('source.ip.yml', ip('source', 'x.pkt.yml#a'));
      const { send, controller } = await open([video]);
      await send(load());
      await write('x.pkt.yml', pkt('a', { field: 'code' }));
      await send(load({ ...signals, clock: 7 }));
      take();
      loads[0].resolve(beatsNamed('old'));
      await settle();
      expect(take()).toEqual([]);

      controller.dispose();
      loads[1].resolve(beatsNamed('late'));
      await settle();
      expect(take()).toEqual([]);
    });

    it('runs one computation per stream, then only the newest that waits', async () => {
      await write('x.pkt.yml', pkt('a'));
      await write('source.ip.yml', ip('source', 'x.pkt.yml#a'));
      const { send } = await open();
      await send(load());
      await send({ ...load(), stream: 1 });
      for (const field of ['b', 'c', 'd']) {
        await write('x.pkt.yml', pkt('a', { field }));
      }
      await send(load({ ...signals, clock: 7 }));
      expect(loads.map((l) => l.signals.clock)).toEqual([1, 1]);
      take();
      loads[0].resolve(beatsNamed('old'));
      loads[1].resolve(beatsNamed('old'));
      await settle();
      expect(loads.slice(2).map((l) => l.signals.clock)).toEqual([7, 1]);
      loads[2].resolve(beatsNamed('new'));
      loads[3].resolve(beatsNamed('new'));
      await settle();
      expect(take()).toMatchObject([
        { type: 'packets', stream: 0, formatId: 4, beats: { name: 'new' } },
        { type: 'packets', stream: 1, formatId: 4, beats: { name: 'new' } },
      ]);
      expect(loads).toHaveLength(4);
    });

    it('passes on a failure to read', async () => {
      await write('x.pkt.yml', pkt('a'));
      await write('source.ip.yml', ip('source', 'x.pkt.yml#a'));
      const { send } = await open([video]);
      await send(load());
      loads[0].reject(new Error('trap'));
      await settle();
      expect(onReadError).toHaveBeenCalledWith(new Error('trap'));
    });
  });
});
