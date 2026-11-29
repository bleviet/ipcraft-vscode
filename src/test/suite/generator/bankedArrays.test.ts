import { parseMemoryMap } from '../../../domain/parse';
import type { NormalizedMemoryMap } from '../../../domain/internal.types';
import { buildRegisterArrayModel } from '../../../generator/registerArrays';
import { flattenMemoryMaps } from '../../../generator/registerFlatten';
import { buildShadowRegisters } from '../../../generator/resolvers/shadowRegisters';
import { buildVerificationManifest } from '../../../generator/verificationManifest';
import { flattenRegisters } from '../../../generator/VivadoComponentXmlGenerator';
import { hdlIdent } from '../../../generator/templateFilters';

const SEL = `
    - name: SEL
      offset: 0x00
      fields:
        - name: INDEX
          bits: '[3:0]'
          access: read-write
    - name: PG
      offset: 0x04
      fields:
        - name: PAGE
          bits: '[0:0]'
          access: read-write
`;

const CHANNEL = `
    - name: CHANNEL
      offset: 0x40
      count: 12
      stride: 16
      selector: SEL.INDEX
      registers:
        - name: GAIN
          offset: 0
          fields:
            - name: G
              bits: '[7:0]'
              access: read-write
        - name: STATUS
          offset: 4
          access: read-only
`;

const SAMPLES = `
    - name: SAMPLE_CNT
      offset: 0x80
      count: 4
      stride: 4
      selector: SEL.INDEX
      fields:
        - name: C
          bits: '[15:0]'
          access: read-write
`;

const DIRECT = `
    - name: DIRECT
      offset: 0x100
      count: 2
      stride: 4
      fields:
        - name: V
          bits: '[7:0]'
          access: read-write
`;

function mapOf(registers: string): NormalizedMemoryMap {
  const text = `- name: CSR\n  addressBlocks:\n    - name: REGS\n      baseAddress: 0x1000\n      registers:\n${registers.replace(/^(?=.)/gm, '    ')}\n`;
  return parseMemoryMap(text).map;
}

const names = (registers: ReadonlyArray<Record<string, unknown>>) => registers.map((r) => r.name);

describe('banked arrays in the flat register list', () => {
  it('lists the registers of a banked group once, at the window, without an instance index', () => {
    const flat = flattenMemoryMaps([mapOf(SEL + CHANNEL)]);
    expect(flat.map((r) => [r.name, r.offset])).toEqual([
      ['SEL', 0x1000],
      ['PG', 0x1004],
      ['CHANNEL_GAIN', 0x1040],
      ['CHANNEL_STATUS', 0x1044],
    ]);
  });

  it('lists a banked flat array once under its own name', () => {
    const flat = flattenMemoryMaps([mapOf(SEL + SAMPLES)]);
    expect(flat.map((r) => [r.name, r.offset])).toEqual([
      ['SEL', 0x1000],
      ['PG', 0x1004],
      ['SAMPLE_CNT', 0x1080],
    ]);
  });

  it('still unrolls a direct array', () => {
    const flat = flattenMemoryMaps([mapOf(SEL + DIRECT)]);
    expect(names(flat)).toEqual(['SEL', 'PG', 'DIRECT_0', 'DIRECT_1']);
  });

  it('lists the registers of a banked array in the component.xml projection once too', () => {
    const map = mapOf(SEL + CHANNEL + SAMPLES + DIRECT);
    const flat: Parameters<typeof flattenRegisters>[4] = [];
    flattenRegisters(map.addressBlocks[0].registers, 0, '', 4, flat);
    expect(flat.map((r) => [r.name, r.offset])).toEqual([
      ['SEL', 0],
      ['PG', 4],
      ['CHANNEL_GAIN', 0x40],
      ['CHANNEL_STATUS', 0x44],
      ['SAMPLE_CNT', 0x80],
      ['DIRECT_0', 0x100],
      ['DIRECT_1', 0x104],
    ]);
    const generatorFlat = flattenMemoryMaps([map]).map((r) => [
      r.name,
      (r.offset as number) - 0x1000,
    ]);
    expect(flat.map((r) => [r.name, r.offset])).toEqual(generatorFlat);
  });
});

