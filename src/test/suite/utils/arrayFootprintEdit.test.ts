import jsyaml from 'js-yaml';
import { applyArrayFootprintEdit } from '../../../webview/utils/arrayFootprintEdit';

type Doc = { addressBlocks: Array<{ registers: Array<Record<string, unknown>> }> };

const load = (text: string | null): Doc => jsyaml.load(text ?? '') as Doc;
const offsets = (text: string | null): number[] =>
  load(text).addressBlocks[0].registers.map((r) => r.offset as number);

/** The worked example: contiguous 4-byte registers, then CH (x4, stride 16), then STATUS. */
const WORKED = `# banked example
addressBlocks:
  - name: REGS
    baseAddress: 0
    registers:
      - name: CH_SEL
        offset: 0x00
        fields:
          - name: INDEX
            bits: '[3:0]'
            access: read-write
      - name: R1
        offset: 0x04
      - name: R2
        offset: 0x08
      - name: R3
        offset: 0x0C
      - name: CH
        offset: 0x10
        count: 4
        stride: 16
        registers:
          - name: GAIN
            offset: 0
          - name: LEVEL
            offset: 4
      - name: STATUS
        offset: 0x50
`;
const CH = ['addressBlocks', 0, 'registers', 4];

describe('applyArrayFootprintEdit: stride and count (existing behavior)', () => {
  it('re-stamps the registers after the array when the stride grows', () => {
    const out = applyArrayFootprintEdit(WORKED, CH, 'stride', 32);
    expect(offsets(out)).toEqual([0, 4, 8, 12, 16, 16 + 4 * 32]);
    expect(load(out).addressBlocks[0].registers[4].stride).toBe(32);
  });

  it('re-stamps the registers after the array when the count shrinks', () => {
    const out = applyArrayFootprintEdit(WORKED, CH, 'count', 2);
    expect(offsets(out)).toEqual([0, 4, 8, 12, 16, 16 + 2 * 16]);
    expect(load(out).addressBlocks[0].registers[4].count).toBe(2);
  });

  it('keeps the comment of the document', () => {
    expect(applyArrayFootprintEdit(WORKED, CH, 'count', 2)).toContain('# banked example');
  });

  it('repacks a nested array inside its parent array, not the block', () => {
    const text = `addressBlocks:
  - name: REGS
    baseAddress: 0
    registers:
      - name: OUTER
        offset: 0
        count: 2
        stride: 32
        registers:
          - name: INNER
            offset: 0
            count: 2
            stride: 4
          - name: AFTER
            offset: 8
      - name: TAIL
        offset: 64
`;
    const out = applyArrayFootprintEdit(
      text,
      ['addressBlocks', 0, 'registers', 0, 'registers', 0],
      'count',
      4
    );
    const outer = load(out).addressBlocks[0].registers[0] as {
      registers: Array<{ offset: number }>;
    };
    expect(outer.registers.map((r) => r.offset)).toEqual([0, 16]);
    expect(load(out).addressBlocks[0].registers[1].offset).toBe(64);
  });

  it('returns null when the array cannot be found', () => {
    expect(
      applyArrayFootprintEdit(WORKED, ['addressBlocks', 0, 'registers', 99], 'count', 2)
    ).toBeNull();
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => undefined);
    expect(applyArrayFootprintEdit('not: [valid', CH, 'count', 2)).toBeNull();
    warn.mockRestore();
  });
});

describe('applyArrayFootprintEdit: selector', () => {
  it('banks the array and pulls the following register up by the freed windows', () => {
    const out = applyArrayFootprintEdit(WORKED, CH, 'selector', 'CH_SEL.INDEX');
    expect(offsets(out)).toEqual([0, 4, 8, 12, 0x10, 0x20]);
    expect(load(out).addressBlocks[0].registers[4].selector).toBe('CH_SEL.INDEX');
  });

  it('changes the selector without moving anything', () => {
    const banked = applyArrayFootprintEdit(WORKED, CH, 'selector', 'CH_SEL.INDEX') as string;
    const out = applyArrayFootprintEdit(banked, CH, 'selector', 'CH_SEL.OTHER');
    expect(offsets(out)).toEqual([0, 4, 8, 12, 0x10, 0x20]);
    expect(load(out).addressBlocks[0].registers[4].selector).toBe('CH_SEL.OTHER');
  });

  it('clears the selector by deleting the key and restores the following register', () => {
    const banked = applyArrayFootprintEdit(WORKED, CH, 'selector', 'CH_SEL.INDEX') as string;
    const out = applyArrayFootprintEdit(banked, CH, 'selector', null) as string;
    expect(offsets(out)).toEqual([0, 4, 8, 12, 0x10, 0x50]);
    expect(load(out).addressBlocks[0].registers[4]).not.toHaveProperty('selector');
    expect(out).not.toContain('selector');
    expect(out).not.toContain('null');
  });

  it('applies the whole change as one text so the caller sends one update', () => {
    const out = applyArrayFootprintEdit(WORKED, CH, 'selector', 'CH_SEL.INDEX');
    expect(typeof out).toBe('string');
    expect(out).not.toBe(WORKED);
  });

  it('banks a nested array container as the repack target', () => {
    const text = `addressBlocks:
  - name: REGS
    baseAddress: 0
    registers:
      - name: OUTER
        offset: 0
        count: 2
        stride: 64
        registers:
          - name: INNER
            offset: 0
            count: 4
            stride: 16
          - name: AFTER
            offset: 64
`;
    const out = applyArrayFootprintEdit(
      text,
      ['addressBlocks', 0, 'registers', 0, 'registers', 0],
      'selector',
      'S.F'
    );
    const outer = load(out).addressBlocks[0].registers[0] as {
      registers: Array<{ offset: number }>;
    };
    expect(outer.registers.map((r) => r.offset)).toEqual([0, 16]);
  });
});
