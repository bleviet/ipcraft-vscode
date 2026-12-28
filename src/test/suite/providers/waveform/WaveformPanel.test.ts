import * as vscode from 'vscode';
import type { FileStamp } from '../../../../services/waveform/fileWatch';
import type { WaveStream, WaveformToExtensionMessage } from '../../../../shared/messages/waveform';
import { openPanel } from './openPanel';
import { mockWorkspaceFiles } from './workspaceFiles';

/** Settles a promise from outside. */
interface Deferred {
  resolve(value: unknown): void;
  reject(error: Error): void;
}
class MockSession {
  opening!: Deferred;
  onProgress!: (bytesRead: number, totalBytes: number) => void;
  loads: Deferred[] = [];
  dispose = jest.fn();
  constructor() {
    mockSessions.push(this);
  }
  open(onProgress: MockSession['onProgress']): Promise<unknown> {
    this.onProgress = onProgress;
    return new Promise((resolve, reject) => (this.opening = { resolve, reject }));
  }
  loadSignals = jest.fn(() => this.load());
  loadBeats = jest.fn(() => this.load());
  loadClockDomains = jest.fn(() => this.load());
  private load(): Promise<unknown> {
    return new Promise((resolve, reject) => this.loads.push({ resolve, reject }));
  }
}
const mockSessions: MockSession[] = [];
jest.mock('../../../../services/waveform/WaveformSession', () => ({
  get WaveformSession() {
    return MockSession;
  },
}));

class MockStreams {
  handle = jest.fn();
  onChoicesReplaced = jest.fn(() => this.options.post('choices'));
  dispose = jest.fn();
  constructor(
    readonly options: {
      formats: unknown;
      search: { dispose(): void };
      loadBeats(signals: unknown, format: unknown): Promise<unknown>;
      post(message: unknown): void;
      onReadError(error: unknown): void;
    }
  ) {
    mockStreams.push(this);
  }
}
const mockStreams: MockStreams[] = [];
jest.mock('../../../../providers/waveform/WaveformStreams', () => ({
  get WaveformStreams() {
    return MockStreams;
  },
}));

class MockWatch {
  dispose = jest.fn();
  constructor(
    readonly filePath: string,
    readonly known: FileStamp | undefined,
    readonly onChanged: () => void
  ) {
    mockWatches.push(this);
  }
}
const mockWatches: MockWatch[] = [];
/** The file on disk. */
let mockStamp: FileStamp | undefined;
jest.mock('../../../../services/waveform/fileWatch', () => ({
  isSameStamp: jest.requireActual<{ isSameStamp: unknown }>(
    '../../../../services/waveform/fileWatch'
  ).isSameStamp,
  stampNow: () => mockStamp,
  stampOf: () => Promise.resolve(mockStamp),
  get FileWatch() {
    return MockWatch;
  },
}));

const FIRST: FileStamp = { size: 100, mtimeMs: 1 };
const SECOND: FileStamp = { size: 200, mtimeMs: 2 };
const waveform = {
  timescale: { factor: 1, exponent: -9 },
  endTime: 10,
  hierarchy: { scopes: [], vars: [], enums: [] },
};
const opened = (run: number) => ({ type: 'opened', run, fileName: 'run.fst', ...waveform });
const streams: WaveStream[] = [{ scope: 'tb', prefix: 'axis', bus: 'axi_stream', dataWidth: 64 }];
const settled = () => new Promise((resolve) => setTimeout(resolve, 0));

