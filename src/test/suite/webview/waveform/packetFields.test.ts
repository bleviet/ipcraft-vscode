import * as fs from 'fs';
import * as path from 'path';
import * as yaml from 'yaml';
import type { WaveWords } from '../../../../shared/messages/waveform';
import { decode, type BeatInput, type DecodedField } from '../../../../shared/packetFormat/decode';
import { isSameSignal } from '../../../../shared/packetFormat/sectionCount';
import type { ResolvedPacketDocument } from '../../../../shared/packetFormat/types';
import { createFieldText } from '../../../../webview/waveform/logic/fieldText';
import { packetFields, type PacketField } from '../../../../webview/waveform/logic/packetFields';
import { bitsOf, sliceWord } from '../../../../webview/waveform/logic/valueFormat';
import { field, format, section } from './packetData';

const show = (fields: readonly PacketField[]): unknown[] =>
  fields.map(({ path: name, lsb, width, members }) =>
    members.length > 0 ? [name, lsb, width, show(members)] : [name, lsb, width]
  );

describe('the fields of a format', () => {
  it('come in its order, with those of other signals, without the reserved ones', () => {
    const fields = packetFields(
      format(
        section('header', {
          data: [field('kind', 0, 4), field('unused', 4, 4, { type: 'reserved' })],
          TUSER: [field('first', 0, 1)],
        }),
        section('body', { data: [field('word', 0, 16)] }, 'untilLast')
      )
    );
    expect(show(fields)).toEqual([
      ['kind', 0, 4],
      ['first', 0, 1],
      ['word', 0, 16],
    ]);
    expect(fields.map((each) => [each.section, each.signal])).toEqual([
      [0, 'data'],
      [0, 'TUSER'],
      [1, 'data'],
    ]);
  });

  it('give a row to each element of an array, and place its sub-fields', () => {
    const inner = [field('low', 4, 2), field('gap', 6, 1, { type: 'reserved' })];
    const pair = field('pair', 4, 4, { array: { count: 2, stride: 8 }, fields: inner });
    expect(show(packetFields(format(section('all', { data: [pair] }))))).toEqual([
      [
        'pair',
        4,
        12,
        [
          ['pair[0]', 4, 4, [['pair[0].low', 4, 2]]],
          ['pair[1]', 12, 4, [['pair[1].low', 12, 2]]],
        ],
      ],
    ]);
  });
});

const word = (value: number | bigint, width: number): WaveWords => ({
  kind: 'logic',
  width,
  values: Uint8Array.from(BigInt(value).toString(2).padStart(width, '0'), (c) => c.charCodeAt(0)),
});

describe('the text of a field', () => {
  const text = (value: number, width: number, more: Parameters<typeof field>[3]) =>
    createFieldText(field('f', 0, width, more))(word(value, width));

  it('is decimal without anything else', () => {
    expect(text(200, 8, {})).toBe('200');
    expect(text(200, 8, { type: 'int' })).toBe('-56');
  });

  it('has only the digits that the scale can produce, and the unit', () => {
    expect(text(574, 16, { scale: 0.001, unit: 'V' })).toBe('0.574 V');
    expect(text(0xfff, 12, { type: 'int', scale: 0.0625, unit: 'C' })).toBe('-0.0625 C');
    expect(text(8, 8, { scale: 0.5 })).toBe('4');
    expect(text(3, 8, { scale: 0.1, offsetValue: -0.25 })).toBe('0.05');
    expect(text(3, 8, { scale: 1e-7 })).toBe('0.0000003');
    expect(text(100, 8, { scale: 10 })).toBe('1000');
    expect(text(7, 8, { unit: 'ns' })).toBe('7 ns');
  });

  it('has no negative zero, which rounding can give', () => {
    expect(text(100, 8, { scale: 0.57, offsetValue: -57 })).toBe('0');
    expect(text(0, 8, { scale: -1 })).toBe('0');
    expect(text(99, 8, { scale: 0.57, offsetValue: -57, unit: 'V' })).toBe('-0.57 V');
  });

  it('is the name of an enum, a boolean or bytes', () => {
    const values = { 1: { name: 'ON', description: '' } };
    const plain = { name: 'e', flags: false, description: '', values };
    expect(text(1, 2, { enum: plain })).toBe('ON');
    expect(text(2, 2, { enum: plain })).toBe('2');
    expect(text(3, 2, { enum: { ...plain, flags: true } })).toBe('ON|0x2');
    expect(text(1, 1, { type: 'bool' })).toBe('true');
    expect(text(0xadde, 16, { type: 'bytes' })).toBe('de ad');
  });

  it('lists the elements of an array', () => {
    const definition = field('f', 0, 8, { array: { count: 2, stride: 8 } });
    expect(createFieldText(definition)(word(0x0201, 16))).toBe('1, 2');
  });

  it('shows unknown bits as other rows do, and weak ones as known', () => {
    const logic = (bits: string): WaveWords => ({
      kind: 'logic',
      width: bits.length,
      values: Uint8Array.from(bits, (c) => c.charCodeAt(0)),
    });
    const show4 = createFieldText(field('f', 0, 8, { type: 'int', scale: 0.5 }));
    expect(show4(logic('0001xxxx'))).toBe('1x');
    expect(show4(logic('zzzzzzzz'))).toBe('zz');
    expect(show4(logic('llllhhll'))).toBe('6');
  });
});

