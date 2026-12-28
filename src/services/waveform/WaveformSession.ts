import { Worker } from 'worker_threads';
import type { WaveBeats, WaveSignalData, WaveStreamSignals } from '../../shared/messages/waveform';
import type { ResolvedFormat } from '../../shared/packetFormat/types';
import type { ClockDomainAnswer } from './clockDomains';
import type { OpenedWaveform } from './WaveformReader';
import type {
  WaveformWorkerData,
  WaveformWorkerMessage,
  WaveformWorkerRequest,
} from './waveformWorker';

export interface WaveformSessionOptions extends WaveformWorkerData {
  /** The bundled `waveformWorker.js`. */
  workerPath: string;
}

interface Pending<T> {
  resolve(value: T): void;
  reject(error: Error): void;
}

type WaveformWorkerAnswer = Extract<WaveformWorkerMessage, { type: WaveformWorkerRequest['type'] }>;

/** One open waveform file in its own worker thread. After a failure every call rejects with it. */
export class WaveformSession {
  private worker: Worker | undefined;
  private failure: Error | undefined;
  private pendingOpen: Pending<OpenedWaveform> | undefined;
  /** The worker answers in the order of the requests. */
  private pendingRequests: Pending<WaveformWorkerAnswer>[] = [];

  constructor(private readonly options: WaveformSessionOptions) {}

  /** Starts the worker; call once. */
  open(onProgress: (bytesRead: number, totalBytes: number) => void): Promise<OpenedWaveform> {
    return new Promise((resolve, reject) => {
      if (this.failure) {
        reject(this.failure);
        return;
      }
      this.pendingOpen = { resolve, reject };
      const { workerPath, wasmPath, filePath } = this.options;
      const workerData: WaveformWorkerData = { wasmPath, filePath };
      // By default a worker inherits the options of the extension host. Under F5 that includes
      // `--inspect-brk`, which holds the worker until a debugger releases it.
      this.worker = new Worker(workerPath, { execArgv: [], workerData });
      this.worker.on('message', (message: WaveformWorkerMessage) => {
        switch (message.type) {
          case 'progress':
            onProgress(message.bytesRead, message.totalBytes);
            break;
          case 'opened':
            this.pendingOpen?.resolve(message.waveform);
            this.pendingOpen = undefined;
            break;
          case 'signals':
          case 'beats':
          case 'clockDomains':
            this.pendingRequests.shift()?.resolve(message);
            break;
        }
      });
      this.worker.on('error', (error) => this.fail(error));
      this.worker.on('exit', () => this.fail(new Error('The waveform reader stopped.')));
    });
  }

  async loadSignals(signalIds: number[]): Promise<WaveSignalData[]> {
    return (await this.request({ type: 'signals', signalIds })).signals;
  }

  /** The accepted beats of a stream, placed in the sections of the format. */
  async loadBeats(signals: WaveStreamSignals, format: ResolvedFormat): Promise<WaveBeats> {
    return (await this.request({ type: 'beats', signals, format })).beats;
  }

  /** The clocks of the file, and the domains of these signals. */
  async loadClockDomains(signalIds: number[]): Promise<ClockDomainAnswer> {
    const { clocks, domains, isIncomplete } = await this.request({
      type: 'clockDomains',
      signalIds,
    });
    return { clocks, domains, ...(isIncomplete && { isIncomplete }) };
  }

  dispose(): void {
    this.fail(new Error('The waveform was closed.'));
    void this.worker?.terminate();
  }

  /** Requests made while the file is still opening wait for it. */
  private request<R extends WaveformWorkerRequest>(
    request: R
  ): Promise<Extract<WaveformWorkerAnswer, { type: R['type'] }>> {
    return new Promise((resolve, reject) => {
      if (this.failure || !this.worker) {
        reject(this.failure ?? new Error('The waveform is not open.'));
        return;
      }
      // The answers come in order, so this gets the one of its own type.
      this.pendingRequests.push({
        resolve: resolve as (answer: WaveformWorkerAnswer) => void,
        reject,
      });
      this.worker.postMessage(request);
    });
  }

  private fail(error: Error): void {
    if (this.failure) {
      return;
    }
    this.failure = error;
    this.pendingOpen?.reject(error);
    this.pendingOpen = undefined;
    this.pendingRequests.forEach((pending) => pending.reject(error));
    this.pendingRequests = [];
  }
}
