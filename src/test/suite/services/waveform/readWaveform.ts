import * as fs from 'fs';
import * as path from 'path';
import { WaveformReader } from '../../../../services/waveform/WaveformReader';
import type { WaveSignalData } from '../../../../shared/messages/waveform';

const root = path.resolve(__dirname, '../../../../..');
export const wasm = fs.readFileSync(path.join(root, 'resources', 'waveform.wasm'));
export const fixture = (name: string) => path.join(root, 'src/test/fixtures/waveform', name);

/** Opens a file and loads every signal; `signal(path)` finds one by its dotted variable path. */
export function read(filePath: string) {
  const reader = new WaveformReader(wasm, filePath);
  const { timescale, endTime, hierarchy } = reader.open();
  const scopePath = (index: number): string => {
    if (index < 0) {
      return '';
    }
    const { name, parent } = hierarchy.scopes[index];
    return `${scopePath(parent)}${name}.`;
  };
  const vars = new Map(hierarchy.vars.map((v) => [`${scopePath(v.scope)}${v.name}`, v]));
  const signals = new Map(
    reader
      .loadSignals([...new Set(hierarchy.vars.map((v) => v.signalId))])
      .map((signal) => [signal.signalId, signal])
  );
  return {
    timescale,
    endTime,
    hierarchy,
    vars,
    signal: (name: string) => signals.get(vars.get(name)!.signalId)!,
  };
}

/** The times of all changes. */
export const times = (signal: WaveSignalData) => Array.from(signal.times);

/** One hex string per change of a two-state vector. */
export function hexValues(signal: WaveSignalData): string[] {
  if (signal.kind !== 'binary') {
    throw new Error(`expected binary, got ${signal.kind}`);
  }
  const step = Math.ceil(signal.width / 8);
  return times(signal).map((_, i) =>
    Buffer.from(signal.values.subarray(i * step, (i + 1) * step)).toString('hex')
  );
}

/** One string per change of a multi-state vector. */
export function logicValues(signal: WaveSignalData): string[] {
  if (signal.kind !== 'logic') {
    throw new Error(`expected logic, got ${signal.kind}`);
  }
  return times(signal).map((_, i) =>
    Buffer.from(signal.values.subarray(i * signal.width, (i + 1) * signal.width)).toString()
  );
}
