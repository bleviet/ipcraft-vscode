/** @jest-environment node */
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { WaveformReader } from '../../../../services/waveform/WaveformReader';
import type { WaveSignalData } from '../../../../shared/messages/waveform';
import { fixture, hexValues, logicValues, read, times, wasm } from './readWaveform';
import { removeWaveformFolder } from '../../../helpers/removeWaveformFolder';

describe('GHW files', () => {
  const nanoseconds = (signal: WaveSignalData) => times(signal).map((time) => time / 1e6);

  it('shows the right bits at ports connected to a part of a vector', () => {
    const { signal } = read(fixture('vhdl-ports.ghw'));
    const values = (name: string) => ({
      times: nanoseconds(signal(`ports.${name}`)),
      values: hexValues(signal(`ports.${name}`)),
    });

    expect(values('down')).toEqual({ times: [0, 10, 20], values: ['00', '01', '03'] });
    expect(values('down_bit0.b')).toEqual({ times: [0, 10], values: ['00', '01'] });
    expect(values('down_bit1.b')).toEqual({ times: [0, 20], values: ['00', '01'] });
    expect(values('down_bit3.b')).toEqual({ times: [0], values: ['00'] });
    expect(values('up_bit0.b')).toEqual({ times: [0, 10], values: ['00', '01'] });
    expect(values('up_bit3.b')).toEqual({ times: [0], values: ['00'] });
    expect(values('byte_low.v')).toEqual({ times: [0, 10], values: ['00', '05'] });
    expect(values('byte_high.v')).toEqual({ times: [0, 10, 30], values: ['00', '0a', '0e'] });
  });

  it('gives a port the signal id of the whole vector that it is connected to', () => {
    const { vars } = read(fixture('vhdl-ports.ghw'));
    expect(vars.get('ports.all_down.v')!.signalId).toBe(vars.get('ports.down')!.signalId);
  });

  it('reads a vector whose bits are declared before it, in another order', () => {
    const { signal } = read(fixture('vhdl-selected.ghw'));

    expect(hexValues(signal('ports.down_bit1.b'))).toEqual(['00', '01']);
    expect(nanoseconds(signal('ports.all_down.v'))).toEqual([0, 10, 20]);
    expect(hexValues(signal('ports.all_down.v'))).toEqual(['00', '01', '03']);
  });

  it('opens a run that failed at time 0 with its first values', () => {
    const { signal, endTime } = read(fixture('vhdl-stopped.ghw'));

    expect(endTime).toBe(0);
    expect(hexValues(signal('stopped.ready'))).toEqual(['01']);
    expect(hexValues(signal('stopped.count'))).toEqual(['0a']);
    expect(signal('stopped.level')).toMatchObject({
      times: Float64Array.of(0),
      values: Float64Array.of(0.5),
    });
  });

  const open = (filePath: string) => new WaveformReader(wasm, filePath).open();

  // `endTime` is in time steps: 10 ns in the first two.
  it.each([
    ['vhdl-time-ps.ghw', -12, 10_000],
    ['vhdl-time-ns.ghw', -9, 10],
    ['vhdl-types.ghw', -15, 26_000_000],
  ])('takes the length of a time step from the type time: %s', (name, exponent, endTime) => {
    const opened = open(fixture(name));
    expect(opened).toMatchObject({ timescale: { factor: 1, exponent }, endTime });
    expect(opened).not.toHaveProperty('isTimescaleAssumed');
  });

  it.each([
    ['no signal of the type time', 'vhdl-ports.ghw'],
    ['a type time of the design', 'vhdl-own-time.ghw'],
  ])('assumes 1 fs with %s', (_, name) => {
    expect(open(fixture(name))).toMatchObject({
      timescale: { factor: 1, exponent: -15 },
      isTimescaleAssumed: true,
    });
  });

  describe('with many VHDL types', () => {
    const wave = read(fixture('vhdl-types.ghw'));
    const names = (scope: string) =>
      [...wave.vars.keys()].filter((name) => name.startsWith(`types.${scope}.`));
    const hex = (name: string) => hexValues(wave.signal(`types.${name}`));

    it('nests arrays with several dimensions, the last index fastest', () => {
      expect(names('matrix')).toEqual([
        'types.matrix.[0].[2]',
        'types.matrix.[0].[1]',
        'types.matrix.[0].[0]',
        'types.matrix.[1].[2]',
        'types.matrix.[1].[1]',
        'types.matrix.[1].[0]',
      ]);
      expect(hex('matrix.[0].[0]')).toEqual(['03', '09']);
      expect(hex('matrix.[1].[2]')).toEqual(['03', '0c']);
      expect(hex('matrix.[1].[0]')).toEqual(['03']);
      // The last dimension of an array of bits is a vector.
      expect(wave.vars.get('types.cube.[1].[0]')).toMatchObject({ width: 3, range: '[0:2]' });
      expect(hex('cube.[1].[0]')).toEqual(['00', '01']);
      expect(hex('pages.[1].[2]')).toEqual(['00', '02']);
    });

    it('gives a part of an enumeration all literals', () => {
      const active = wave.vars.get('types.active')!;
      expect(active.enumId).toBe(wave.vars.get('types.state')!.enumId);
      expect(wave.hierarchy.enums[active.enumId!]).toEqual({
        name: 'state_t',
        labels: { '00': 'idle', '01': 'run', '10': 'done', '11': 'fail' },
      });
      expect(hex('active')).toEqual(['01', '02']);
      // A single literal has a value, too.
      const single = wave.vars.get('types.single')!;
      expect(wave.hierarchy.enums[single.enumId!].labels).toEqual({ '0': 'only' });
      expect(hex('single')).toEqual(['00']);
      expect(hex('each_state(2).here')).toEqual(['00', '01']);
      // A part of std_ulogic is still a bit.
      expect(wave.vars.get('types.clean')).not.toHaveProperty('enumId');
      expect(wave.vars.get('types.clean')!.width).toBe(1);
    });

    it('reads numbers of all sizes', () => {
      expect(hex('volt')).toEqual(['00001388', '000003e8']);
      expect(hex('t')).toEqual(['00000000002dc6c0', '000000012a05f200']);
      expect(hex('int')).toEqual(['fffffffb', '000186a0']);
      expect(hex('long')).toEqual(['ffffffffffffffff', '0000001000000000']);
      expect(wave.signal('types.level')).toMatchObject({ values: Float64Array.of(0.5, 4.5) });
    });

    it('reads records in arrays, with fields without bits', () => {
      expect(hex('frames.[0].grid.[1].[1]')).toEqual(['05', '00']);
      expect(hex('frames.[1].head.valid')).toEqual(['00', '01']);
      expect(hex('frames.[0].state')).toEqual(['01', '02']);
      expect(wave.vars.has('types.none')).toBe(false);
      expect(names('frames').some((name) => name.endsWith('none'))).toBe(false);
      expect(hex('queue.[1].data')).toEqual(['00', '05']);
    });

    it('reads subtypes of records, resolved ones too', () => {
      expect(hex('rename.data')).toEqual(['01', '08']);
      expect(hex('renames.[1].valid')).toEqual(['00', '01']);
      expect(wave.vars.get('types.again.data')).toMatchObject({ width: 2, range: '[1:0]' });
      expect(hex('again.data')).toEqual(['01', '02']);
      expect(hex('merged.data')).toEqual(['00', '01', '05']);
      expect(hex('merged.valid')).toEqual(['00', '01']);
    });

    it('keeps the bounds and indices of the design', () => {
      expect(wave.vars.get('types.below')!.range).toBe('[1:-2]');
      expect(wave.vars.get('types.one')!.range).toBe('[5]');
      expect(wave.vars.get('types.marks')!.range).toBe('[1:3]');
      expect(names('around')).toEqual(['[-1]', '[0]', '[1]'].map((i) => `types.around.${i}`));
      expect(logicValues(wave.signal('types.weak')).slice(0, 2)).toEqual([
        'ux01zwlh-',
        '-ux01zwlh',
      ]);
    });
  });

  // The same run in each format.
  it.each([
    ['vhdl-types.fst', 103],
    ['vhdl-types.vcd', 20],
  ])('has the values of %s', (name, count) => {
    const expected = comparable(read(fixture(name)));
    const actual = comparable(read(fixture('vhdl-types.ghw')));
    const common = [...actual.keys()].filter((key) => expected.has(key));

    expect(common).toHaveLength(count);
    for (const key of common) {
      expect([key, actual.get(key)]).toEqual([key, expected.get(key)]);
    }
  });

  describe('that are cut off', () => {
    let folder: string;
    beforeAll(() => {
      folder = fs.mkdtempSync(path.join(os.tmpdir(), 'waveform-ghw-'));
    });
    afterAll(() => {
      removeWaveformFolder(folder);
    });
    const file = fs.readFileSync(fixture('vhdl-ports.ghw'));
    const readUpTo = (end: number) => {
      const filePath = path.join(folder, 'cut.ghw');
      fs.writeFileSync(filePath, file.subarray(0, end));
      return read(filePath);
    };

    it('open up to the last whole time step', () => {
      // The last bytes of the section are the end of the step at 30 ns and a byte for no further
      // step. Without them this step is not whole.
      const end = file.indexOf('ECY\0');
      expect(readUpTo(end - 1).endTime).toBe(30e6);
      const wave = readUpTo(end - 2);
      expect(wave.endTime).toBe(20e6);
      expect(hexValues(wave.signal('ports.byte'))).toEqual(['00', 'a5']);
    });

    it.each([
      ['with the first values alone', 0],
      ['at the end of their section', 'ESN\0'.length],
      ['before the first time step', 'ESN\0CYC\0'.length],
    ])('open %s', (_, length) => {
      expect(readUpTo(file.indexOf('ESN\0') + length).endTime).toBe(0);
    });

    it('do not open without the first values', () => {
      expect(() => readUpTo(file.indexOf('ESN\0') - 1)).toThrow(
        'The file ends before the first values of its signals.'
      );
    });
  });
});

/**
 * Name with range -> the changes. Formats write the index of an element with or without brackets,
 * and an enumeration with different widths, so vectors of two states are numbers here.
 */
function comparable({ vars, signal }: ReturnType<typeof read>): Map<string, string[]> {
  const result = new Map<string, string[]>();
  for (const [name, { range }] of vars) {
    const data = signal(name);
    if (data.kind === 'event') {
      continue;
    }
    let values: string[];
    if (data.kind === 'binary') {
      values = hexValues(data).map((hex) => BigInt(`0x${hex}`).toString());
    } else if (data.kind === 'logic') {
      values = logicValues(data);
    } else {
      values = Array.from<number | string>(data.values).map(String);
    }
    const key = `${name.replace(/\[(-?\d+)\]/g, '$1')}${range ?? ''}`;
    result.set(
      key,
      times(data).map((time, i) => `${time}: ${values[i]}`)
    );
  }
  return result;
}