describe('banked arrays in the register array model', () => {
  const map = mapOf(SEL + CHANNEL + SAMPLES + DIRECT);

  it('renders a banked array with array types in flat style, a direct array stays unrolled', () => {
    const model = buildRegisterArrayModel([map], 'flat', hdlIdent);
    expect(model.arrays).toEqual([
      {
        name: 'CHANNEL',
        count: 12,
        stride: 16,
        offset: 0x1040,
        kind: 'group',
        selector: { register: 'SEL', field: 'INDEX', width: 4 },
      },
      {
        name: 'SAMPLE_CNT',
        count: 4,
        stride: 4,
        offset: 0x1080,
        kind: 'flat',
        selector: { register: 'SEL', field: 'INDEX', width: 4 },
      },
    ]);
    expect(names(model.typeRegisters)).toEqual([
      'SEL',
      'PG',
      'CHANNEL_GAIN',
      'CHANNEL_STATUS',
      'SAMPLE_CNT',
      'DIRECT_0',
      'DIRECT_1',
    ]);
    expect(model.bankedProblems).toEqual([]);
    const gain = model.typeRegisters.find((r) => r.name === 'CHANNEL_GAIN');
    expect(gain?.array).toEqual({
      name: 'CHANNEL',
      member: 'GAIN',
      count: 12,
      stride: 16,
      offset: 0x1040,
      selector: { register: 'SEL', field: 'INDEX', width: 4 },
    });
  });

  it('renders the direct array with array types too in indexed style', () => {
    const model = buildRegisterArrayModel([map], 'indexed', hdlIdent);
    expect(model.arrays.map((a) => [a.name, a.selector !== null])).toEqual([
      ['CHANNEL', true],
      ['SAMPLE_CNT', true],
      ['DIRECT', false],
    ]);
    expect(names(model.typeRegisters)).toEqual([
      'SEL',
      'PG',
      'CHANNEL_GAIN',
      'CHANNEL_STATUS',
      'SAMPLE_CNT',
      'DIRECT',
    ]);
  });

  it('lets two arrays share one selector field and reports the width of a one-bit selector', () => {
    const shared = buildRegisterArrayModel([map], 'flat').arrays;
    expect(shared.map((a) => a.selector?.field)).toEqual(['INDEX', 'INDEX']);
    const onePage = mapOf(
      SEL + SAMPLES.replace('SEL.INDEX', 'PG.PAGE').replace('count: 4', 'count: 2')
    );
    expect(buildRegisterArrayModel([onePage], 'flat').arrays[0].selector).toEqual({
      register: 'PG',
      field: 'PAGE',
      width: 1,
    });
  });

  it('equals the flat lists when nothing is rendered with array types', () => {
    const plain = mapOf(SEL + DIRECT);
    const model = buildRegisterArrayModel([plain], 'flat');
    expect(model.arrays).toEqual([]);
    const shadow = buildShadowRegisters(model.typeRegisters);
    expect(shadow).toEqual(buildShadowRegisters(flattenMemoryMaps([plain])));
  });

  it('reports a banked array whose window holds another register; it has no unrolled fallback', () => {
    const blocked = mapOf(SEL + CHANNEL + '    - name: STRAY\n      offset: 0x48\n');
    const model = buildRegisterArrayModel([blocked], 'flat');
    expect(model.arrays).toEqual([]);
    expect(model.bankedProblems).toEqual([
      {
        map: 'CSR',
        path: ['addressBlocks', 0, 'registers', 2],
        array: 'CHANNEL',
        reasons: ['its address range holds another register'],
      },
    ]);
  });

  it('allows another register where the instances of a direct array would have been', () => {
    const beside = mapOf(SEL + CHANNEL + '    - name: AFTER_WINDOW\n      offset: 0x50\n');
    const model = buildRegisterArrayModel([beside], 'flat');
    expect(model.bankedProblems).toEqual([]);
    expect(model.arrays.map((a) => a.name)).toEqual(['CHANNEL']);
  });

  it('reports a banked array whose generated names clash', () => {
    const clash = mapOf(SEL + CHANNEL + '    - name: CHANNEL_GAIN\n      offset: 0x200\n');
    const [problem] = buildRegisterArrayModel([clash], 'flat').bankedProblems;
    expect(problem.reasons).toEqual(['the names generated for it clash with another register']);
  });

  it('reports a banked array whose selector does not resolve', () => {
    const unresolved = mapOf(CHANNEL);
    const [problem] = buildRegisterArrayModel([unresolved], 'flat').bankedProblems;
    expect(problem.reasons).toContain('its selector field cannot be resolved');
  });

  it('spans one window for a banked array whose selector does not resolve', () => {
    // CHANNEL has no SEL register here; the register right after its one window must not count as inside it.
    const unresolved = mapOf(CHANNEL + '    - name: AFTER_WINDOW\n      offset: 0x50\n');
    const [problem] = buildRegisterArrayModel([unresolved], 'flat').bankedProblems;
    expect(problem.reasons).toEqual(['its selector field cannot be resolved']);
  });

  it('an array inside a group with count 1 is rendered with the group as a name prefix', () => {
    const grouped = mapOf(
      SEL +
        `
    - name: GRP
      offset: 0x200
      count: 1
      stride: 0x40
      registers:
        - name: INNER
          offset: 0
          count: 3
          stride: 4
          selector: SEL.INDEX
          fields:
            - name: V
              bits: '[7:0]'
`
    );
    const model = buildRegisterArrayModel([grouped], 'flat');
    expect(model.arrays.map((a) => [a.name, a.offset])).toEqual([['GRP_INNER', 0x1200]]);
    expect(names(model.typeRegisters)).toEqual(['SEL', 'PG', 'GRP_INNER']);
  });
});

