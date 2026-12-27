/** @jest-environment node */
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { WaveformReader } from '../../../../services/waveform/WaveformReader';
import type { WaveSignalData } from '../../../../shared/messages/waveform';

const root = path.resolve(__dirname, '../../../../..');
const wasm = fs.readFileSync(path.join(root, 'resources', 'waveform.wasm'));
const fixture = (name: string) => path.join(root, 'src/test/fixtures/waveform', name);

/** Opens a file and loads every signal; `signal(path)` finds one by its dotted variable path. */
function read(filePath: string) {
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

const times = (signal: WaveSignalData) => Array.from(signal.times);

/** One hex string per change of a two-state vector. */
function hexValues(signal: WaveSignalData): string[] {
  if (signal.kind !== 'binary') {
    throw new Error(`expected binary, got ${signal.kind}`);
  }
  const step = Math.ceil(signal.width / 8);
  return times(signal).map((_, i) =>
    Buffer.from(signal.values.subarray(i * step, (i + 1) * step)).toString('hex')
  );
}

/** One string per change of a multi-state vector. */
function logicValues(signal: WaveSignalData): string[] {
  if (signal.kind !== 'logic') {
    throw new Error(`expected logic, got ${signal.kind}`);
  }
  return times(signal).map((_, i) =>
    Buffer.from(signal.values.subarray(i * signal.width, (i + 1) * signal.width)).toString()
  );
}

describe('WaveformReader', () => {
  let folder: string;
  beforeAll(() => {
    folder = fs.mkdtempSync(path.join(os.tmpdir(), 'waveform-reader-'));
  });
  afterAll(() => {
    fs.rmSync(folder, { recursive: true, force: true });
  });
  const write = (name: string, content: string | Uint8Array) => {
    const filePath = path.join(folder, name);
    fs.writeFileSync(filePath, content);
    return filePath;
  };

  // verilog.fst is converted from verilog.vcd.
  describe.each(['verilog.vcd', 'verilog.fst'])('%s', (name) => {
    let wave: ReturnType<typeof read>;
    beforeAll(() => {
      wave = read(fixture(name));
    });

    it('describes the file', () => {
      expect(wave.timescale).toEqual({ factor: 100, exponent: -12 });
      expect(wave.endTime).toBe(500);
      expect(wave.hierarchy.scopes).toEqual([
        { name: 'tb', parent: -1 },
        { name: 'dut', parent: 0 },
      ]);
      expect(wave.hierarchy.enums).toEqual([]);
      expect(wave.vars.get('tb.count')).toEqual({
        name: 'count',
        scope: 0,
        signalId: expect.any(Number) as number,
        width: 8,
        range: '[7:0]',
      });
      expect(wave.vars.get('tb.clk')).not.toHaveProperty('range');
    });

    it('gives aliases one signal id', () => {
      expect(wave.vars.get('tb.dut.clk')!.signalId).toBe(wave.vars.get('tb.clk')!.signalId);
      expect(wave.vars.get('tb.dut.clk')!.signalId).not.toBe(wave.vars.get('tb.enable')!.signalId);
    });

    it('reads scalars and vectors of two states as bytes', () => {
      expect(times(wave.signal('tb.clk')).slice(0, 4)).toEqual([0, 50, 100, 150]);
      expect(hexValues(wave.signal('tb.clk')).slice(0, 4)).toEqual(['00', '01', '00', '01']);
      expect(times(wave.signal('tb.count'))).toEqual([0, 150, 250, 350, 450]);
      expect(hexValues(wave.signal('tb.count'))).toEqual(['00', '01', '02', '03', '04']);
      expect(hexValues(wave.signal('tb.wide')).at(-1)).toBe('00000000000000001f');
    });

    it('reads values of more than two states as characters', () => {
      expect(logicValues(wave.signal('tb.enable'))).toEqual(['x', '1']);
      expect(logicValues(wave.signal('tb.bus'))).toEqual(['0101', '1zx0', '0101', '1zx0', '0101']);
    });

    it('reads reals and events', () => {
      const level = wave.signal('tb.level');
      expect(times(level)).toEqual([0, 220]);
      expect(level.kind === 'real' && Array.from(level.values)).toEqual([0.5, -1.25]);
      expect(wave.signal('tb.strobe')).toMatchObject({ kind: 'event' });
      expect(times(wave.signal('tb.strobe'))).toEqual(expect.arrayContaining([220, 420]));
      expect(wave.vars.get('tb.level')!.width).toBe(0);
      expect(wave.vars.get('tb.strobe')!.width).toBe(0);
    });
  });

  it('reads VHDL types of a GHW file', () => {
    const wave = read(fixture('vhdl.ghw'));

    expect(wave.timescale).toEqual({ factor: 1, exponent: -15 });
    expect(wave.endTime).toBe(50_000_000);
    const state = wave.vars.get('tb.u_stage.state')!;
    expect(wave.hierarchy.enums).toEqual([
      { name: 'state_t', labels: { '00': 'idle', '01': 'run', '10': 'done' } },
    ]);
    expect(state).toMatchObject({ enumId: 0, width: 2 });
    expect(hexValues(wave.signal('tb.u_stage.state'))).toEqual(['00', '01', '02', '00']);
    expect(logicValues(wave.signal('tb.undef'))).toEqual(['uuuu', '1zlh']);
    expect(wave.vars.get('tb.data')!.range).toBe('[0:9]');
    expect(hexValues(wave.signal('tb.data'))).toEqual(['0000', '0201']);
    expect(hexValues(wave.signal('tb.flags'))).toEqual(['05']);
    const level = wave.signal('tb.level');
    expect(level.kind === 'real' && Array.from(level.values)).toEqual([0.5, -2.5]);
    expect(wave.vars.get('tb.u_stage.clk')!.signalId).toBe(wave.vars.get('tb.clk')!.signalId);
  });

  it('reads strings, signals without changes, and files without a timescale', () => {
    const wave = read(fixture('edge-cases.vcd'));

    expect(wave.timescale).toEqual({ factor: 1, exponent: -9 });
    expect(wave.signal('top.message')).toEqual({
      signalId: wave.vars.get('top.message')!.signalId,
      kind: 'string',
      times: Float64Array.of(0, 7),
      values: ['hello', 'world'],
    });
    expect(wave.signal('top.silent')).toMatchObject({
      kind: 'binary',
      width: 4,
      times: new Float64Array(0),
      values: new Uint8Array(0),
    });
    expect(wave.signal('top.silent_real')).toMatchObject({
      kind: 'real',
      values: new Float64Array(0),
    });
    expect(wave.vars.get('top.bits')!.range).toBe('[2]');
    expect(wave.vars.get('outside')!.scope).toBe(-1);
    expect(times(wave.signal('top.glitch'))).toEqual([0, 7]);
  });

  it('keeps the last value of each time, and only when it differs from the one before', () => {
    const { signal } = read(fixture('delta-cycles.vcd'));

    // 0 -> 1 -> 0 at 5 and 1 -> 0 -> 1 at 9 leave no trace.
    expect(times(signal('top.glitch'))).toEqual([0, 7]);
    expect(hexValues(signal('top.glitch'))).toEqual(['00', '01']);
    expect(times(signal('top.bus'))).toEqual([0, 5, 9]);
    expect(hexValues(signal('top.bus'))).toEqual(['00', '03', '01']);
    // Its x and z are all replaced within their time step, so two states remain.
    expect(times(signal('top.settles'))).toEqual([0, 5]);
    expect(hexValues(signal('top.settles'))).toEqual(['00', '05']);
    expect(times(signal('top.multi'))).toEqual([0, 5]);
    expect(logicValues(signal('top.multi'))).toEqual(['0', 'x']);
    expect(signal('top.level')).toMatchObject({
      times: Float64Array.of(0, 7),
      values: Float64Array.of(1, 3),
    });
    expect(signal('top.message')).toMatchObject({
      times: Float64Array.of(0, 7),
      values: ['idle', 'done'],
    });
    expect(times(signal('top.strobe'))).toEqual([5, 7]);
  });

  it('reads a VCD file cut between two changes up to the cut', () => {
    const text = fs.readFileSync(fixture('verilog.vcd'), 'utf8');
    const wave = read(write('cut-body.vcd', text.slice(0, text.indexOf('#300\n'))));

    expect(wave.endTime).toBe(250);
    expect(hexValues(wave.signal('tb.count'))).toEqual(['00', '01', '02']);
  });

  it('returns arrays that own exactly their data', () => {
    const { signal } = read(fixture('verilog.vcd'));
    const count = signal('tb.count');
    expect(count.times.buffer.byteLength).toBe(count.times.byteLength);
    expect(count.kind === 'binary' && count.values.buffer.byteLength).toBe(5);
  });

  it('loads a signal again after it was loaded once', () => {
    const reader = new WaveformReader(wasm, fixture('verilog.vcd'));
    const { signalId } = reader.open().hierarchy.vars[1];
    const [first] = reader.loadSignals([signalId]);
    expect(reader.loadSignals([signalId])).toEqual([first]);
    expect(reader.loadSignals([])).toEqual([]);
  });

  describe('when the file changes on disk after opening', () => {
    const message = 'The file changed on disk. Reload it.';
    // Explicit times: a quick rewrite may leave the modification time as it was.
    const openedAt = new Date(1_000_000_000_000);
    const rewrittenAt = new Date(1_000_000_002_000);

    /** Opens a copy of verilog.fst; `load` reads `tb.bus`. */
    function openCopy(onRead?: () => void) {
      const filePath = write('run.fst', fs.readFileSync(fixture('verilog.fst')));
      fs.utimesSync(filePath, openedAt, openedAt);
      const reader = new WaveformReader(wasm, filePath, onRead);
      const bus = reader.open().hierarchy.vars.find((v) => v.name === 'bus')!;
      return { filePath, load: () => reader.loadSignals([bus.signalId]) };
    }

    it('rejects values of another run written over it', () => {
      const { filePath, load } = openCopy();
      // verilog.vcd with other values of `bus`, converted to FST.
      fs.writeFileSync(filePath, fs.readFileSync(fixture('verilog-rerun.fst')));
      fs.utimesSync(filePath, rewrittenAt, rewrittenAt);
      expect(load).toThrow(message);
    });

    it('notices a new size when the modification time is the same', () => {
      const { filePath, load } = openCopy();
      fs.appendFileSync(filePath, 'more');
      fs.utimesSync(filePath, openedAt, openedAt);
      expect(load).toThrow(message);
    });

    it('notices a change while it loads', () => {
      let onRead = (): void => undefined;
      const { filePath, load } = openCopy(() => onRead());
      onRead = () => fs.utimesSync(filePath, rewrittenAt, rewrittenAt);
      expect(load).toThrow(message);
    });

    it.each(['verilog.vcd', 'vhdl.ghw'])('still loads signals of %s, held in memory', (name) => {
      const filePath = write(name, fs.readFileSync(fixture(name)));
      const reader = new WaveformReader(wasm, filePath);
      const { signalId } = reader.open().hierarchy.vars[0];
      const expected = new WaveformReader(wasm, fixture(name));
      expected.open();
      fs.writeFileSync(filePath, 'a new run');
      expect(reader.loadSignals([signalId])).toEqual(expected.loadSignals([signalId]));
    });
  });

  it('reports the bytes read, up to the file size', () => {
    const onRead = jest.fn();
    const filePath = fixture('verilog.vcd');
    new WaveformReader(wasm, filePath, onRead).open();
    const size = fs.statSync(filePath).size;
    expect(onRead).toHaveBeenLastCalledWith(size, size);
  });

  it('rejects an unknown signal id', () => {
    const reader = new WaveformReader(wasm, fixture('verilog.vcd'));
    reader.open();
    expect(() => reader.loadSignals([999])).toThrow('The file has no signal 999.');
  });

  it.each([
    ['another file type', () => fixture('vhdl.vhd'), 'unknown file format'],
    ['an empty file', () => write('empty.vcd', ''), 'unknown file format'],
    [
      'a truncated VCD file',
      () => write('cut.vcd', fs.readFileSync(fixture('verilog.vcd')).subarray(0, 330)),
      'failed to load Vcd',
    ],
    [
      'a VCD file cut inside a change',
      () => {
        const text = fs.readFileSync(fixture('verilog.vcd'), 'utf8');
        return write('cut-change.vcd', text.slice(0, text.indexOf('b1zx0 #') + 'b1zx0 '.length));
      },
      'expected an id for a value change',
    ],
    [
      'a truncated FST file',
      () => write('cut.fst', fs.readFileSync(fixture('verilog.fst')).subarray(0, 600)),
      'failed to load Fst',
    ],
    [
      'a truncated GHW file',
      () => write('cut.ghw', fs.readFileSync(fixture('vhdl.ghw')).subarray(0, 400)),
      'failed to load Ghw',
    ],
    ['times above 2^53', () => write('late.vcd', vcdEndingAt('9007199254740993')), 'above 2^53'],
    ['a missing file', () => path.join(folder, 'gone.vcd'), 'ENOENT'],
  ])('fails to open %s', (_name, filePath, message) => {
    expect(() => new WaveformReader(wasm, filePath()).open()).toThrow(message);
  });

  it('reads times up to 2^53', () => {
    expect(read(write('limit.vcd', vcdEndingAt('9007199254740992'))).endTime).toBe(2 ** 53);
  });

  it('reports the message of a panic inside the module', () => {
    // wellen panics on a value change for an identifier without a declaration.
    const broken = write('undeclared.vcd', vcdEndingAt('5').replace('#5\n1!', '#5\n1~~~~'));
    expect(() => new WaveformReader(wasm, broken).open()).toThrow(/wellen/);
  });
});

function vcdEndingAt(time: string): string {
  return `$timescale 1 ns $end\n$var wire 1 ! a $end\n$enddefinitions $end\n#0\n0!\n#${time}\n1!\n`;
}