describe('WaveformPanel', () => {
  beforeEach(() => {
    [mockSessions, mockStreams, mockWatches].forEach((list) => (list.length = 0));
    mockStamp = FIRST;
  });

  function start(workspace = mockWorkspaceFiles()) {
    const { panel, send, take } = openPanel('/ws/run.fst', workspace);
    const then = async (message: WaveformToExtensionMessage) => {
      send(message);
      await settled();
    };
    return {
      panel,
      take,
      send: then,
      load: (run: number, signalId = 3) =>
        then({ type: 'loadSignals', run, signalIds: [signalId] }),
      /** Ends the opening of the last session. */
      succeed: async () => {
        mockSessions[mockSessions.length - 1].opening.resolve(waveform);
        await settled();
      },
      fail: async (error = new Error('broken')) => {
        mockSessions[mockSessions.length - 1].opening.reject(error);
        await settled();
      },
    };
  }
  async function startOpened() {
    const page = start();
    await page.send({ type: 'ready' });
    await page.succeed();
    expect(page.take()).toEqual([opened(1)]);
    return page;
  }
  const activeWatches = () => mockWatches.filter((watch) => watch.dispose.mock.calls.length === 0);
  const activeSessions = () =>
    mockSessions.filter((session) => session.dispose.mock.calls.length === 0);

  describe('the time unit', () => {
    const FILE = '/ws/run.wave.yml';
    const withUnit = 'version: 1\ntimeUnit: ps\nrows: []\n';

    it('is remembered, answered, and sent with each opening', async () => {
      const workspace = mockWorkspaceFiles();
      const { send, succeed, take } = start(workspace);
      await send({ type: 'ready' });
      await succeed();
      take();
      await send({ type: 'chooseTimeUnit', unit: 'ns' });
      expect(take()).toEqual([{ type: 'timeUnit', unit: 'ns' }]);
      for (const type of ['reload', 'ready'] as const) {
        await send({ type });
        await succeed();
        expect(take()).toEqual([{ ...opened(type === 'reload' ? 2 : 3), timeUnit: 'ns' }]);
      }
      const next = start(workspace);
      await next.send({ type: 'ready' });
      await next.succeed();
      expect(next.take()).toEqual([{ ...opened(1), timeUnit: 'ns' }]);
    });

    it('comes from the layout file, goes into it, and changes with the layout', async () => {
      const workspace = mockWorkspaceFiles();
      workspace.files.set(FILE, withUnit);
      const { send, succeed, take } = start(workspace);
      await send({ type: 'ready' });
      await succeed();
      expect(take()).toEqual([{ ...opened(1), layout: [], timeUnit: 'ps' }]);

      const other = '/ws/other.wave.yml';
      workspace.files.set(other, withUnit.replace('ps', 'us'));
      (vscode.window.showOpenDialog as jest.Mock).mockResolvedValue([workspace.uriOf(other)]);
      await send({ type: 'loadLayout' });
      expect(take()).toEqual([
        { type: 'layout', load: 1, rows: [] },
        { type: 'timeUnit', unit: 'us' },
        { type: 'clockDomainsShown', isOn: false },
      ]);
      await send({ type: 'showLayout', load: 0 });
      expect(take()).toEqual([
        { type: 'timeUnit', unit: 'ps' },
        { type: 'clockDomainsShown', isOn: false },
      ]);
      await send({ type: 'chooseTimeUnit', unit: 'ms' });
      await send({ type: 'saveLayout', load: 0, rows: [], asNewFile: false });
      expect(workspace.files.get(FILE)).toBe(withUnit.replace('ps', 'ms'));
      expect(workspace.files.get(other)).toContain('timeUnit: us');
    });

    it('goes to the page also for a file that names its own, and with the word of the reader', async () => {
      const workspace = mockWorkspaceFiles();
      workspace.files.set(FILE, withUnit);
      const { send, take } = start(workspace);
      await send({ type: 'ready' });
      mockSessions[0].opening.resolve({ ...waveform, isTimescaleAssumed: true });
      await settled();
      expect(take()).toEqual([
        { ...opened(1), layout: [], timeUnit: 'ps', isTimescaleAssumed: true },
      ]);
    });
  });

  describe('the switch for the clock domains', () => {
    const FILE = '/ws/run.wave.yml';
    const OTHER = '/ws/other.wave.yml';
    const on = 'version: 1\nclockDomains: true\nrows: []\n';
    const off = 'version: 1\nrows: []\n';
    const shown = (isOn: boolean) => ({ type: 'clockDomainsShown', isOn });

    it('is remembered, answered, and sent with each opening while it is on', async () => {
      const workspace = mockWorkspaceFiles();
      const { send, succeed, take } = start(workspace);
      await send({ type: 'ready' });
      await succeed();
      expect(take()).toEqual([opened(1)]);
      await send({ type: 'toggleClockDomains' });
      expect(take()).toEqual([shown(true)]);
      for (const type of ['reload', 'ready'] as const) {
        await send({ type });
        await succeed();
        expect(take()).toEqual([{ ...opened(type === 'reload' ? 2 : 3), clockDomainsShown: true }]);
      }
      const next = start(workspace);
      await next.send({ type: 'ready' });
      await next.succeed();
      expect(next.take()).toEqual([{ ...opened(1), clockDomainsShown: true }]);
      await next.send({ type: 'toggleClockDomains' });
      expect(next.take()).toEqual([shown(false)]);
      await next.send({ type: 'reload' });
      await next.succeed();
      expect(next.take()).toEqual([opened(2)]);
    });

    it('comes from the layout file, goes into it, and changes with the layout', async () => {
      const workspace = mockWorkspaceFiles();
      workspace.files.set(FILE, on);
      workspace.files.set(OTHER, off);
      const { send, succeed, take } = start(workspace);
      await send({ type: 'ready' });
      await succeed();
      expect(take()).toEqual([{ ...opened(1), layout: [], clockDomainsShown: true }]);
      (vscode.window.showOpenDialog as jest.Mock).mockResolvedValue([workspace.uriOf(OTHER)]);
      await send({ type: 'loadLayout' });
      expect(take()).toEqual([
        { type: 'layout', load: 1, rows: [] },
        { type: 'timeUnit' },
        shown(false),
      ]);
      // It goes by the layout on show, whatever the page has heard of.
      await send({ type: 'toggleClockDomains' });
      expect(take()).toEqual([shown(true)]);
      await send({ type: 'toggleClockDomains' });
      expect(take()).toEqual([shown(false)]);
      await send({ type: 'showLayout', load: 0 });
      expect(take()).toEqual([{ type: 'timeUnit' }, shown(true)]);
      await send({ type: 'toggleClockDomains' });
      await send({ type: 'saveLayout', load: 0, rows: [], asNewFile: false });
      expect(workspace.files.get(FILE)).toBe(off);
      await send({ type: 'toggleClockDomains' });
      await send({ type: 'saveLayout', load: 0, rows: [], asNewFile: false });
      expect(workspace.files.get(FILE)).toBe(on);
    });
  });

  describe('the clock domains', () => {
    const answer = { clocks: [{ varIndex: 0, period: 10 }], domains: [], isIncomplete: true };
    const ask = (run: number) => ({
      type: 'loadClockDomains' as const,
      run,
      signalIds: [3],
    });

    it('are answered for the run on show only', async () => {
      const { send, succeed, take } = await startOpened();
      await send(ask(7));
      expect(mockSessions[0].loadClockDomains).not.toHaveBeenCalled();
      await send(ask(1));
      expect(mockSessions[0].loadClockDomains).toHaveBeenCalledWith([3]);
      mockSessions[0].loads[0].resolve(answer);
      await settled();
      expect(take()).toEqual([{ type: 'clockDomains', ...answer }]);

      await send(ask(1));
      await send({ type: 'reload' });
      await succeed();
      take();
      mockSessions[0].loads[1].resolve(answer);
      await settled();
      expect(take()).toEqual([]);
    });

    it('fail as the signals do, once the file has changed or for another reason', async () => {
      const page = await startOpened();
      await page.send(ask(1));
      mockStamp = SECOND;
      mockSessions[0].loads[0].reject(new Error('broken'));
      await settled();
      expect(page.take()).toEqual([{ type: 'fileChanged', canLoad: false }]);
      await page.send(ask(1));
      expect(mockSessions[0].loadClockDomains).toHaveBeenCalledTimes(1);

      const other = await startOpened();
      await other.send(ask(1));
      mockSessions[1].loads[0].reject(new Error('broken'));
      await settled();
      expect(other.take()).toEqual([{ type: 'error', message: 'broken' }]);
    });
  });

  describe('the signal layout', () => {
    const FILE = '/ws/run.wave.yml';
    const layout = [{ signal: 'tb.a' }];
    const text = 'version: 1\nrows:\n  - signal: tb.a\n';
    let workspace: ReturnType<typeof mockWorkspaceFiles>;
    beforeEach(() => {
      workspace = mockWorkspaceFiles();
      workspace.files.set(FILE, text);
    });

    it('comes with the first run, and not with a reload', async () => {
      const { send, succeed, take } = start(workspace);
      await send({ type: 'ready' });
      await succeed();
      expect(take()).toEqual([{ ...opened(1), layout }]);
      await send({ type: 'reload' });
      await succeed();
      expect(take()).toEqual([opened(2)]);
    });

    it('comes again when the page was reloaded', async () => {
      const { send, succeed, take } = start(workspace);
      await send({ type: 'ready' });
      await succeed();
      await send({ type: 'ready' });
      await succeed();
      expect(take()).toEqual([
        { ...opened(1), layout },
        { ...opened(2), layout },
      ]);
    });

    it('comes with the first run that opens, after one that did not', async () => {
      const { send, fail, succeed, take } = start(workspace);
      await send({ type: 'ready' });
      await fail();
      expect(take()).toEqual([expect.objectContaining({ type: 'error' })]);
      await send({ type: 'reload' });
      await succeed();
      expect(take()).toEqual([{ ...opened(2), layout }]);
    });

    it('that is broken does not keep the waveform from opening', async () => {
      workspace.files.set(FILE, 'version: 1');
      const { send, succeed, take } = start(workspace);
      await send({ type: 'ready' });
      await succeed();
      expect(take()).toEqual([opened(1)]);
      expect(vscode.window.showWarningMessage).toHaveBeenCalledTimes(1);
      await send({ type: 'reload' });
      await succeed();
      expect(vscode.window.showWarningMessage).toHaveBeenCalledTimes(1);
    });

    it('is not used when the panel closes during the opening', async () => {
      workspace.files.set(FILE, `${text}streams: [{ scope: tb, prefix: p, format: none }]\n`);
      const { panel, send, succeed, take } = start(workspace);
      await send({ type: 'ready' });
      panel.dispose();
      await succeed();
      expect(take()).toEqual([]);
      expect(workspace.state.size).toBe(0);
    });

    it('is saved, also while a reload is running', async () => {
      const { send, succeed } = start(workspace);
      await send({ type: 'ready' });
      await succeed();
      await send({ type: 'reload' });
      await send({
        type: 'saveLayout',
        load: 0,
        rows: [{ divider: 'x' }],
        asNewFile: false,
      });
      expect(workspace.files.get(FILE)).toBe('version: 1\nrows:\n  - divider: x\n');
    });

    it('is loaded: first the rows, then what changes for the streams', async () => {
      const { send, succeed, take } = start(workspace);
      await send({ type: 'ready' });
      await succeed();
      await send({ type: 'streams', run: 1, streams });
      take();
      (vscode.window.showOpenDialog as jest.Mock).mockResolvedValue([workspace.uriOf(FILE)]);
      await send({ type: 'loadLayout' });
      expect(take()).toEqual([
        { type: 'layout', load: 1, rows: layout },
        { type: 'timeUnit' },
        { type: 'clockDomainsShown', isOn: false },
        'choices',
      ]);
    });

    it('changes with the undo of a load, and tells the streams', async () => {
      const { send, succeed, take } = start(workspace);
      await send({ type: 'ready' });
      await succeed();
      await send({ type: 'streams', run: 1, streams });
      (vscode.window.showOpenDialog as jest.Mock).mockResolvedValue([workspace.uriOf(FILE)]);
      await send({ type: 'loadLayout' });
      take();
      await send({ type: 'showLayout', load: 0 });
      expect(take()).toEqual([
        { type: 'timeUnit' },
        { type: 'clockDomainsShown', isOn: false },
        'choices',
      ]);
      await send({ type: 'showLayout', load: 2 });
      expect(take()).toEqual([]);
    });

    it('is loaded also after the run on show has ended, as the page has its rows', async () => {
      const { send, load, succeed, take } = start(workspace);
      await send({ type: 'ready' });
      await succeed();
      await load(1);
      mockSessions[0].loads[0].reject(new Error('broken'));
      await settled();
      expect(take()).toContainEqual({ type: 'error', message: 'broken' });
      (vscode.window.showOpenDialog as jest.Mock).mockResolvedValue([workspace.uriOf(FILE)]);
      await send({ type: 'loadLayout' });
      expect(take()).toEqual([
        { type: 'layout', load: 1, rows: layout },
        { type: 'timeUnit' },
        { type: 'clockDomainsShown', isOn: false },
      ]);
    });

    it('is not loaded before the page has a run', async () => {
      const { send, fail, take } = start(workspace);
      await send({ type: 'ready' });
      await fail();
      take();
      (vscode.window.showOpenDialog as jest.Mock).mockResolvedValue([workspace.uriOf(FILE)]);
      await send({ type: 'loadLayout' });
      expect(take()).toEqual([]);
    });

    it('is saved to the file that its rows come from, also after a reload of the page', async () => {
      const OTHER = '/ws/other.wave.yml';
      workspace.files.set(OTHER, text);
      const { send, succeed } = start(workspace);
      await send({ type: 'ready' });
      await succeed();
      (vscode.window.showOpenDialog as jest.Mock).mockResolvedValue([workspace.uriOf(OTHER)]);
      await send({ type: 'loadLayout' });
      const save = (name: string) =>
        send({ type: 'saveLayout', load: 0, rows: [{ divider: name }], asNewFile: false });
      await save('undone');
      expect(workspace.files.get(FILE)).toContain('divider: undone');
      expect(workspace.files.get(OTHER)).toBe(text);
      await send({ type: 'loadLayout' });
      await send({ type: 'ready' });
      await succeed();
      await save('new');
      expect(workspace.files.get(FILE)).toContain('divider: undone');
      expect(workspace.files.get(OTHER)).toContain('divider: new');
    });

    it('is not loaded into a panel that closed while the dialog was open', async () => {
      const { panel, send, succeed, take } = start(workspace);
      await send({ type: 'ready' });
      await succeed();
      take();
      let answer!: (uris: vscode.Uri[]) => void;
      (vscode.window.showOpenDialog as jest.Mock).mockImplementation(
        () => new Promise((resolve) => (answer = resolve))
      );
      await send({ type: 'loadLayout' });
      panel.dispose();
      answer([workspace.uriOf(FILE)]);
      await settled();
      expect(take()).toEqual([]);
    });
  });

  describe('a request of another run', () => {
    it('is dropped', async () => {
      const { send, load, succeed, take } = await startOpened();
      await send({ type: 'reload' });
      await succeed();
      take();
      await load(1);
      await send({ type: 'streams', run: 1, streams });
      expect(mockSessions.flatMap((session) => session.loads)).toEqual([]);
      expect(mockStreams).toEqual([]);

      await send({ type: 'streams', run: 2, streams });
      const outdated = { type: 'loadPackets', run: 1, stream: 0, signals: {} };
      await send(outdated as WaveformToExtensionMessage);
      expect(mockStreams[0].handle).not.toHaveBeenCalled();
      await load(2);
      expect(mockSessions[1].loadSignals).toHaveBeenCalledWith([3]);
    });
  });

  describe('reload', () => {
    it('keeps serving the old run until the new one is open', async () => {
      const { send, load, succeed, take } = await startOpened();
      await send({ type: 'streams', run: 1, streams });
      await send({ type: 'reload' });
      const [first, second] = mockSessions;
      second.onProgress(5, 10);
      await load(1);
      first.loads[0].resolve(['old']);
      await settled();
      expect(take()).toEqual([
        { type: 'progress', fileName: 'run.fst', bytesRead: 5, totalBytes: 10 },
        { type: 'signals', signals: ['old'] },
      ]);
      expect(first.dispose).not.toHaveBeenCalled();

      await succeed();
      expect(take()).toEqual([opened(2)]);
      expect(first.dispose).toHaveBeenCalledTimes(1);
      expect(mockStreams[0].dispose).toHaveBeenCalledTimes(1);
      expect(activeSessions()).toEqual([second]);
      expect(activeWatches()).toHaveLength(1);
    });

    it('posts nothing of the old run after the new one', async () => {
      const { send, load, succeed, take } = await startOpened();
      await send({ type: 'streams', run: 1, streams });
      await load(1, 3);
      await load(1, 4);
      await send({ type: 'reload' });
      await succeed();
      take();
      const [{ loads }] = mockSessions;
      loads[0].resolve(['old']);
      loads[1].reject(new Error('closed'));
      const [{ options }] = mockStreams;
      options.post({ type: 'clockPicked', stream: 0, clock: 'clk' });
      options.onReadError(new Error('closed'));
      await settled();
      expect(take()).toEqual([]);
    });

    it('is ignored while the file is being opened', async () => {
      const { send, succeed, take } = start();
      await send({ type: 'ready' });
      await send({ type: 'reload' });
      expect(mockSessions).toHaveLength(1);
      await succeed();
      await send({ type: 'reload' });
      await send({ type: 'reload' });
      expect(mockSessions).toHaveLength(2);
      await succeed();
      expect(take()).toEqual([opened(1), opened(2)]);
      await send({ type: 'reload' });
      expect(mockSessions).toHaveLength(3);
    });

    it('keeps the old run when the new one cannot be opened', async () => {
      const { send, load, fail, succeed, take } = await startOpened();
      await send({ type: 'reload' });
      await fail();
      expect(take()).toEqual([
        { type: 'reloadFailed', message: expect.stringContaining('(broken)') as string },
      ]);
      const [first, second] = mockSessions;
      expect(activeSessions()).toEqual([first]);
      expect(second.dispose).toHaveBeenCalledTimes(1);
      await load(1);
      first.loads[0].resolve(['old']);
      await settled();
      expect(take()).toEqual([{ type: 'signals', signals: ['old'] }]);

      await send({ type: 'reload' });
      await succeed();
      expect(take()).toEqual([opened(3)]);
    });

    it('shares what is known of the formats between the runs, until the panel closes', async () => {
      const { panel, send, succeed } = await startOpened();
      await send({ type: 'streams', run: 1, streams });
      await send({ type: 'reload' });
      await succeed();
      await send({ type: 'streams', run: 2, streams });
      const [first, second] = mockStreams.map(({ options }) => options);
      expect(first.formats).toBeDefined();
      expect(second.formats).toBe(first.formats);
      expect(second.search).toBe(first.search);
      const endSearch = jest.spyOn(first.search, 'dispose');
      await send({ type: 'ready' });
      expect(endSearch).not.toHaveBeenCalled();
      panel.dispose();
      expect(endSearch).toHaveBeenCalledTimes(1);
    });

    it('starts over when the page is ready again', async () => {
      const { send, take, succeed } = await startOpened();
      await send({ type: 'reload' });
      await send({ type: 'ready' });
      const [first, second, third] = mockSessions;
      expect(activeSessions()).toEqual([third]);
      first.opening.resolve(waveform);
      second.onProgress(1, 2);
      second.opening.resolve(waveform);
      await settled();
      expect(take()).toEqual([]);
      await succeed();
      expect(take()).toEqual([opened(3)]);
      expect(activeWatches()).toHaveLength(1);
    });
  });

  describe('a changed file', () => {
    it('is reported against its state before the opening', async () => {
      const { send, succeed, take } = start();
      await send({ type: 'ready' });
      mockStamp = SECOND;
      await succeed();
      take();
      const [watch] = mockWatches;
      expect(watch).toMatchObject({ filePath: '/ws/run.fst', known: FIRST });
      watch.onChanged();
      expect(take()).toEqual([{ type: 'fileChanged', canLoad: true }]);

      await send({ type: 'reload' });
      await succeed();
      expect(activeWatches()).toMatchObject([{ known: SECOND }]);
    });

    it('is not watched during a reload, and then against the state before it', async () => {
      const { send, fail, take } = await startOpened();
      mockStamp = SECOND;
      await send({ type: 'reload' });
      expect(activeWatches()).toEqual([]);
      await fail();
      take();
      expect(activeWatches()).toMatchObject([{ known: SECOND }]);
      activeWatches()[0].onChanged();
      expect(take()).toEqual([{ type: 'fileChanged', canLoad: true }]);
    });

    it('leads from a failed first opening to a run', async () => {
      const { send, fail, succeed, take } = start();
      await send({ type: 'ready' });
      await fail();
      expect(take()).toEqual([{ type: 'error', message: 'broken' }]);
      mockWatches[0].onChanged();
      expect(take()).toEqual([{ type: 'fileChanged', canLoad: false }]);

      await send({ type: 'reload' });
      await fail(new Error('still broken'));
      expect(take()).toEqual([{ type: 'error', message: 'still broken' }]);
      await send({ type: 'reload' });
      await succeed();
      expect(take()).toEqual([opened(3)]);
      expect(activeSessions()).toHaveLength(1);
      expect(activeWatches()).toHaveLength(1);
    });
  });

  describe('a load that fails', () => {
    it('reports the changed file once, and asks that session for nothing more', async () => {
      const { send, load, succeed, take } = await startOpened();
      await send({ type: 'streams', run: 1, streams });
      const [{ options, handle }] = mockStreams;
      await load(1, 3);
      const beats = options.loadBeats('signals', 'format').catch(options.onReadError);
      // A simulator that starts again empties the file.
      mockStamp = { size: 0, mtimeMs: 2 };
      const [session] = mockSessions;
      session.loads.forEach(({ reject }) => reject(new Error('It changed.')));
      await beats;
      await settled();
      expect(take()).toEqual([{ type: 'fileChanged', canLoad: false }]);
      expect(activeWatches()).toEqual([]);

      await load(1, 4);
      await options.loadBeats('signals', 'format').catch(options.onReadError);
      await settled();
      expect(session.loads).toHaveLength(2);
      expect(take()).toEqual([]);
      // The run is on show, so its streams still answer.
      await send({ type: 'pickClock', run: 1, stream: 0, candidates: ['clk'] });
      await send({ type: 'pickPacketFormat', run: 1, stream: 0, alike: [] });
      expect(handle).toHaveBeenCalledTimes(2);
      expect(mockStreams[0].dispose).not.toHaveBeenCalled();

      await send({ type: 'reload' });
      await succeed();
      expect(take()).toEqual([opened(2)]);
    });

    it('stays outdated when the reload fails, and is told of the next change', async () => {
      const { send, load, fail, take } = await startOpened();
      await load(1);
      mockStamp = { size: 0, mtimeMs: 2 };
      mockSessions[0].loads[0].reject(new Error('It changed.'));
      await settled();
      take();
      await send({ type: 'reload' });
      await fail();
      expect(take()).toEqual([
        { type: 'reloadFailed', message: expect.stringContaining('empty') as string },
      ]);
      activeWatches()[0].onChanged();
      expect(take()).toEqual([{ type: 'fileChanged', canLoad: false }]);
    });

    it('is an error with an unchanged file, after which a reload is possible', async () => {
      const { send, load, succeed, take } = await startOpened();
      await send({ type: 'streams', run: 1, streams });
      await load(1, 3);
      await load(1, 4);
      mockSessions[0].loads.forEach(({ reject }) => reject(new Error('trap')));
      await settled();
      expect(take()).toEqual([{ type: 'error', message: 'trap' }]);
      expect(mockStreams[0].dispose).toHaveBeenCalled();

      await send({ type: 'reload' });
      expect(activeSessions()).toEqual([mockSessions[1]]);
      await succeed();
      expect(take()).toEqual([opened(2)]);
    });

    it('is an error during a reload, whose own failure is one then', async () => {
      const { send, load, fail, take } = await startOpened();
      await load(1);
      await send({ type: 'reload' });
      mockSessions[0].loads[0].reject(new Error('trap'));
      await settled();
      await fail();
      expect(take().map(({ type }) => type)).toEqual(['error', 'error']);
      await send({ type: 'reload' });
      expect(activeSessions()).toEqual([mockSessions[2]]);
    });
  });

  describe('when the panel closes', () => {
    const nothingLeft = () => {
      expect(activeSessions()).toEqual([]);
      expect(activeWatches()).toEqual([]);
      expect(mockStreams.filter((s) => s.dispose.mock.calls.length === 0)).toEqual([]);
    };

    it('releases an open run', async () => {
      const { panel, send } = await startOpened();
      await send({ type: 'streams', run: 1, streams });
      panel.dispose();
      nothingLeft();
    });

    it.each(['succeed', 'fail'] as const)('releases a reload that would %s', async (end) => {
      const page = await startOpened();
      await page.send({ type: 'streams', run: 1, streams });
      await page.send({ type: 'reload' });
      page.panel.dispose();
      await page[end]();
      nothingLeft();
      expect(page.take()).toEqual([]);
    });

    it('releases a failed opening, and one that goes on', async () => {
      const failed = start();
      await failed.send({ type: 'ready' });
      await failed.fail();
      failed.panel.dispose();
      nothingLeft();
      const opening = start();
      await opening.send({ type: 'ready' });
      opening.panel.dispose();
      await opening.succeed();
      nothingLeft();
    });

    it('posts nothing about a load that has just failed', async () => {
      const { panel, load, take } = await startOpened();
      await load(1);
      mockStamp = SECOND;
      mockSessions[0].loads[0].reject(new Error('It changed.'));
      await Promise.resolve();
      panel.dispose();
      await settled();
      expect(take()).toEqual([]);
    });
  });
});
