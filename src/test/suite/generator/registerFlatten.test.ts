import { normalizeMemoryMap } from '../../../domain/parse';
import { normalizeIpCoreData, prepareRegisters } from '../../../generator/registerProcessor';
import { flattenMemoryMaps, flattenRegister } from '../../../generator/registerFlatten';

/** A block exercising every register shape the flattening has to name and place. */
const blockRegisters = [
  { name: 'CTRL', offset: 0, fields: [{ name: 'EN', bits: '[0:0]', access: 'read-write' }] },
  {
    name: 'GRP',
    offset: 0x10,
    count: 1,
    stride: 0x10,
    registers: [
      { name: 'SEL', offset: 0, count: 2, stride: 4 },
      { name: 'MODE', offset: 8 },
    ],
  },
  {
    name: 'CHANNEL',
    offset: 0x40,
    count: 3,
    stride: 0x20,
    registers: [
      { name: 'GAIN', offset: 0, fields: [{ name: 'G', bits: '[7:0]', access: 'read-write' }] },
      { name: 'STATUS', offset: 4, fields: [{ name: 'OK', bits: '[0:0]', access: 'read-only' }] },
      { name: 'TAP', offset: 8, count: 2, stride: 4 },
    ],
  },
  { name: 'SAMPLE_CNT', offset: 0x100, count: 4, stride: 4, access: 'read-only' },
  { name: 'LATE', offset: 0x200 },
];

async function flatRegisters(baseAddress: number): Promise<Array<Record<string, unknown>>> {
  const ipCore = normalizeIpCoreData({});
  const memoryMaps = [
    { name: 'MAP', addressBlocks: [{ name: 'B', baseAddress, registers: blockRegisters }] },
  ] as never;
  return prepareRegisters({ ...ipCore, memoryMaps }, 'dummy.yml');
}

describe('prepareRegisters flat output (characterization)', () => {
  it('names and places every array shape', async () => {
    const result = await flatRegisters(0x1000);
    expect(result.map((r) => [r.name, r.offset])).toEqual([
      ['CTRL', 0x1000],
      ['GRP_SEL_0', 0x1010],
      ['GRP_SEL_1', 0x1014],
      ['GRP_MODE', 0x1018],
      ['CHANNEL_0_GAIN', 0x1040],
      ['CHANNEL_0_STATUS', 0x1044],
      ['CHANNEL_0_TAP_0', 0x1048],
      ['CHANNEL_0_TAP_1', 0x104c],
      ['CHANNEL_1_GAIN', 0x1060],
      ['CHANNEL_1_STATUS', 0x1064],
      ['CHANNEL_1_TAP_0', 0x1068],
      ['CHANNEL_1_TAP_1', 0x106c],
      ['CHANNEL_2_GAIN', 0x1080],
      ['CHANNEL_2_STATUS', 0x1084],
      ['CHANNEL_2_TAP_0', 0x1088],
      ['CHANNEL_2_TAP_1', 0x108c],
      ['SAMPLE_CNT_0', 0x1100],
      ['SAMPLE_CNT_1', 0x1104],
      ['SAMPLE_CNT_2', 0x1108],
      ['SAMPLE_CNT_3', 0x110c],
      ['LATE', 0x1200],
    ]);
  });

  it('projects the register and field keys the templates read', async () => {
    const result = await flatRegisters(0);
    const gain = result.find((r) => r.name === 'CHANNEL_1_GAIN');
    expect(gain).toEqual({
      name: 'CHANNEL_1_GAIN',
      offset: 0x60,
      access: 'read-write',
      description: '',
      reset_value: 0,
      is_constant: false,
      version_ref: null,
      fields: [
        {
          name: 'G',
          offset: 0,
          width: 8,
          access: 'read-write',
          reset_value: 0,
          description: '',
          monitorChangeOf: null,
          is_constant: false,
          version_ref: null,
        },
      ],
    });
    expect(result.find((r) => r.name === 'SAMPLE_CNT_2')).toMatchObject({
      access: 'read-only',
      fields: [],
    });
  });
});

describe('flattenRegister / flattenMemoryMaps', () => {
  const block = normalizeMemoryMap({
    name: 'MAP',
    addressBlocks: [
      { name: 'B', baseAddress: 0x1000, usage: 'register', registers: blockRegisters },
    ],
  }).addressBlocks[0];

  it('flattens one register in walk order, with the prefix and base offset given', () => {
    const channel = block.registers.find((r) => r.name === 'CHANNEL')!;
    const flat = flattenRegister(channel, 0x1000, 'P_');
    expect(flat.map((r) => [r.name, r.offset])).toEqual([
      ['P_CHANNEL_0_GAIN', 0x1040],
      ['P_CHANNEL_0_STATUS', 0x1044],
      ['P_CHANNEL_0_TAP_0', 0x1048],
      ['P_CHANNEL_0_TAP_1', 0x104c],
      ['P_CHANNEL_1_GAIN', 0x1060],
      ['P_CHANNEL_1_STATUS', 0x1064],
      ['P_CHANNEL_1_TAP_0', 0x1068],
      ['P_CHANNEL_1_TAP_1', 0x106c],
      ['P_CHANNEL_2_GAIN', 0x1080],
      ['P_CHANNEL_2_STATUS', 0x1084],
      ['P_CHANNEL_2_TAP_0', 0x1088],
      ['P_CHANNEL_2_TAP_1', 0x108c],
    ]);
  });

  it('flattens a scalar to itself and a count == 1 group to a name prefix', () => {
    const ctrl = block.registers.find((r) => r.name === 'CTRL')!;
    expect(flattenRegister(ctrl, 0x1000, '').map((r) => [r.name, r.offset])).toEqual([
      ['CTRL', 0x1000],
    ]);
    const grp = block.registers.find((r) => r.name === 'GRP')!;
    expect(flattenRegister(grp, 0x1000, '').map((r) => r.name)).toEqual([
      'GRP_SEL_0',
      'GRP_SEL_1',
      'GRP_MODE',
    ]);
  });

  it('sorts the registers of all blocks by address', () => {
    const flat = flattenMemoryMaps([
      normalizeMemoryMap({
        name: 'MAP',
        addressBlocks: [
          {
            name: 'HI',
            baseAddress: 0x100,
            usage: 'register',
            registers: [{ name: 'B', offset: 0 }],
          },
          { name: 'LO', baseAddress: 0, usage: 'register', registers: [{ name: 'A', offset: 0 }] },
        ],
      }),
    ]);
    expect(flat.map((r) => r.name)).toEqual(['A', 'B']);
  });
});
