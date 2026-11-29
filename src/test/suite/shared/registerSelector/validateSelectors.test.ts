import { parseMemoryMap } from '../../../../domain/parse';
import {
  blocksHaveSelector,
  selectorCandidates,
  selectorWidthFor,
  validateSelectors,
} from '../../../../shared/registerSelector';

const SEL = `
    - name: SEL
      offset: 0x00
      fields:
        - name: INDEX
          bits: '[3:0]'
          access: read-write
        - name: RO
          bits: '[7:7]'
          access: read-only
`;

const ARRAY = `
    - name: CH
      offset: 0x40
      count: 12
      stride: 16
      selector: SEL.INDEX
      registers:
        - name: GAIN
          offset: 0
        - name: STATUS
          offset: 4
          access: read-only
`;

/** A one-block map: `registers` is YAML for the block's register list, indented four spaces. */
function issuesOf(registers: string) {
  const text = `
- name: CSR
  addressBlocks:
    - name: REGS
      baseAddress: 0
      registers:
${registers.replace(/^(?=.)/gm, '    ')}
`;
  return validateSelectors(parseMemoryMap(text).map.addressBlocks);
}

const codes = (registers: string) => issuesOf(registers).map((issue) => issue.code);

describe('validateSelectors', () => {
  it('accepts the example of the spec', () => {
    expect(issuesOf(SEL + ARRAY)).toEqual([]);
  });

  it('accepts a flat banked array and two arrays sharing one selector field', () => {
    const flat = `
    - name: SAMPLES
      offset: 0x80
      count: 16
      stride: 4
      selector: SEL.INDEX
      fields:
        - name: V
          bits: '[7:0]'
`;
    expect(issuesOf(SEL + ARRAY + flat)).toEqual([]);
  });

  it('accepts an element register right below the stride', () => {
    const tight = ARRAY.replace('offset: 4\n          access', 'offset: 12\n          access');
    expect(issuesOf(SEL + tight)).toEqual([]);
  });

  it('1. rejects a selector on a register that is not an array', () => {
    const plain = `
    - name: PLAIN
      offset: 0x10
      selector: SEL.INDEX
`;
    const [issue] = issuesOf(SEL + plain);
    expect(issue).toMatchObject({
      code: 'selector.notArray',
      path: ['addressBlocks', 0, 'registers', 1],
    });
    expect(issue.message).toMatch(/count.*remove the selector/);
  });

  it('1. rejects a selector on a group with count 1', () => {
    const single = ARRAY.replace('count: 12', 'count: 1');
    expect(codes(SEL + single)).toEqual(['selector.notArray']);
  });

  it('2. rejects a selector on an array inside another array', () => {
    const nested = `
    - name: OUTER
      offset: 0x100
      count: 4
      stride: 64
      registers:
        - name: INNER
          offset: 0
          count: 2
          stride: 4
          selector: SEL.INDEX
`;
    const [issue] = issuesOf(SEL + nested);
    expect(issue).toMatchObject({
      code: 'selector.nested',
      path: ['addressBlocks', 0, 'registers', 1, 'registers', 0],
    });
  });

  it('accepts a banked array inside a group with count 1', () => {
    const grouped = `
    - name: GRP
      offset: 0x100
      count: 1
      stride: 64
      registers:
        - name: INNER
          offset: 0
          count: 4
          stride: 4
          selector: SEL.INDEX
`;
    expect(issuesOf(SEL + grouped)).toEqual([]);
  });

  it.each(['SEL', 'SEL.', '.INDEX', 'SEL.INDEX.X', 'SEL INDEX'])(
    '3. rejects the malformed reference %p',
    (selector) => {
      const text = ARRAY.replace('SEL.INDEX', `'${selector}'`);
      const [issue] = issuesOf(SEL + text);
      expect(issue.code).toBe('selector.malformed');
      expect(issue.message).toContain('REGISTER.FIELD');
    }
  );

  describe('4. the selector register', () => {
    const reasonOf = (registers: string) => {
      const [issue] = issuesOf(registers);
      expect(issue.code).toBe('selector.register');
      return issue.message;
    };

    it('is missing', () => {
      expect(reasonOf(ARRAY)).toContain('SEL does not exist in address block REGS');
    });

    it('is an array', () => {
      const array = SEL.replace('offset: 0x00', 'offset: 0x00\n      count: 2\n      stride: 4');
      expect(reasonOf(array + ARRAY)).toContain('is a register array');
    });

    it('is a group', () => {
      const group = `
    - name: SEL
      offset: 0x00
      count: 1
      registers:
        - name: X
          offset: 0
`;
      expect(reasonOf(group + ARRAY)).toContain('is a register group');
    });

    it('is inside a group', () => {
      const inside = `
    - name: GRP
      offset: 0x00
      count: 1
      registers:
        - name: SEL
          offset: 0
          fields:
            - name: INDEX
              bits: '[3:0]'
`;
      expect(reasonOf(inside + ARRAY)).toContain('is inside the group GRP');
    });
  });

  it('5. rejects a selector field that does not exist', () => {
    const text = ARRAY.replace('SEL.INDEX', 'SEL.MISSING');
    const [issue] = issuesOf(SEL + text);
    expect(issue.code).toBe('selector.field');
    expect(issue.message).toContain('no field MISSING');
  });

  it('6. rejects a selector field that is not read-write', () => {
    const text = ARRAY.replace('SEL.INDEX', 'SEL.RO');
    expect(codes(SEL + text)).toContain('selector.access');
    const writeOnly = SEL.replace('access: read-write', 'access: write-only');
    expect(codes(writeOnly + ARRAY)).toEqual(['selector.access']);
  });

  it('6. accepts the rw alias and a field without access', () => {
    expect(issuesOf(SEL.replace('read-write', 'rw') + ARRAY)).toEqual([]);
    expect(issuesOf(SEL.replace('          access: read-write\n', '') + ARRAY)).toEqual([]);
  });

  it('7. rejects a selector field too narrow for count and names the needed width', () => {
    const narrow = SEL.replace("'[3:0]'", "'[2:0]'");
    const [issue] = issuesOf(narrow + ARRAY);
    expect(issue.code).toBe('selector.width');
    expect(issue.message).toContain('3 bit(s) wide but 12 instances need at least 4');
  });

  it('7. accepts count equal to 2^width', () => {
    expect(issuesOf(SEL + ARRAY.replace('count: 12', 'count: 16'))).toEqual([]);
    expect(codes(SEL + ARRAY.replace('count: 12', 'count: 17'))).toEqual(['selector.width']);
  });

  it('8. rejects an element register at or beyond the stride', () => {
    const [issue] = issuesOf(
      SEL + ARRAY.replace('offset: 4\n          access', 'offset: 16\n          access')
    );
    expect(issue).toMatchObject({
      code: 'selector.stride',
      path: ['addressBlocks', 0, 'registers', 1],
    });
    expect(issue.message).toContain('offset 16');
    expect(issue.message).toContain('stride 16');
  });

  it('8. rejects an element register that starts inside the window but ends beyond it', () => {
    const [issue] = issuesOf(
      SEL + ARRAY.replace('offset: 4\n          access', 'offset: 14\n          access')
    );
    expect(issue).toMatchObject({ code: 'selector.stride' });
    expect(issue.message).toContain('4 byte(s) at offset 14');
    expect(issue.message).toContain('ends at byte 18');
    expect(issue.message).toContain('raise stride to at least 18');
  });

  it('8. takes the width of the element register into account', () => {
    const wide = (stride: number) => `
    - name: CH
      offset: 0x40
      count: 4
      stride: ${stride}
      selector: SEL.INDEX
      registers:
        - name: DATA
          offset: 0
          size: 64
`;
    const [issue] = issuesOf(SEL + wide(4));
    expect(issue).toMatchObject({ code: 'selector.stride' });
    expect(issue.message).toContain('8 byte(s) at offset 0');
    expect(issue.message).toContain('raise stride to at least 8');
    expect(issuesOf(SEL + wide(8))).toEqual([]);
  });

  it('8. uses the default width of the block for an element register without a size', () => {
    const text = `
- name: CSR
  addressBlocks:
    - name: REGS
      baseAddress: 0
      defaultRegWidth: 64
      registers:
        - name: SEL
          offset: 0
          size: 0
          fields:
            - { name: INDEX, bits: '[3:0]', access: read-write }
        - name: CH
          offset: 0x40
          count: 4
          stride: 4
          selector: SEL.INDEX
          registers:
            - name: DATA
              offset: 0
              size: 0
`;
    expect(validateSelectors(parseMemoryMap(text).map.addressBlocks).map((i) => i.code)).toEqual([
      'selector.stride',
    ]);
  });

  it('8. counts the instances of an array nested in the element', () => {
    const inner = `
    - name: CH
      offset: 0x40
      count: 4
      stride: 8
      selector: SEL.INDEX
      registers:
        - name: TAP
          offset: 0
          count: 3
          stride: 4
`;
    expect(codes(SEL + inner)).toEqual(['selector.stride']);
  });

  it('reports each problem of one array', () => {
    const text = ARRAY.replace('SEL.INDEX', 'SEL.RO').replace('count: 12', 'count: 300');
    expect(codes(SEL + text).sort()).toEqual(['selector.access', 'selector.width']);
  });

  it('reports nothing for a map without selector', () => {
    expect(issuesOf(SEL)).toEqual([]);
  });
});

