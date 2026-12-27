import type * as vscode from 'vscode';
import { WaveformViewerProvider } from '../../../providers/WaveformViewerProvider';
import { ShownLayout } from '../../../providers/waveform/ShownLayout';
import { mockWorkspaceFiles } from './waveform/workspaceFiles';

jest.mock('../../../services/HtmlGenerator', () => ({
  HtmlGenerator: class {
    generateWaveformHtml(): string {
      return '<html>waveform</html>';
    }
  },
}));

interface Deferred {
  resolve(value: unknown): void;
  reject(error: Error): void;
}

class MockSession {
  opening!: Deferred;
  loading!: Deferred;
  onProgress!: (bytesRead: number, totalBytes: number) => void;
  dispose = jest.fn();
  constructor(readonly options: unknown) {
    mockSessions.push(this);
  }
  open(onProgress: MockSession['onProgress']): Promise<unknown> {
    this.onProgress = onProgress;
    return new Promise((resolve, reject) => (this.opening = { resolve, reject }));
  }
  loadBeats = jest.fn(() => Promise.resolve('beats'));
  loadSignals(): Promise<unknown> {
    return new Promise((resolve, reject) => (this.loading = { resolve, reject }));
  }
}
const mockSessions: MockSession[] = [];

jest.mock('../../../services/waveform/WaveformSession', () => ({
  get WaveformSession() {
    return MockSession;
  },
}));

interface MockStreamsOptions {
  streams: unknown;
  waveform: unknown;
  shown: unknown;
  loadBeats(signals: unknown, format: unknown): Promise<unknown>;
  post(message: unknown): void;
  onReadError(error: unknown): void;
}
class MockStreams {
  handle = jest.fn();
  dispose = jest.fn();
  constructor(readonly options: MockStreamsOptions) {
    mockStreams.push(this);
  }
}
const mockStreams: MockStreams[] = [];

jest.mock('../../../providers/waveform/WaveformStreams', () => ({
  get WaveformStreams() {
    return MockStreams;
  },
}));

const settled = () => new Promise((resolve) => setTimeout(resolve, 0));

const waveform = {
  timescale: { factor: 1, exponent: -9 },
  endTime: 10,
  hierarchy: { scopes: [], vars: [], enums: [] },
};

function setup(scheme = 'file') {
  const { memento, uriOf } = mockWorkspaceFiles();
  const posted: { type: string }[] = [];
  let receive!: (message: unknown) => void;
  let close!: () => void;
  const messages = { dispose: jest.fn() };
  const webview = {
    html: '',
    options: {},
    postMessage: (message: { type: string }) => {
      posted.push(message);
      return Promise.resolve(true);
    },
    onDidReceiveMessage: (handler: typeof receive) => {
      receive = handler;
      return messages;
    },
  };
  const panel = { webview, onDidDispose: (handler: typeof close) => (close = handler) };
  const provider = new WaveformViewerProvider({
    extensionUri: uriOf('/ext'),
    workspaceState: memento,
  } as unknown as vscode.ExtensionContext);
  const document = provider.openCustomDocument({
    scheme,
    fsPath: '/ws/sim/run.vcd',
  } as vscode.Uri);
  provider.resolveCustomEditor(document, panel as unknown as vscode.WebviewPanel);
  return { posted, webview, receive, close, messages };
}

