/**
 * @jest-environment node
 *
 * A reload with the real reader and real files; only the worker thread is left out.
 */
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { WaveformReader } from '../../../../services/waveform/WaveformReader';
import type { WaveformToWebviewMessage } from '../../../../shared/messages/waveform';
import { openPanel } from './openPanel';
import { removeWaveformFolder } from '../../../helpers/removeWaveformFolder';

const ROOT = path.resolve(__dirname, '../../../../..');
const FIXTURES = path.join(ROOT, 'src/test/fixtures/waveform');
const mockWasm = fs.readFileSync(path.join(ROOT, 'resources/waveform.wasm'));
const mockReader = WaveformReader;

jest.mock('../../../../services/waveform/WaveformSession', () => ({
  WaveformSession: class {
    private reader: WaveformReader | undefined;
    constructor(private readonly options: { filePath: string }) {}
    async open() {
      await Promise.resolve();
      this.reader = new mockReader(mockWasm, this.options.filePath);
      return this.reader.open();
    }
    async loadSignals(signalIds: number[]) {
      await Promise.resolve();
      return this.reader!.loadSignals(signalIds);
    }
    dispose() {
      this.reader = undefined;
    }
  },
}));

describe('reload of an FST file', () => {
  let folder: string;
  beforeEach(() => {
    folder = fs.mkdtempSync(path.join(os.tmpdir(), 'waveform-panel-'));
  });
  afterEach(() => {
    removeWaveformFolder(folder);
  });

  it('shows the values of the new run', async () => {
    const file = path.join(folder, 'run.fst');
    const write = (fixture: string, seconds: number) => {
      fs.writeFileSync(file, fs.readFileSync(path.join(FIXTURES, fixture)));
      fs.utimesSync(file, seconds, seconds);
    };
    write('verilog.fst', 1_000_000_000);
    const { panel, send, take } = openPanel(file);

    const next = async (): Promise<WaveformToWebviewMessage> => {
      for (;;) {
        const [message] = take();
        if (message) {
          return message;
        }
        await new Promise((resolve) => setTimeout(resolve, 5));
      }
    };
    /** Opens with the message and returns the request for `tb.bus` of that run. */
    const open = async (type: 'ready' | 'reload') => {
      send({ type });
      const message = await next();
      if (message.type !== 'opened') {
        throw new Error(`got ${JSON.stringify(message)}`);
      }
      const bus = message.hierarchy.vars.find(({ name }) => name === 'bus')!;
      return { type: 'loadSignals', run: message.run, signalIds: [bus.signalId] } as const;
    };
    const valuesIn = (fixture: string, signalIds: readonly number[]) => {
      const reader = new WaveformReader(mockWasm, path.join(FIXTURES, fixture));
      reader.open();
      return { type: 'signals', signals: reader.loadSignals([...signalIds]) };
    };

    const first = await open('ready');
    write('verilog-rerun.fst', 1_000_000_002);
    send({ ...first, signalIds: [...first.signalIds] });
    expect(await next()).toEqual({ type: 'fileChanged', canLoad: false });

    const second = await open('reload');
    expect(second.run).not.toBe(first.run);
    send({ ...second, signalIds: [...second.signalIds] });
    const reloaded = await next();
    expect(reloaded).toEqual(valuesIn('verilog-rerun.fst', second.signalIds));
    expect(reloaded).not.toEqual(valuesIn('verilog.fst', first.signalIds));

    fs.truncateSync(file);
    send({ type: 'reload' });
    expect(await next()).toEqual({
      type: 'reloadFailed',
      message: 'The file is empty. The simulation has not written anything yet.',
    });
    panel.dispose();
  });
});