describe('selector helpers', () => {
  it('selectorWidthFor is the width that holds count - 1', () => {
    expect([2, 3, 4, 5, 12, 16, 17].map(selectorWidthFor)).toEqual([1, 2, 2, 3, 4, 4, 5]);
  });

  it('blocksHaveSelector finds a selector at any depth', () => {
    const doc = (registers: string) =>
      parseMemoryMap(
        `- name: M\n  addressBlocks:\n    - name: B\n      baseAddress: 0\n      registers:\n${registers.replace(/^(?=.)/gm, '    ')}\n`
      ).map.addressBlocks;
    expect(blocksHaveSelector(doc(SEL + ARRAY))).toBe(true);
    expect(blocksHaveSelector(doc(SEL))).toBe(false);
    expect(
      blocksHaveSelector(
        doc(
          '    - name: G\n      offset: 0\n      count: 1\n      registers:\n        - name: A\n          offset: 0\n          count: 2\n          selector: S.F\n'
        )
      )
    ).toBe(true);
  });
});

describe('selectorCandidates', () => {
  const blockOf = (registers: string) =>
    parseMemoryMap(`
- name: CSR
  addressBlocks:
    - name: REGS
      baseAddress: 0
      registers:
${registers.replace(/^(?=.)/gm, '    ')}
`).map.addressBlocks[0];

  it('lists the read-write fields wide enough for count - 1 of plain registers', () => {
    const block = blockOf(`${SEL}
    - name: WIDE
      offset: 0x04
      fields:
        - name: IDX
          bits: '[1:0]'
          access: rw
        - name: NARROW
          bits: '[2]'
          access: read-write
`);
    expect(selectorCandidates(block, 12)).toEqual(['SEL.INDEX']);
    expect(selectorCandidates(block, 4)).toEqual(['SEL.INDEX', 'WIDE.IDX']);
    expect(selectorCandidates(block, 2)).toEqual(['SEL.INDEX', 'WIDE.IDX', 'WIDE.NARROW']);
  });

  it('leaves out read-only fields', () => {
    expect(selectorCandidates(blockOf(SEL), 2)).not.toContain('SEL.RO');
  });

  it('leaves out arrays, register groups and registers inside a group', () => {
    const block = blockOf(`${SEL}
    - name: ARR
      offset: 0x10
      count: 4
      stride: 4
      fields:
        - name: F
          bits: '[7:0]'
          access: read-write
    - name: GRP
      offset: 0x20
      registers:
        - name: INNER
          offset: 0
          fields:
            - name: F
              bits: '[7:0]'
              access: read-write
`);
    expect(selectorCandidates(block, 4)).toEqual(['SEL.INDEX']);
  });

  it('offers exactly the selectors validateSelectors accepts', () => {
    const registers = `${SEL}
    - name: WIDE
      offset: 0x04
      fields:
        - name: IDX
          bits: '[1:0]'
          access: rw
`;
    const block = blockOf(registers);
    for (const count of [2, 4, 12]) {
      const accepted = ['SEL.INDEX', 'SEL.RO', 'WIDE.IDX'].filter(
        (ref) =>
          issuesOf(`${registers}
    - name: CH
      offset: 0x40
      count: ${count}
      stride: 4
      selector: ${ref}
      fields:
        - name: F
          bits: '[7:0]'
`).length === 0
      );
      expect(selectorCandidates(block, count).filter((ref) => ref !== 'SEL.RO')).toEqual(accepted);
    }
  });
});
