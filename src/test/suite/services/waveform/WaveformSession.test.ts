import { EventEmitter } from 'events';
import { WaveformSession } from '../../../../services/waveform/WaveformSession';
import type { ResolvedFormat } from '../../../../shared/packetFormat';

class MockWorker extends EventEmitter {
  static last: MockWorker;
  postMessage = jest.fn();
  terminate = jest.fn();
  constructor(
    readonly path: string,
    readonly options: unknown
  ) {
    super();
    MockWorker.last = this;
  }
}

jest.mock('worker_threads', () => ({
  get Worker() {
    return MockWorker;
  },
}));

const waveform = {
  timescale: { factor: 1, exponent: -9 },
  endTime: 10,
  hierarchy: { scopes: [], vars: [], enums: [] },
};

function openSession() {
  const session = new WaveformSession({
    workerPath: '/dist/worker.js',
    wasmPath: '/dist/waveform.wasm',
    filePath: '/ws/a.vcd',
  });
  const onProgress = jest.fn();
  const opened = session.open(onProgress);
  return { session, onProgress, opened, worker: MockWorker.last };
}

describe('WaveformSession', () => {
  it('starts the worker, forwards progress and resolves with the waveform', async () => {
    const { onProgress, opened, worker } = openSession();
    expect(worker.path).toBe('/dist/worker.js');
    expect(worker.options).toEqual({
      // Not the options of the extension host: `--inspect-brk` (F5) would hold the worker forever.
      execArgv: [],
      workerData: { wasmPath: '/dist/waveform.wasm', filePath: '/ws/a.vcd' },
    });

    worker.emit('message', { type: 'progress', bytesRead: 1, totalBytes: 2 });
    worker.emit('message', { type: 'opened', waveform });

    await expect(opened).resolves.toBe(waveform);
    expect(onProgress).toHaveBeenCalledWith(1, 2);
  });

  it('answers requests in their order', async () => {
    const { session, opened, worker } = openSession();
    worker.emit('message', { type: 'opened', waveform });
    await opened;

    const first = session.loadSignals([1]);
    const second = session.loadSignals([2, 3]);
    expect(worker.postMessage.mock.calls).toEqual([
      [{ type: 'signals', signalIds: [1] }],
      [{ type: 'signals', signalIds: [2, 3] }],
    ]);
    worker.emit('message', { type: 'signals', signals: ['one'] });
    worker.emit('message', { type: 'signals', signals: ['two'] });

    await expect(first).resolves.toEqual(['one']);
    await expect(second).resolves.toEqual(['two']);
  });

  it('answers signals and beats asked for together', async () => {
    const { session, worker } = openSession();
    const signals = { clock: 1, valid: 2, ports: {} };
    const format = { name: 'frame' } as ResolvedFormat;
    const loaded = session.loadSignals([1]);
    const beats = session.loadBeats(signals, format);
    expect(worker.postMessage).toHaveBeenLastCalledWith({ type: 'beats', signals, format });
    worker.emit('message', { type: 'signals', signals: ['one'] });
    worker.emit('message', { type: 'beats', beats: 'the beats' });

    await expect(loaded).resolves.toEqual(['one']);
    await expect(beats).resolves.toBe('the beats');
  });

  it('answers a request for clock domains, in the order of the others', async () => {
    const { session, opened, worker } = openSession();
    worker.emit('message', { type: 'opened', waveform });
    await opened;
    const loaded = session.loadSignals([1]);
    const domains = session.loadClockDomains([1, 2]);
    expect(worker.postMessage).toHaveBeenLastCalledWith({
      type: 'clockDomains',
      signalIds: [1, 2],
    });
    worker.emit('message', { type: 'signals', signals: ['one'] });
    const answer = { clocks: ['a clock'], domains: ['a domain'] };
    worker.emit('message', { type: 'clockDomains', ...answer });
    await expect(loaded).resolves.toEqual(['one']);
    await expect(domains).resolves.toEqual(answer);

    const next = session.loadClockDomains([]);
    worker.emit('message', { type: 'clockDomains', ...answer, isIncomplete: true });
    await expect(next).resolves.toEqual({ ...answer, isIncomplete: true });
    const failing = session.loadClockDomains([3]);
    worker.emit('error', new Error('trap'));
    await expect(failing).rejects.toThrow('trap');
  });

  it('rejects pending and later calls after a crash, with the first error', async () => {
    const { session, opened, worker } = openSession();
    const load = session.loadSignals([1]);
    worker.emit('error', new Error('trap'));
    worker.emit('exit', 1);

    await expect(opened).rejects.toThrow('trap');
    await expect(load).rejects.toThrow('trap');
    await expect(session.loadSignals([1])).rejects.toThrow('trap');
  });

  it('rejects when the worker exits without an error', async () => {
    const { opened, worker } = openSession();
    worker.emit('exit', 0);
    await expect(opened).rejects.toThrow('The waveform reader stopped.');
  });

  it('terminates the worker and rejects pending calls on dispose', async () => {
    const { session, opened, worker } = openSession();
    session.dispose();
    expect(worker.terminate).toHaveBeenCalledTimes(1);
    await expect(opened).rejects.toThrow('closed');
    await expect(session.loadSignals([1])).rejects.toThrow('closed');
  });
});
