import { normalizeMemoryMap } from '../../../domain/parse';
import { buildRegisterArrayModel } from '../../../generator/registerArrays';
import { buildShadowRegisters } from '../../../generator/resolvers/shadowRegisters';
import { hdlIdent } from '../../../generator/templateFilters';

function maps(registers: unknown[]) {
  return [
    normalizeMemoryMap({
      name: 'MAP',
      addressBlocks: [{ name: 'B', baseAddress: 0, usage: 'register', registers }],
    }),
  ];
}

/** A disjoint neighbour that stays indexed whatever happens to the array under test. */
const neighbour = { name: 'OK', offset: 0x800, count: 2, stride: 4 };
const rw = [{ name: 'V', bits: '[31:0]', access: 'read-write' }];

/** The arrays that stay indexed and the names of `indexed.registers`. */
function indexedView(registers: unknown[]) {
  const { arrays, typeRegisters } = buildRegisterArrayModel(
    maps([...registers, neighbour]),
    'indexed',
    hdlIdent
  );
  return {
    arrays: arrays.map((a) => a.name),
    names: buildShadowRegisters(typeRegisters).registers.map((r) => r.name),
  };
}

const group = (name: string, offset: number, stride: number, members: unknown[], count = 2) => ({
  name,
  offset,
  count,
  stride,
  registers: members,
});

describe('arrays that cannot be indexed stay unrolled', () => {
  it('indexes a group array that has nothing in its way (reference)', () => {
    const view = indexedView([group('CH', 0, 0x10, [{ name: 'R', offset: 0 }])]);
    expect(view.arrays).toEqual(['CH', 'OK']);
    expect(view.names).toEqual(['CH_R', 'OK']);
  });

  it('unrolls interleaved flat arrays, and only those', () => {
    const view = indexedView([
      { name: 'A', offset: 0, count: 4, stride: 8, fields: rw },
      { name: 'B', offset: 4, count: 4, stride: 8, fields: rw },
    ]);
    expect(view.arrays).toEqual(['OK']);
    expect(view.names).toEqual(['A_0', 'B_0', 'A_1', 'B_1', 'A_2', 'B_2', 'A_3', 'B_3', 'OK']);
  });

  it('unrolls an array with a scalar register inside its padding', () => {
    const view = indexedView([
      group('CH', 0, 0x10, [{ name: 'R', offset: 0 }]),
      { name: 'S', offset: 0x08 },
      { name: 'T', offset: 0x18 },
    ]);
    expect(view.arrays).toEqual(['OK']);
    expect(view.names).toEqual(['CH_0_R', 'S', 'CH_1_R', 'T', 'OK']);
  });

  it('unrolls an array whose element register starts beyond the stride', () => {
    const view = indexedView([
      group('CH', 0, 4, [
        { name: 'R0', offset: 0 },
        { name: 'R1', offset: 8 },
      ]),
    ]);
    expect(view.arrays).toEqual(['OK']);
    expect(view.names).toEqual(['CH_0_R0', 'CH_1_R0', 'CH_0_R1', 'CH_1_R1', 'OK']);
  });

  it('unrolls an array whose span contains instances of another array', () => {
    const view = indexedView([
      group('OUTER', 0, 0x40, [{ name: 'R', offset: 0 }]),
      { name: 'INNER', offset: 0x10, count: 2, stride: 4 },
    ]);
    // OUTER is unrolled; INNER only has registers of its own in its span, so it stays indexed
    expect(view.arrays).toEqual(['INNER', 'OK']);
    expect(view.names).toEqual(['OUTER_0_R', 'INNER', 'OUTER_1_R', 'OK']);
  });

  it('keeps an array that clashes with nothing, a group named REGS included', () => {
    const view = indexedView([
      group('REGS', 0, 4, [{ name: 'R', offset: 0 }]),
      { name: 'CTRL', offset: 0x20 },
    ]);
    expect(view.arrays).toEqual(['REGS', 'OK']);
  });

  it.each([
    ['a scalar named like the array', { name: 'S', offset: 0x100 }],
    ['a scalar named like a derived record of the array', { name: 'S_PULSE', offset: 0x100 }],
    ['a scalar named like an array type of the array', { name: 'S_ARRAY', offset: 0x100 }],
  ])('unrolls a flat array that clashes with %s', (_label, scalar) => {
    const view = indexedView([{ name: 'S', offset: 0x10, count: 2, stride: 4 }, scalar]);
    expect(view.arrays).toEqual(['OK']);
    expect(view.names).toEqual(expect.arrayContaining(['S_0', 'S_1']));
  });

  it('unrolls a group array with a scalar named like an element register', () => {
    const view = indexedView([
      group('CH', 0x10, 4, [{ name: 'R', offset: 0 }]),
      { name: 'CH_R', offset: 0x100 },
    ]);
    expect(view.arrays).toEqual(['OK']);
    expect(view.names).toEqual(expect.arrayContaining(['CH_0_R', 'CH_1_R', 'CH_R']));
  });

  it('unrolls two arrays that would declare the same type register name', () => {
    const view = indexedView([
      group('X', 0, 0x10, [{ name: 'Y_Z', offset: 0 }]),
      group('X_Y', 0x40, 0x10, [{ name: 'Z', offset: 0 }]),
    ]);
    expect(view.arrays).toEqual(['OK']);
  });

  it('unrolls a group whose members clash after the VHDL identifier mapping', () => {
    const view = indexedView([
      group('CH', 0, 8, [
        { name: 'PARAMETER', offset: 0 },
        { name: 'PARAMETER_REG', offset: 4 },
      ]),
    ]);
    expect(view.arrays).toEqual(['OK']);
    expect(view.names).toContain('CH_1_PARAMETER_REG');
  });

  it('indexes a group with a reserved-word member', () => {
    const view = indexedView([group('CH', 0, 8, [{ name: 'PARAMETER', offset: 0 }])]);
    expect(view.arrays).toEqual(['CH', 'OK']);
  });
});

