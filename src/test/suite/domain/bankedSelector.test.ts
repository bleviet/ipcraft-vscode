import * as fs from 'fs';
import * as path from 'path';
import Ajv from 'ajv';
import { parseMemoryMap } from '../../../domain/parse';
import { serializeMemoryMap } from '../../../domain/serialize';

const MEMORY_MAP_SCHEMA_PATH = path.resolve(
  __dirname,
  '../../../../ipcraft-spec/schemas/memory_map.schema.json'
);

const MAP = `
- name: CSR
  addressBlocks:
    - name: REGS
      baseAddress: 0
      registers:
        - name: SEL
          offset: 0
          fields:
            - name: INDEX
              bits: '[3:0]'
              access: read-write
        - name: CHANNEL
          offset: 0x40
          count: 12
          stride: 16
          selector: SEL.INDEX
          registers:
            - name: GAIN
              offset: 0
        - name: AFTER
        - name: DIRECT
          count: 4
          stride: 8
        - name: LAST
`;

function parsed() {
  return parseMemoryMap(MAP);
}

describe('selector in the domain model', () => {
  it('keeps the selector of an array', () => {
    const channel = parsed().map.addressBlocks[0].registers.find((r) => r.name === 'CHANNEL');
    expect(channel).toMatchObject({ count: 12, stride: 16, selector: 'SEL.INDEX' });
  });

  it('keeps a selector on a register that is not an array so that it can be reported', () => {
    const doc = parseMemoryMap(
      '- name: M\n  addressBlocks:\n    - name: B\n      registers:\n        - name: R\n          selector: S.F\n'
    );
    expect(doc.map.addressBlocks[0].registers[0].selector).toBe('S.F');
  });

  it('drops an empty selector', () => {
    const doc = parseMemoryMap(
      "- name: M\n  addressBlocks:\n    - name: B\n      registers:\n        - name: R\n          count: 2\n          selector: ''\n"
    );
    expect(doc.map.addressBlocks[0].registers[0]).not.toHaveProperty('selector');
  });

  it('assigns the offset after a banked array one window after it, after a direct array count windows', () => {
    const registers = parsed().map.addressBlocks[0].registers;
    const offset = (name: string) => registers.find((r) => r.name === name)?.offset;
    expect(offset('CHANNEL')).toBe(0x40);
    expect(offset('AFTER')).toBe(0x40 + 16);
    expect(offset('DIRECT')).toBe(0x40 + 16 + 4);
    expect(offset('LAST')).toBe(0x40 + 16 + 4 + 4 * 8);
  });

  it('round-trips the selector to the schema-valid YAML object', () => {
    const doc = parsed();
    const out = serializeMemoryMap(doc.map, doc.rootStyle) as Array<{
      addressBlocks: Array<{ registers: Array<Record<string, unknown>> }>;
    }>;
    const channel = out[0].addressBlocks[0].registers.find((r) => r.name === 'CHANNEL');
    expect(channel).toMatchObject({ count: 12, stride: 16, selector: 'SEL.INDEX' });
    expect(channel).not.toHaveProperty('rowId');

    const schema = JSON.parse(fs.readFileSync(MEMORY_MAP_SCHEMA_PATH, 'utf8'));
    const validate = new Ajv({ strict: false, allowUnionTypes: true }).compile({
      ...schema,
      $defs: schema.items?.$defs,
    });
    expect(validate(out)).toBe(true);
  });

  it('serialization drops a nil or empty selector and keeps a map without selector unchanged', () => {
    const doc = parsed();
    const register = doc.map.addressBlocks[0].registers.find((r) => r.name === 'CHANNEL');
    for (const cleared of [undefined, '']) {
      if (register) {
        register.selector = cleared;
      }
      const out = serializeMemoryMap(doc.map, doc.rootStyle) as Array<{
        addressBlocks: Array<{ registers: Array<Record<string, unknown>> }>;
      }>;
      const channel = out[0].addressBlocks[0].registers.find((r) => r.name === 'CHANNEL');
      expect(channel).not.toHaveProperty('selector');
    }
  });

  it('re-parsing the serialized map gives the same selector and offsets', () => {
    const doc = parsed();
    const out = serializeMemoryMap(doc.map, doc.rootStyle);
    const again = parseMemoryMap(JSON.stringify(out));
    expect(again.map.addressBlocks[0].registers.map((r) => [r.name, r.offset, r.selector])).toEqual(
      doc.map.addressBlocks[0].registers.map((r) => [r.name, r.offset, r.selector])
    );
  });
});
