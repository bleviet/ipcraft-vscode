/** @jest-environment node */
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { WaveformReader } from '../../../../services/waveform/WaveformReader';
import type { WaveSignalData } from '../../../../shared/messages/waveform';
import { fixture, hexValues, logicValues, read, times, wasm } from './readWaveform';
import { removeWaveformFolder } from '../../../helpers/removeWaveformFolder';

// How the files are made is in their sources: fst-arrays.c, fst-blocks.v, fst-values.vcd, fst-verilator.sv, and
// fst-vhdl.vhd. The others:
// - fst-unfinished.fst: `vvp` was killed in a simulation that had called `$dumpflush` twice.
// - fst-flushed.fst: an 8-bit counter in Verilator. The test bench calls `dump()` and `flush()` at
//   100 times, and the clock changes at every fifth.
// - fst-long-names.fst: 1,200 vectors with names of 3,600 letters in one VCD file, converted with
//   `vcd2fst`. It packs names of more than 4 MB twice.

/** All that the reader returns, by the names of the signals. */
function contents(filePath: string) {
  const { timescale, endTime, hierarchy, vars, signal } = read(filePath);
  const values = (name: string): Partial<WaveSignalData> => ({
    ...signal(name),
    signalId: undefined,
  });
  return {
    timescale,
    endTime,
    scopes: hierarchy.scopes,
    signals: [...vars].map(([name, { width, range }]) => [name, width, range, values(name)]),
  };
}