describe('WaveformViewerProvider', () => {
  beforeEach(() => {
    mockSessions.length = 0;
    mockStreams.length = 0;
  });

  it('opens the file when the page is ready and posts progress and the waveform', async () => {
    const { posted, webview, receive } = setup();
    expect(webview.html).toBe('<html>waveform</html>');
    expect(mockSessions).toHaveLength(0);

    receive({ type: 'ready' });
    const [session] = mockSessions;
    expect(session.options).toEqual({
      workerPath: '/ext/dist/waveformWorker.js',
      wasmPath: '/ext/dist/resources/waveform.wasm',
      filePath: '/ws/sim/run.vcd',
    });
    session.onProgress(5, 10);
    session.opening.resolve(waveform);
    await settled();

    expect(posted).toEqual([
      { type: 'progress', fileName: 'run.vcd', bytesRead: 5, totalBytes: 10 },
      { type: 'opened', run: 1, fileName: 'run.vcd', ...waveform },
    ]);
  });

  it('posts loaded signals', async () => {
    const { posted, receive } = setup();
    receive({ type: 'ready' });
    receive({ type: 'loadSignals', run: 1, signalIds: [3] });
    mockSessions[0].loading.resolve(['data']);
    await settled();
    expect(posted).toEqual([{ type: 'signals', signals: ['data'] }]);
  });

  it('posts an error when opening or loading fails', async () => {
    const { posted, receive } = setup();
    receive({ type: 'ready' });
    receive({ type: 'loadSignals', run: 1, signalIds: [3] });
    mockSessions[0].opening.reject(new Error('bad file'));
    mockSessions[0].loading.reject(new Error('trap'));
    await settled();
    expect(posted).toEqual([
      { type: 'error', message: 'bad file' },
      { type: 'error', message: 'trap' },
    ]);
  });

  it('posts an error for a file outside the local file system', () => {
    const { posted, receive } = setup('git');
    receive({ type: 'ready' });
    expect(mockSessions).toHaveLength(0);
    expect(posted).toEqual([
      { type: 'error', message: expect.stringContaining('"git:"') as string },
    ]);
  });

  it('disposes the session with the panel and posts nothing after that', async () => {
    const { posted, receive, close, messages } = setup();
    receive({ type: 'ready' });
    receive({ type: 'loadSignals', run: 1, signalIds: [3] });
    const [session] = mockSessions;
    close();
    expect(session.dispose).toHaveBeenCalledTimes(1);
    expect(messages.dispose).toHaveBeenCalledTimes(1);

    session.onProgress(5, 10);
    session.opening.resolve(waveform);
    session.loading.reject(new Error('closed'));
    await settled();
    expect(posted).toEqual([]);
  });

  it('opens the file again for a reloaded page', async () => {
    const { posted, receive } = setup();
    receive({ type: 'ready' });
    receive({ type: 'ready' });
    const [first, second] = mockSessions;
    expect(first.dispose).toHaveBeenCalledTimes(1);
    first.opening.reject(new Error('closed'));
    second.opening.resolve(waveform);
    await settled();
    expect(posted).toEqual([{ type: 'opened', run: 2, fileName: 'run.vcd', ...waveform }]);
  });

  describe('packet formats', () => {
    const streams = [{ scope: 'tb', prefix: 'axis', bus: 'axi_stream', dataWidth: 64 }];

    it('hands the streams and their requests over, with the session and the page', async () => {
      const { posted, receive } = setup();
      receive({ type: 'ready' });
      receive({ type: 'streams', run: 1, streams });
      const [{ options, handle }] = mockStreams;
      expect(options).toMatchObject({
        streams,
        waveform: { fsPath: '/ws/sim/run.vcd' },
      });
      expect(options.shown).toBeInstanceOf(ShownLayout);
      expect(await options.loadBeats('signals', 'format')).toBe('beats');
      expect(mockSessions[0].loadBeats).toHaveBeenCalledWith('signals', 'format');

      const requests = [
        { type: 'pickPacketFormat', run: 1, stream: 0, alike: [] },
        { type: 'pickClock', run: 1, stream: 0, candidates: ['clk'] },
        { type: 'loadPackets', run: 1, stream: 0, signals: {} },
      ];
      requests.forEach(receive);
      expect(handle.mock.calls).toEqual(requests.map((request) => [request]));

      options.post({ type: 'packetFormats', formats: [] });
      options.onReadError(new Error('trap'));
      expect(posted).toEqual([
        { type: 'packetFormats', formats: [] },
        { type: 'error', message: 'trap' },
      ]);
    });

    it('ends with the page and with the panel', () => {
      const { posted, receive, close } = setup();
      receive({ type: 'ready' });
      receive({ type: 'streams', run: 1, streams });
      receive({ type: 'ready' });
      const [first] = mockStreams;
      expect(first.dispose).toHaveBeenCalledTimes(1);
      receive({ type: 'loadPackets', run: 1, stream: 0, signals: {} });
      expect(first.handle).not.toHaveBeenCalled();
      first.options.post({ type: 'packetFormats', formats: [] });
      expect(posted).toEqual([]);

      receive({ type: 'streams', run: 2, streams });
      close();
      expect(mockStreams[1].dispose).toHaveBeenCalledTimes(1);
    });
  });
});