describe('banked arrays in the verification manifest', () => {
  const map = mapOf(SEL + CHANNEL + SAMPLES + DIRECT);
  const manifest = buildVerificationManifest([map], {
    busType: 'axil',
    dataWidth: 32,
    byteEnableSupported: true,
  });
  const byName = (name: string) => manifest.registers.find((r) => r.name === name);

  it('has the registers of a banked array once, at the window, marked as banked', () => {
    expect(manifest.registers.map((r) => [r.name, r.offset])).toEqual([
      ['SEL', 0x1000],
      ['PG', 0x1004],
      ['CHANNEL_GAIN', 0x1040],
      ['CHANNEL_STATUS', 0x1044],
      ['SAMPLE_CNT', 0x1080],
      ['DIRECT_0', 0x1100],
      ['DIRECT_1', 0x1104],
    ]);
    expect(byName('CHANNEL_GAIN')?.banked).toEqual({
      array: 'CHANNEL',
      selector: 'SEL.INDEX',
      instances: 12,
      selectorOffset: 0x1000,
      selectorBitOffset: 0,
      selectorBitWidth: 4,
    });
    expect(byName('SAMPLE_CNT')?.banked).toEqual({
      array: 'SAMPLE_CNT',
      selector: 'SEL.INDEX',
      instances: 4,
      selectorOffset: 0x1000,
      selectorBitOffset: 0,
      selectorBitWidth: 4,
    });
    expect(byName('CHANNEL_GAIN')?.arrayDimensions).toEqual([]);
  });

  it('locates the selector field of every banked array without parsing names', () => {
    const paged = buildVerificationManifest(
      [
        mapOf(
          SEL +
            CHANNEL +
            `
    - name: SAMPLE_PG
      offset: 0x80
      count: 2
      stride: 4
      selector: PG.PAGE
      fields:
        - name: V
          bits: '[7:0]'
`
        ),
      ],
      { busType: 'axil', dataWidth: 32, byteEnableSupported: true }
    );
    expect(paged.registers.find((r) => r.name === 'SAMPLE_PG')?.banked).toMatchObject({
      selector: 'PG.PAGE',
      selectorOffset: 0x1004,
      selectorBitOffset: 0,
      selectorBitWidth: 1,
    });
  });

  it('does not mark the selector register or a direct array', () => {
    expect(byName('SEL')?.banked).toBeUndefined();
    expect(byName('DIRECT_1')?.banked).toBeUndefined();
    expect(byName('DIRECT_1')?.arrayDimensions).toHaveLength(1);
  });
});
