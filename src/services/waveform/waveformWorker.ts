import * as fs from 'fs';
import { parentPort, workerData } from 'worker_threads';
import type { WaveBeats, WaveSignalData, WaveStreamSignals } from '../../shared/messages/waveform';
import type { ResolvedFormat } from '../../shared/packetFormat/types';
import { ClockDomains, type ClockDomainAnswer } from './clockDomains';
import { findBeats, signalIdsOf } from './packetBeats';
import { WaveformReader, type OpenedWaveform } from './WaveformReader';

export interface WaveformWorkerData {
  wasmPath: string;
  filePath: string;
}

/** Each request is answered with one message of the same type, in the order of the requests. */
export type WaveformWorkerRequest =
  | { type: 'signals'; signalIds: number[] }
  | { type: 'beats'; signals: WaveStreamSignals; format: ResolvedFormat }
  | { type: 'clockDomains'; signalIds: number[] };

/** An error ends the thread, so the session sees it as the worker's `error` event. */
export type WaveformWorkerMessage =
  | { type: 'progress'; bytesRead: number; totalBytes: number }
  | { type: 'opened'; waveform: OpenedWaveform }
  | { type: 'signals'; signals: WaveSignalData[] }
  | { type: 'beats'; beats: WaveBeats }
  | ({ type: 'clockDomains' } & ClockDomainAnswer);

const PROGRESS_INTERVAL_MS = 100;

function buffersOfSignals(signals: WaveSignalData[]): ArrayBuffer[] {
  return signals.flatMap((signal) => {
    const buffers = [signal.times.buffer];
    if (signal.kind !== 'event' && signal.kind !== 'string') {
      buffers.push(signal.values.buffer);
    }
    return buffers as ArrayBuffer[];
  });
}

function buffersOfBeats(beats: WaveBeats): ArrayBuffer[] {
  const { starts, ends, sections, positions, flags, ports } = beats;
  const words = Object.values(ports).map(({ values }) => values);
  return [starts, ends, sections, positions, flags, ...words].map(
    ({ buffer }) => buffer as ArrayBuffer
  );
}

function main(port: NonNullable<typeof parentPort>, { wasmPath, filePath }: WaveformWorkerData) {
  const post = (message: WaveformWorkerMessage, transfer: ArrayBuffer[] = []) =>
    port.postMessage(message, transfer);

  let opening = true;
  let lastProgress = 0;
  const reader = new WaveformReader(
    fs.readFileSync(wasmPath),
    filePath,
    (bytesRead, totalBytes) => {
      const now = Date.now();
      if (opening && now - lastProgress >= PROGRESS_INTERVAL_MS) {
        lastProgress = now;
        post({ type: 'progress', bytesRead, totalBytes });
      }
    }
  );
  const waveform = reader.open();
  post({ type: 'opened', waveform });
  opening = false;
  /** Made for the first request, which finds the clocks. */
  let clockDomains: ClockDomains | undefined;

  port.on('message', (request: WaveformWorkerRequest) => {
    switch (request.type) {
      case 'signals': {
        const signals = reader.loadSignals(request.signalIds);
        post({ type: 'signals', signals }, buffersOfSignals(signals));
        break;
      }
      case 'beats': {
        const signals = reader.loadSignals(signalIdsOf(request.signals));
        const beats = findBeats(signals, request.signals, request.format);
        post({ type: 'beats', beats }, buffersOfBeats(beats));
        break;
      }
      case 'clockDomains':
        clockDomains ??= new ClockDomains(waveform.hierarchy, (ids) => reader.loadSignals(ids));
        post({ type: 'clockDomains', ...clockDomains.answer(request.signalIds) });
        break;
    }
  });
}

main(parentPort!, workerData as WaveformWorkerData);
