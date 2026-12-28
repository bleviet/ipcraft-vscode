import * as fs from 'fs';
import * as zlib from 'zlib';
import type { WaveHierarchy, WaveSignalData, WaveTimescale } from '../../shared/messages/waveform';

export interface OpenedWaveform {
  timescale: WaveTimescale;
  isTimescaleAssumed?: true;
  endTime: number;
  hierarchy: WaveHierarchy;
}

/** The exports of resources/waveform.wasm, built from wasm/waveform/src/lib.rs. */
interface WaveformExports {
  memory: WebAssembly.Memory;
  open(fileSize: number): void;
  load(count: number): void;
}

/** In the order of `Kind` in host.rs. */
const SIGNAL_KINDS = ['binary', 'logic', 'real', 'string', 'event'] as const;

/** In the order of `Compression` in host.rs. */
const COMPRESSIONS = [zlib.inflateSync, zlib.gunzipSync] as const;

/**
 * Reads one waveform file with the WASM module. All calls block, so this runs in a worker thread.
 * The file stays open for `loadSignals` until the thread ends. After an error the reader is unusable.
 */
export class WaveformReader {
  private readonly file: number;
  private readonly fileSize: number;
  private readonly modifiedAt: number;
  private readonly wasm: WaveformExports;
  private bytesRead = 0;
  private readSinceLoad = false;
  private failure: string | undefined;
  private opened: OpenedWaveform | undefined;
  private requestedIds: number[] = [];
  private signals: WaveSignalData[] = [];

  constructor(
    wasmModule: BufferSource,
    filePath: string,
    private readonly onRead?: (bytesRead: number, totalBytes: number) => void
  ) {
    this.file = fs.openSync(filePath, 'r');
    const { size, mtimeMs } = fs.fstatSync(this.file);
    this.fileSize = size;
    this.modifiedAt = mtimeMs;
    const instance = new WebAssembly.Instance(new WebAssembly.Module(wasmModule), {
      host: {
        read: (offset: number, pointer: number, length: number) =>
          this.read(offset, pointer, length),
        decompress: (
          compression: number,
          input: number,
          inputLength: number,
          output: number,
          outputLength: number
        ) =>
          this.decompress(
            COMPRESSIONS[compression],
            this.bytes(input, inputLength),
            this.bytes(output, outputLength)
          ),
        failed: (pointer: number, length: number) => {
          this.failure = this.text(pointer, length);
        },
        opened: (pointer: number, length: number) => {
          this.opened = JSON.parse(this.text(pointer, length)) as OpenedWaveform;
        },
        requested_id: (index: number) => this.requestedIds[index],
        signal: (
          id: number,
          kind: number,
          width: number,
          times: number,
          changeCount: number,
          values: number,
          valueBytes: number
        ) => {
          this.signals.push(
            this.signalData(
              id,
              SIGNAL_KINDS[kind],
              width,
              this.floats(times, changeCount),
              values,
              valueBytes
            )
          );
        },
      },
    });
    this.wasm = instance.exports as unknown as WaveformExports;
  }

  open(): OpenedWaveform {
    this.run(() => this.wasm.open(this.fileSize));
    return this.opened!;
  }

  /** One entry per distinct id, in no particular order. */
  loadSignals(signalIds: number[]): WaveSignalData[] {
    this.requestedIds = signalIds;
    this.signals = [];
    this.readSinceLoad = false;
    try {
      this.run(() => this.wasm.load(signalIds.length));
    } finally {
      // Also after a failure, which a rewritten file may have caused.
      if (this.readSinceLoad) {
        this.checkUnchanged();
      }
    }
    const signals = this.signals;
    this.signals = [];
    return signals;
  }

  /**
   * FST values are read on demand: from a rewritten file they would not fit the times of `open`.
   * The values of VCD and GHW are in memory, so a load does not read the file.
   */
  private checkUnchanged(): void {
    const { size, mtimeMs } = fs.fstatSync(this.file);
    if (size !== this.fileSize || mtimeMs !== this.modifiedAt) {
      throw new Error('The file changed on disk. Reload it.');
    }
  }

  private run(call: () => void): void {
    try {
      call();
    } catch (error) {
      // A panic reports its message before it traps; running out of memory traps without one.
      if (error instanceof WebAssembly.RuntimeError) {
        throw new Error(
          this.failure ??
            `The waveform reader stopped (${error.message}). The file may be too large.`
        );
      }
      throw error;
    }
    if (this.failure !== undefined) {
      throw new Error(this.failure);
    }
  }

  private read(offset: number, pointer: number, length: number): number {
    this.readSinceLoad = true;
    const count = fs.readSync(this.file, this.bytes(pointer, length), 0, length >>> 0, offset);
    // Format detection reads the start of the file more than once.
    this.bytesRead = Math.min(this.bytesRead + count, this.fileSize);
    this.onRead?.(this.bytesRead, this.fileSize);
    return count;
  }

  /** Returns the bytes written, or -1 for damaged data and for data that does not fit. */
  private decompress(
    unpack: (typeof COMPRESSIONS)[number],
    input: Uint8Array,
    output: Uint8Array
  ): number {
    try {
      // One chunk for all: large data is not copied again, which takes its size in memory, and
      // small data does not reserve 16 KB. 64 is the least that zlib takes.
      const chunkSize = Math.max(output.length, 64);
      const data = unpack(input, { maxOutputLength: output.length, chunkSize });
      output.set(data);
      return data.length;
    } catch {
      return -1;
    }
  }

  private signalData(
    signalId: number,
    kind: (typeof SIGNAL_KINDS)[number],
    width: number,
    times: Float64Array,
    values: number,
    valueBytes: number
  ): WaveSignalData {
    switch (kind) {
      case 'binary':
      case 'logic':
        return { signalId, times, kind, width, values: this.bytes(values, valueBytes).slice() };
      case 'real':
        return {
          signalId,
          times,
          kind,
          values: new Float64Array(this.bytes(values, valueBytes).slice().buffer),
        };
      case 'string':
        return {
          signalId,
          times,
          kind,
          values: JSON.parse(this.text(values, valueBytes)) as string[],
        };
      case 'event':
        return { signalId, times, kind };
    }
  }

  private floats(pointer: number, count: number): Float64Array {
    return new Float64Array(this.wasm.memory.buffer, pointer >>> 0, count >>> 0).slice();
  }

  private text(pointer: number, length: number): string {
    return new TextDecoder().decode(this.bytes(pointer, length));
  }

  /**
   * A view into WASM memory, valid until the module allocates. `>>> 0`: WASM passes addresses
   * above 2 GB as negative numbers.
   */
  private bytes(pointer: number, length: number): Uint8Array {
    return new Uint8Array(this.wasm.memory.buffer, pointer >>> 0, length >>> 0);
  }
}