describe('conformance vectors', () => {
  const dir = path.resolve(__dirname, '../../../../../ipcraft-spec/examples/packet_formats');
  interface Vectors {
    resolved: string;
    cases: { name: string; format: string; beats: BeatInput[] }[];
  }
  const read = (file: string): string => fs.readFileSync(path.join(dir, file), 'utf8');

  /** The value of the decoder as it is, to compare apart from the way it is written. */
  const valueText = ({ text, value, defn, elements }: DecodedField): string | number => {
    if (elements.length > 0) {
      return elements.map((each) => String(valueText(each))).join(', ');
    }
    if (value instanceof Uint8Array) {
      return (
        text ??
        Buffer.from(value)
          .toString('hex')
          .replace(/..(?=.)/g, '$& ')
      );
    }
    return text ?? `${String(value)}${defn.unit ? ` ${defn.unit}` : ''}`;
  };

  /** The fields as the rows show them, against the same fields of the decoder. */
  function compare(
    fields: readonly PacketField[],
    decoded: (field: PacketField) => DecodedField | undefined,
    wordOf: (signal: string) => WaveWords
  ): number {
    let compared = 0;
    for (const each of fields) {
      const expected = decoded(each);
      if (!expected) {
        throw new Error(`${each.path} is not decoded`);
      }
      const bits = sliceWord(wordOf(each.signal), 0, each.lsb, each.width);
      expect([each.path, BigInt(`0b${bitsOf(bits, 0)}`)]).toEqual([each.path, expected.raw]);
      expect([each.path, createFieldText(each.definition)(bits)]).toEqual([
        each.path,
        valueText(expected),
      ]);
      compared +=
        1 +
        compare(
          each.members,
          ({ name }) =>
            expected.elements.length > 0
              ? expected.elements[Number(name.slice(1, -1))]
              : expected.fields[name],
          wordOf
        );
    }
    return compared;
  }

  const files = fs.readdirSync(dir).filter((file) => file.endsWith('.vectors.yml'));
  const cases = files.flatMap((file) => {
    const vectors = yaml.parse(read(file), { intAsBigInt: true }) as Vectors;
    const { formats } = JSON.parse(read(vectors.resolved)) as ResolvedPacketDocument;
    return (vectors.cases ?? []).map((each) => ({
      name: `${file}: ${each.name}`,
      resolved: formats[each.format],
      frame: each.beats,
    }));
  });

  it.each(cases)('$name', ({ resolved, frame }) => {
    const { sections } = decode(resolved, frame);
    const fields = packetFields(resolved);
    let beat = 0;
    let compared = 0;
    resolved.beats.forEach(({ name }, index) => {
      for (const entry of sections[name] ?? []) {
        const input = frame[beat++];
        const words = typeof input === 'object' ? input : { data: input };
        compared += compare(
          fields.filter((each) => each.section === index),
          (each) => entry[each.name],
          (signal) => {
            const key = Object.keys(words).find((port) => isSameSignal(port, signal));
            return word(key === undefined ? 0 : words[key], 256);
          }
        );
      }
    });
    expect(compared).toBeGreaterThan(1);
  });
});
