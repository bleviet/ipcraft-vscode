import * as fs from 'fs';
import * as path from 'path';
import {
  assignmentFor,
  assignmentsOf,
  misfitOf,
  streamFilter,
} from '../../../../services/packetFormat/streamFormats';
import type { WaveStream } from '../../../../shared/messages/waveform';
import { normalizePath, type ResolvedFormat } from '../../../../shared/packetFormat';
import { builtinBusLibrary } from '../../../helpers/busLibrary';

const library = builtinBusLibrary();

const stream = (overrides: Partial<WaveStream> = {}): WaveStream => ({
  scope: 'tb.u_dut',
  prefix: 'axis',
  bus: 'axi_stream',
  dataWidth: 64,
  ...overrides,
});

function ipCore(
  name: string,
  { ref = 'x.pkt.yml#a', type = 'ipcraft:busif:axi_stream:1.0', extra = '', prefix = 'axis_' } = {}
): string {
  return `vlnv: { vendor: v, library: l, name: ${name}, version: 1.0.0 }
parameters:
  - { name: WIDTH, value: 64, dataType: integer }
busInterfaces:
  - name: other
    type: ${type}
    mode: master
  - name: bus
    type: ${type}
    mode: ${type.includes('avalon') ? 'source' : 'master'}
    physicalPrefix: ${prefix}
    packetFormatRef: ${ref}
    ${extra}
`;
}
const WIDE = 'portWidthOverrides: { TDATA: 64 }';

describe('assignmentsOf', () => {
  it('lists the streaming interfaces that name a format', () => {
    const text = ipCore('dut', { ref: '../fmt/x.pkt.yml#a', prefix: 'S_AXIS_', extra: WIDE });
    expect(assignmentsOf(text, '/ws/ip/dut.ip.yml', library)).toEqual([
      {
        file: '/ws/fmt/x.pkt.yml',
        name: 'a',
        ipFile: '/ws/ip/dut.ip.yml',
        ipName: 'dut',
        prefix: 's_axis',
        busVlnv: 'ipcraft:busif:axi_stream:1.0',
        dataWidth: 64,
      },
    ]);
  });

  it('computes the width from the parameters', () => {
    const text = ipCore('dut', { extra: 'portWidthOverrides: { TDATA: WIDTH }' });
    expect(assignmentsOf(text, '/dut.ip.yml', library)[0].dataWidth).toBe(64);
  });

  it('has one entry per interface of an array', () => {
    const text = ipCore('dut', { extra: 'array: { count: 2 }' });
    expect(assignmentsOf(text, '/dut.ip.yml', library).map((a) => a.prefix)).toEqual([
      'axis_0',
      'axis_1',
    ]);
  });

  it.each([
    ['another kind of bus', ipCore('dut', { type: 'ipcraft:busif:axi4_lite:1.0' })],
    ['an unknown bus', ipCore('dut', { type: 'a:b:c:1' })],
    ['a malformed reference', ipCore('dut', { ref: 'x.pkt.yml' })],
    ['an empty file', ''],
  ])('names nothing for %s', (_name, text) => {
    expect(assignmentsOf(text, '/dut.ip.yml', library)).toEqual([]);
  });

  it('throws for text that is no YAML', () => {
    expect(() => assignmentsOf('a: [', '/dut.ip.yml', library)).toThrow();
  });
});

describe('assignmentFor', () => {
  const from = (name: string, options?: Parameters<typeof ipCore>[1]) =>
    assignmentsOf(ipCore(name, { extra: WIDE, ...options }), `/ws/${name}.ip.yml`, library);

  it('takes the format of a matching interface', () => {
    expect(assignmentFor(stream(), from('any'), library)).toMatchObject({ name: 'a' });
    expect(assignmentFor(stream({ prefix: 'AXIS' }), from('any'), library)).toBeDefined();
  });

  it.each([
    ['prefix', { prefix: 'm_axis' }],
    ['data width', { dataWidth: 32 }],
    ['bus', { bus: 'avalon_st' as const }],
  ])('takes none when the %s differs', (_name, overrides) => {
    expect(assignmentFor(stream(overrides), from('any'), library)).toBeUndefined();
  });

  it('finds the format of the example waveform', () => {
    const folder = path.resolve(__dirname, '../../../../../examples/waveforms');
    const ipFile = path.join(folder, 'axi4_stream.ip.yml');
    const assignments = assignmentsOf(fs.readFileSync(ipFile, 'utf8'), ipFile, library);
    const example = stream({ scope: 'bus_protocols.u_video.u_axi4_stream' });
    expect(assignmentFor(example, assignments, library)).toMatchObject({
      file: normalizePath(path.join(folder, 'streams.pkt.yml')),
      name: 'sample_block',
    });
  });

  it('matches an interface without a prefix', () => {
    const assignments = from('any', { prefix: "''" });
    expect(assignmentFor(stream({ prefix: '' }), assignments, library)).toBeDefined();
    expect(assignmentFor(stream(), assignments, library)).toBeUndefined();
  });

  it('takes one that several files agree on', () => {
    expect(assignmentFor(stream(), [...from('one'), ...from('two')], library)).toMatchObject({
      ipName: 'one',
    });
  });

  it('settles a conflict by the IP name in the instance name, else takes none', () => {
    const both = [...from('filter'), ...from('Mixer', { ref: 'x.pkt.yml#b' })];
    expect(assignmentFor(stream(), both, library)).toBeUndefined();
    expect(assignmentFor(stream({ scope: 'tb.u_mixer0' }), both, library)?.name).toBe('b');
    expect(assignmentFor(stream({ scope: 'tb.filter.u_dut' }), both, library)).toBeUndefined();
    expect(assignmentFor(stream({ scope: 'filter_mixer' }), both, library)?.name).toBe('a');
  });

  it('prefers the longest IP name in the instance name', () => {
    const both = [...from('event'), ...from('event_router', { ref: 'x.pkt.yml#b' })];
    expect(assignmentFor(stream({ scope: 'tb.u_event_router' }), both, library)?.name).toBe('b');
    expect(assignmentFor(stream({ scope: 'tb.u_event' }), both, library)?.name).toBe('a');
    const tie = [...both, ...from('event_router', { ref: 'x.pkt.yml#c' })];
    expect(assignmentFor(stream({ scope: 'tb.u_event_router' }), tie, library)).toBeUndefined();
  });

  it('reads an IP name that is a number in YAML', () => {
    const both = [...from('2024'), ...from('other', { ref: 'x.pkt.yml#b' })];
    expect(assignmentFor(stream({ scope: 'tb.u_2024' }), both, library)?.name).toBe('a');
  });
});

describe('misfitOf', () => {
  const format = (dataWidth: number, busTypes: string[]) =>
    ({ name: 'f', dataWidth, busTypes }) as ResolvedFormat;

  it('accepts all names of the bus, and formats for any bus', () => {
    expect(streamFilter(stream(), library).busTypeNames).toContain('axi_stream');
    expect(misfitOf(format(64, ['AXI_STREAM']), stream(), library)).toBeUndefined();
    expect(misfitOf(format(64, []), stream(), library)).toBeUndefined();
  });

  it('says what does not fit', () => {
    expect(misfitOf(format(32, []), stream(), library)).toBe(
      'format f is 32 bits wide, the stream 64'
    );
    expect(misfitOf(format(64, ['avalon_st']), stream(), library)).toBe(
      'format f is for avalon_st, not axi_stream'
    );
  });
});