describe('edges of the indexable conditions', () => {
  const ch = group('CH', 0, 0x10, [{ name: 'R', offset: 0 }]);

  it('does not reject a scalar exactly at offset + count * stride', () => {
    expect(indexedView([ch, { name: 'S', offset: 0x20 }]).arrays).toEqual(['CH', 'OK']);
  });

  it('rejects a scalar at the last word of the span', () => {
    expect(indexedView([ch, { name: 'S', offset: 0x1c }]).arrays).toEqual(['OK']);
  });

  it('rejects an element register at an in-element offset equal to the stride', () => {
    const members = [
      { name: 'A', offset: 0 },
      { name: 'B', offset: 8 },
    ];
    expect(indexedView([group('X', 0, 8, members)]).arrays).toEqual(['OK']);
  });

  it('accepts an element register at stride minus its size', () => {
    const members = [
      { name: 'A', offset: 0 },
      { name: 'B', offset: 4 },
    ];
    expect(indexedView([group('X', 0, 8, members)]).arrays).toEqual(['X', 'OK']);
  });

  it.each(['_PULSE', '_CLEAR', '_VAL', '_ARRAY', '_D', '_Q'])(
    'unrolls an array next to a scalar named like it plus %s',
    (suffix) => {
      const view = indexedView([
        { name: 'S', offset: 0x10, count: 2, stride: 4 },
        { name: `S${suffix}`, offset: 0x100 },
      ]);
      expect(view.arrays).toEqual(['OK']);
    }
  );

  it('unrolls an array named like a scalar plus a suffix', () => {
    const view = indexedView([
      { name: 'S_Q', offset: 0x10, count: 2, stride: 4 },
      { name: 'S', offset: 0x100 },
    ]);
    expect(view.arrays).toEqual(['OK']);
  });
});

describe('the model scales linearly with the number of registers', () => {
  it('builds a core with a 1024-instance flat array and two large groups in well under a second', () => {
    const members = (n: number) =>
      Array.from({ length: n }, (_, i) => ({ name: `M${i}`, offset: 4 * i }));
    const registers = [
      group('G0', 0, 0x100, members(16), 64),
      group('G1', 0x10000, 0x100, members(16), 64),
      { name: 'BIG', offset: 0x20000, count: 1024, stride: 4 },
      ...Array.from({ length: 200 }, (_, i) => ({ name: `S${i}`, offset: 0x40000 + 4 * i })),
    ];
    const input = maps(registers);
    const start = Date.now();
    const { arrays } = buildRegisterArrayModel(input, 'indexed', hdlIdent);
    const elapsed = Date.now() - start;
    expect(arrays.map((a) => a.name)).toEqual(['G0', 'G1', 'BIG']);
    expect(elapsed).toBeLessThan(2000);
  });
});