describe('WaveformReader with FST files', () => {
  let folder: string;
  beforeAll(() => {
    folder = fs.mkdtempSync(path.join(os.tmpdir(), 'waveform-reader-fst-'));
  });
  afterAll(() => {
    removeWaveformFolder(folder);
  });
  const write = (content: Uint8Array) => {
    const filePath = path.join(folder, 'test.fst');
    fs.writeFileSync(filePath, content);
    return filePath;
  };
  const readChanged = (name: string, change: (bytes: Buffer) => void) => {
    const bytes = fs.readFileSync(fixture(name));
    change(bytes);
    return read(write(bytes));
  };

  it.each([
    ['several blocks', 'fst-blocks.fst'],
    ['zlib', 'fst-blocks-zlib.fst'],
    ['FastLZ', 'fst-blocks-fastlz.fst'],
    ['LZ4, and packed as a whole', 'fst-blocks-whole.fst'],
  ])('reads the same from a file with %s as from its VCD file', (_packing, name) => {
    expect(contents(fixture(name))).toEqual(contents(fixture('fst-blocks.vcd')));
  });

  it('reads the changes of all blocks, and the time without dumping as x', () => {
    const { signal, endTime } = read(fixture('fst-blocks.fst'));
    const byTime = (name: string) => {
      const { times: at, ...rest } = signal(name);
      const values = rest.kind === 'logic' ? logicValues(signal(name)) : [];
      return values.map((value, i) => `${at[i]} ${value}`);
    };

    expect(endTime).toBe(300);
    expect(byTime('fst_blocks.idle')).toEqual(['0 1', '120 0', '180 x', '200 0']);
    expect(byTime('fst_blocks.late')).toEqual([
      '0 xxxxxxxx',
      '120 10100101',
      '180 xxxxxxxx',
      '200 10100101',
    ]);
    expect(times(signal('fst_blocks.count')).slice(-3)).toEqual([275, 285, 295]);
    // A parameter: its only value is written before the first time.
    expect(hexValues(signal('fst_blocks.u.WIDTH'))).toEqual(['00000005']);
  });

  it('loads signals one by one like all together', () => {
    const name = fixture('fst-blocks.fst');
    const reader = new WaveformReader(wasm, name);
    const ids = [...new Set(reader.open().hierarchy.vars.map((v) => v.signalId))];
    const together = new Map(reader.loadSignals(ids).map((signal) => [signal.signalId, signal]));

    const alone = new WaveformReader(wasm, name);
    alone.open();
    for (const id of [...ids].reverse()) {
      expect(alone.loadSignals([id])).toEqual([together.get(id)]);
    }
  });

  it('joins a vector that is declared bit by bit, also if its bits start late', () => {
    const { vars, signal } = read(fixture('fst-values.fst'));

    expect(vars.get('top.split')).toMatchObject({ width: 2, range: '[1:0]' });
    expect(times(signal('top.split'))).toEqual([1, 2, 3]);
    // Bit 1 is the one of `!`.
    expect(hexValues(signal('top.split'))).toEqual(['00', '03', '01']);
  });

  it('names an array once whose elements repeat the name of its scope', () => {
    const { hierarchy, vars, signal } = read(fixture('fst-arrays.fst'));

    expect([...vars].map(([name, { range }]) => name + (range ?? ''))).toEqual([
      'top.clk',
      'top.bits[2:1]',
      'top.words.[-1][7:0]',
      'top.words.[0][7:0]',
      'top.flags.[4][2:1]',
      'top.flags.[3][2:1]',
      'top.items.[0].valid',
      'top.items.[0].data.[0][3:0]',
      'top.items.[1].valid',
      // Modules, not scopes of arrays.
      'top.only.only.[0][7:0]',
      'top.only.only.[1][7:0]',
      'top.count.count[3:0]',
    ]);
    const scopes = [
      'top',
      'words',
      'flags',
      'items',
      '[0]',
      'data',
      '[1]',
      'only',
      'only',
      'count',
    ];
    expect(hierarchy.scopes.map(({ name }) => name)).toEqual(scopes);
    expect(hexValues(signal('top.bits'))).toEqual(['02', '00']);
    expect(hexValues(signal('top.words.[-1]'))).toEqual(['01']);
  });

  it('reads all states, texts, reals and events', () => {
    const { timescale, signal } = read(fixture('fst-values.fst'));

    expect(timescale).toEqual({ factor: 10, exponent: -6 });
    expect(logicValues(signal('top.states'))).toEqual(['01xzhuwl-', '000000000']);
    expect(signal('top.text')).toMatchObject({
      kind: 'string',
      times: Float64Array.of(0, 1, 3),
      values: ['idle', 'µs→', ''],
    });
    expect(signal('top.number')).toMatchObject({
      kind: 'real',
      times: Float64Array.of(0, 2),
      values: Float64Array.of(0.1, -1e300),
    });
    expect(signal('top.fired')).toMatchObject({ kind: 'event', times: Float64Array.of(2, 3) });
    expect(signal('top.silent')).toMatchObject({ kind: 'event', times: new Float64Array(0) });
    expect(signal('top.unset')).toMatchObject({ width: 4, times: new Float64Array(0) });
  });

  it('reads reals of a machine with the other byte order', () => {
    // `e` in the header gives the order. Swapped back, the numbers are other ones.
    const { signal } = readChanged('fst-blocks-zlib.fst', (bytes) => {
      bytes.subarray(25, 33).reverse();
    });
    const { values } = signal('fst_blocks.level') as { values: Float64Array };
    const swapped = Buffer.alloc(8);
    swapped.writeDoubleBE(values[1]);
    expect(swapped.readDoubleLE()).toBe(0.25);
  });

  it('reads the enumerations, structs, arrays and wide vectors of Verilator', () => {
    const { hierarchy, vars, signal } = read(fixture('fst-verilator.fst'));

    expect(hierarchy.enums).toEqual([
      { name: 'colors::color_t', labels: { '00': 'RED', '01': 'GREEN', '10': 'BLUE' } },
    ]);
    expect(vars.get('fst_verilator.color')).toMatchObject({ enumId: 0, width: 2, range: '[1:0]' });
    expect(hexValues(signal('fst_verilator.color'))).toEqual(['00', '01', '02', '00', '01']);
    expect(vars.get('fst_verilator.pixel.color')).toMatchObject({ enumId: 0 });
    expect(vars.get('fst_verilator.pixel.level')).not.toHaveProperty('enumId');
    expect(hexValues(signal('fst_verilator.pixel.level'))).toEqual(['00', '01', '02', '03']);
    expect(hexValues(signal('fst_verilator.bytes.[1]'))).toEqual(['00', '11', '13']);
    expect(hexValues(signal('fst_verilator.wide'))).toEqual([
      '00000000000000000000000001',
      '00000000000000010000000000',
      '00000100000000000000000000',
      '00000000000000000000100000',
      '00000000001000000000000000',
    ]);
  });

  it('reads the enumerations and records of GHDL', () => {
    const { timescale, hierarchy, vars, signal } = read(fixture('fst-vhdl.fst'));

    expect(timescale).toEqual({ factor: 1, exponent: -15 });
    expect(hierarchy.scopes.map(({ name, parent }) => `${parent} ${name}`)).toEqual([
      '-1 fst_vhdl',
      '0 request',
      '1 tag',
      '0 name',
      '0 lanes(0)',
      '0 lanes(1)',
    ]);
    expect(hierarchy.enums).toEqual([
      { name: 'state_t', labels: { '00000000': 'idle', '00000001': 'busy', '00000010': 'failed' } },
    ]);
    expect(vars.get('fst_vhdl.request.tag.state')).toMatchObject({ enumId: 0, width: 8 });
    expect(hexValues(signal('fst_vhdl.request.tag.state'))).toEqual(['00', '01', '02']);
    expect(logicValues(signal('fst_vhdl.request.tag.valid'))).toEqual(['u', '1']);
    expect(logicValues(signal('fst_vhdl.request.address'))).toEqual([
      '00001111',
      '10100101',
      'zz-w01hl',
    ]);
    expect(hexValues(signal('fst_vhdl.lanes(1).lane'))).toEqual(['00000001', '00000007']);
  });

  it('reads names that are packed twice', () => {
    const { hierarchy } = read(fixture('fst-long-names.fst'));

    expect(hierarchy.vars).toHaveLength(1200);
    expect(hierarchy.vars[7]).toMatchObject({ width: 4, range: '[3:0]' });
    expect(hierarchy.vars[7].name).toMatch(/^n{3600}7$/);
  });

  it('says that the simulation still runs', () => {
    expect(() => read(fixture('fst-unfinished.fst'))).toThrow(
      'The simulation has not finished writing this file: the names of the signals are missing. ' +
        'The simulator adds them when it ends.'
    );
  });

  it('does not show the wrong times of a file that was flushed while nothing changed', () => {
    expect(() => read(fixture('fst-flushed.fst'))).toThrow(
      'This can happen when a simulator flushes an FST file while no signal changes.'
    );
  });

  describe('with a damaged file', () => {
    /** The last block of fst-blocks.fst: kind, length, unpacked length, and the packed names. */
    const NAMES = 1628;

    it('reports names that cannot be unpacked', () => {
      expect(() =>
        readChanged('fst-blocks.fst', (bytes) => bytes.fill(0xff, NAMES + 40, NAMES + 50))
      ).toThrow(/^The file is damaged: .*\.$/);
    });

    it('reports a length that is not the one of the unpacked data', () => {
      for (const length of [201, 203, 2 ** 40]) {
        expect(() =>
          readChanged('fst-blocks.fst', (bytes) =>
            bytes.writeBigUInt64BE(BigInt(length), NAMES + 9)
          )
        ).toThrow(/^The file is damaged: .*\.$/);
      }
    });

    it('opens or gives a reason, wherever the file is cut or changed', () => {
      const whole = fs.readFileSync(fixture('fst-blocks.fst'));
      const reasons = new Set<string>();
      const open = (bytes: Uint8Array) => {
        try {
          read(write(bytes));
        } catch (error) {
          reasons.add((error as Error).message);
        }
      };
      // From the end of the header: before it, the file may look like another type.
      for (let at = 330; at < whole.length; at += 41) {
        open(whole.subarray(0, at));
        const changed = Buffer.from(whole);
        changed[at] ^= 0xff;
        open(changed);
      }
      expect(reasons.size).toBeGreaterThan(3);
      for (const reason of reasons) {
        expect(reason).toMatch(/^The file is (incomplete|damaged): [^/]*\.$/);
      }
    });
  });
});
