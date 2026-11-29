import { normalizeMemoryMap } from '../../../domain/parse';
import { buildRegisterArrayModel } from '../../../generator/registerArrays';
import { flattenMemoryMaps } from '../../../generator/registerFlatten';
import { buildShadowRegisters } from '../../../generator/resolvers/shadowRegisters';

function maps(registers: unknown[], baseAddress = 0) {
  return [
    normalizeMemoryMap({
      name: 'MAP',
      addressBlocks: [{ name: 'B', baseAddress, usage: 'register', registers }],
    }),
  ];
}

const names = (registers: Array<Record<string, unknown>>) => registers.map((r) => r.name);

describe('buildRegisterArrayModel', () => {
  it('turns a group array into one type register per element register', () => {
    const { arrays, typeRegisters } = buildRegisterArrayModel(
      maps(
        [
          {
            name: 'CHANNEL',
            offset: 0x40,
            count: 4,
            stride: 0x10,
            registers: [
              { name: 'GAIN', offset: 0, fields: [{ name: 'G', bits: '[7:0]' }] },
              { name: 'STATUS', offset: 8, access: 'read-only' },
            ],
          },
        ],
        0x1000
      ),
      'indexed'
    );

    expect(arrays).toEqual([
      { name: 'CHANNEL', count: 4, stride: 0x10, offset: 0x1040, kind: 'group', selector: null },
    ]);
    expect(names(typeRegisters)).toEqual(['CHANNEL_GAIN', 'CHANNEL_STATUS']);
    expect(typeRegisters.map((r) => r.offset)).toEqual([0x1040, 0x1048]);
    expect(typeRegisters[0].array).toEqual({
      name: 'CHANNEL',
      member: 'GAIN',
      count: 4,
      stride: 0x10,
      offset: 0x1040,
      selector: null,
    });
    expect(typeRegisters[1].array).toMatchObject({ name: 'CHANNEL', member: 'STATUS' });
    expect(typeRegisters[0].fields).toHaveLength(1);
  });

  it('turns a flat array into one type register named after the array', () => {
    const { arrays, typeRegisters } = buildRegisterArrayModel(
      maps([{ name: 'SAMPLE_CNT', offset: 0x20, count: 4, stride: 4, access: 'read-only' }]),
      'indexed'
    );

    expect(arrays).toEqual([
      { name: 'SAMPLE_CNT', count: 4, stride: 4, offset: 0x20, kind: 'flat', selector: null },
    ]);
    expect(names(typeRegisters)).toEqual(['SAMPLE_CNT']);
    expect(typeRegisters[0].offset).toBe(0x20);
    expect(typeRegisters[0].access).toBe('read-only');
    expect(typeRegisters[0].array).toEqual({
      name: 'SAMPLE_CNT',
      member: '',
      count: 4,
      stride: 4,
      offset: 0x20,
      selector: null,
    });
  });

  it('keeps scalars unchanged and in address order around the arrays', () => {
    const registers = [
      { name: 'CTRL', offset: 0 },
      { name: 'SAMPLE', offset: 0x10, count: 3, stride: 4 },
      { name: 'MID', offset: 0x08 },
      { name: 'CH', offset: 0x20, count: 2, stride: 8, registers: [{ name: 'A', offset: 0 }] },
      { name: 'LATE', offset: 0x40 },
    ];
    const model = buildRegisterArrayModel(maps(registers), 'indexed');
    const flat = flattenMemoryMaps(maps(registers));

    expect(names(model.typeRegisters)).toEqual(['CTRL', 'MID', 'SAMPLE', 'CH_A', 'LATE']);
    for (const scalar of ['CTRL', 'MID', 'LATE']) {
      const type = model.typeRegisters.find((r) => r.name === scalar);
      expect(type).toEqual(flat.find((r) => r.name === scalar));
      expect(type).not.toHaveProperty('array');
    }
  });

  it('indexes an array inside a count == 1 group, which only adds a name prefix', () => {
    const { arrays, typeRegisters } = buildRegisterArrayModel(
      maps([
        {
          name: 'GRP',
          offset: 0x100,
          count: 1,
          stride: 0x100,
          registers: [
            { name: 'MODE', offset: 0 },
            { name: 'SEL', offset: 0x10, count: 2, stride: 4 },
            {
              name: 'CH',
              offset: 0x20,
              count: 2,
              stride: 8,
              registers: [{ name: 'GAIN', offset: 4 }],
            },
          ],
        },
      ]),
      'indexed'
    );

    expect(arrays).toEqual([
      { name: 'GRP_SEL', count: 2, stride: 4, offset: 0x110, kind: 'flat', selector: null },
      { name: 'GRP_CH', count: 2, stride: 8, offset: 0x120, kind: 'group', selector: null },
    ]);
    expect(names(typeRegisters)).toEqual(['GRP_MODE', 'GRP_SEL', 'GRP_CH_GAIN']);
    expect(typeRegisters.map((r) => r.offset)).toEqual([0x100, 0x110, 0x124]);
    expect(typeRegisters[2].array).toMatchObject({ name: 'GRP_CH', member: 'GAIN', offset: 0x120 });
  });

  it('flattens an array inside an array element into the element', () => {
    const { arrays, typeRegisters } = buildRegisterArrayModel(
      maps([
        {
          name: 'CHANNEL',
          offset: 0,
          count: 3,
          stride: 0x20,
          registers: [
            { name: 'GAIN', offset: 0 },
            { name: 'TAP', offset: 8, count: 2, stride: 4 },
            {
              name: 'BANK',
              offset: 0x10,
              count: 2,
              stride: 4,
              registers: [{ name: 'LIM', offset: 0 }],
            },
          ],
        },
      ]),
      'indexed'
    );

    expect(arrays).toHaveLength(1);
    expect(names(typeRegisters)).toEqual([
      'CHANNEL_GAIN',
      'CHANNEL_TAP_0',
      'CHANNEL_TAP_1',
      'CHANNEL_BANK_0_LIM',
      'CHANNEL_BANK_1_LIM',
    ]);
    expect(typeRegisters.map((r) => (r.array as { member: string }).member)).toEqual([
      'GAIN',
      'TAP_0',
      'TAP_1',
      'BANK_0_LIM',
      'BANK_1_LIM',
    ]);
    expect(typeRegisters.map((r) => r.offset)).toEqual([0, 8, 12, 0x10, 0x14]);
  });

  it('has no arrays and the flat registers for a core without arrays', () => {
    const registers = [
      { name: 'A', offset: 0, fields: [{ name: 'F', bits: '[3:0]' }] },
      { name: 'G', offset: 8, count: 1, stride: 8, registers: [{ name: 'B', offset: 0 }] },
    ];
    const { arrays, typeRegisters } = buildRegisterArrayModel(maps(registers), 'indexed');
    expect(arrays).toEqual([]);
    expect(typeRegisters).toEqual(flattenMemoryMaps(maps(registers)));
  });
});

describe('indexed shadow slices over the type registers', () => {
  const { typeRegisters } = buildRegisterArrayModel(
    maps([
      {
        name: 'CH',
        offset: 0x10,
        count: 2,
        stride: 0x10,
        registers: [
          {
            name: 'CFG',
            offset: 0,
            fields: [{ name: 'GAIN', bits: '[7:0]', access: 'read-write' }],
          },
          {
            name: 'STAT',
            offset: 4,
            fields: [{ name: 'BUSY', bits: '[0:0]', access: 'read-only' }],
          },
          {
            name: 'EVT',
            offset: 8,
            fields: [
              { name: 'DONE', bits: '[0:0]', access: 'read-write-1-to-clear' },
              { name: 'SIG', bits: '[4:4]', access: 'read-only' },
              {
                name: 'CHG',
                bits: '[5:5]',
                access: 'read-write-1-to-clear',
                monitorChangeOf: 'SIG',
              },
            ],
          },
          {
            name: 'CMD',
            offset: 12,
            fields: [{ name: 'GO', bits: '[0:0]', access: 'write-self-clearing' }],
          },
        ],
      },
    ]),
    'indexed'
  );
  const shadow = buildShadowRegisters(typeRegisters);

  it('classifies one type register per element register', () => {
    expect(names(shadow.sw_registers)).toEqual(['CH_CFG', 'CH_EVT', 'CH_CMD']);
    expect(names(shadow.hw_registers)).toEqual(['CH_STAT']);
    expect(names(shadow.w1c_registers)).toEqual(['CH_EVT']);
    expect(names(shadow.sc_registers)).toEqual(['CH_CMD']);
    expect(names(shadow.cos_registers)).toEqual(['CH_EVT']);
    expect(names(shadow.mixed_registers)).toEqual(['CH_EVT']);
    expect(names(shadow.registers)).toEqual(['CH_CFG', 'CH_STAT', 'CH_EVT', 'CH_CMD']);
  });

  it('carries the array reference through every slice, mixed registers included', () => {
    const evt = { name: 'CH', member: 'EVT', count: 2, stride: 0x10, offset: 0x10, selector: null };
    for (const slice of [
      shadow.registers,
      shadow.w1c_registers,
      shadow.cos_registers,
      shadow.mixed_registers,
    ]) {
      expect(slice.find((r) => r.name === 'CH_EVT')?.array).toEqual(evt);
    }
    expect(shadow.sw_registers[0].array).toMatchObject({ member: 'CFG' });
  });

  it('does not add an array key to the mixed registers of scalar registers', () => {
    const scalar = buildShadowRegisters(
      flattenMemoryMaps(
        maps([
          {
            name: 'M',
            offset: 0,
            fields: [
              { name: 'EN', bits: '[0:0]', access: 'read-write' },
              { name: 'BUSY', bits: '[4:4]', access: 'read-only' },
            ],
          },
        ])
      )
    );
    expect(scalar.mixed_registers).toHaveLength(1);
    expect(scalar.mixed_registers[0]).not.toHaveProperty('array');
  });
});
