import type { WaveSignalData, WaveVar } from '../../../../shared/messages/waveform';
import {
  createValueTexts,
  isHigh,
  type Radix,
} from '../../../../webview/waveform/logic/valueFormat';

const TIMES = Float64Array.from([0]);
const variable = (width: number, enumId?: number): WaveVar => ({
  name: 'v',
  scope: -1,
  signalId: 0,
  width,
  enumId,
});

function logic(bits: string): WaveSignalData {
  const values = Uint8Array.from(bits, (bit) => bit.charCodeAt(0));
  return { signalId: 0, kind: 'logic', width: bits.length, times: TIMES, values };
}

function binary(width: number, bytes: number[]): WaveSignalData {
  return { signalId: 0, kind: 'binary', width, times: TIMES, values: Uint8Array.from(bytes) };
}

const show = (data: WaveSignalData & { width: number }, radix: Radix): string =>
  createValueTexts(data, variable(data.width), [], radix).text(0);

const showBits = (bits: string, radix: Radix) =>
  show(logic(bits) as WaveSignalData & { width: number }, radix);
const showBytes = (width: number, bytes: number[], radix: Radix) =>
  show(binary(width, bytes) as WaveSignalData & { width: number }, radix);

describe('createValueTexts', () => {
  it.each<[Radix, string]>([
    ['hex', '1a5'],
    ['binary', '110100101'],
    ['unsigned', '421'],
    ['signed', '-91'],
    ['ascii', '..'],
  ])('shows a 9-bit two-state and multi-state value as %s', (radix, text) => {
    expect(showBytes(9, [0x01, 0xa5], radix)).toBe(text);
    expect(showBits('110100101', radix)).toBe(text);
  });

  it('reads the value at its index', () => {
    const data = binary(16, [0x12, 0x34, 0xab, 0xcd]);
    expect(createValueTexts(data, variable(16), [], 'hex').text(1)).toBe('abcd');
  });

  it('shows the common state of a hex digit, else x', () => {
    expect(showBits('zzzz0001', 'hex')).toBe('z1');
    expect(showBits('uuuu0z01', 'hex')).toBe('ux');
    expect(showBits('xx0001', 'hex')).toBe('x1');
    expect(showBits('01hhhh', 'hex')).toBe('1h');
  });

  it('falls back to binary for numbers and text with unknown bits', () => {
    for (const radix of ['unsigned', 'signed', 'ascii'] as const) {
      expect(showBits('0000zz01', radix)).toBe('0000zz01');
      expect(showBits('0000hh01', radix)).toBe('0000hh01');
    }
  });

  it('is exact for values wider than 53 bits', () => {
    const ones = Array.from({ length: 16 }, () => 0xff);
    expect(showBytes(128, ones, 'unsigned')).toBe('340282366920938463463374607431768211455');
    expect(showBytes(128, ones, 'signed')).toBe('-1');
    expect(showBytes(64, [0x80, 0, 0, 0, 0, 0, 0, 1], 'signed')).toBe('-9223372036854775807');
  });

  it('shows text without leading zero bytes', () => {
    expect(showBytes(32, [0, 0x4f, 0x4b, 0x0a], 'ascii')).toBe('OK.');
    expect(showBytes(16, [0, 0], 'ascii')).toBe('.');
  });

  it('shows a single bit as it is in every radix', () => {
    expect(showBits('1', 'signed')).toBe('1');
    expect(showBits('u', 'hex')).toBe('u');
  });

  it('shows the literal of an enum except in binary', () => {
    const enums = [{ name: 'state_t', labels: { '0': 'IDLE', '01': 'RUN', XX: 'BAD' } }];
    const format = (data: WaveSignalData, radix: Radix) =>
      createValueTexts(data, variable(2, 0), enums, radix).text(0);
    expect(format(binary(2, [1]), 'hex')).toBe('RUN');
    expect(format(binary(2, [0]), 'signed')).toBe('IDLE');
    expect(format(logic('xx'), 'hex')).toBe('BAD');
    expect(format(binary(2, [1]), 'binary')).toBe('01');
    expect(format(binary(2, [3]), 'hex')).toBe('3');
  });

  it('shows reals, strings and events', () => {
    const format = (data: WaveSignalData) => createValueTexts(data, variable(0), [], 'hex').text(0);
    const base = { signalId: 0, times: TIMES };
    expect(format({ ...base, kind: 'real', values: Float64Array.from([0.1]) })).toBe('0.1');
    expect(format({ ...base, kind: 'string', values: ['read burst'] })).toBe('read burst');
    expect(format({ ...base, kind: 'event' })).toBe('');
  });
});

describe('shortText', () => {
  const texts = (bits: string, radix: Radix) =>
    createValueTexts(logic(bits), variable(bits.length), [], radix);

  it('gives the text only when it fits', () => {
    for (const radix of ['hex', 'binary', 'unsigned', 'signed', 'ascii'] as const) {
      for (const bits of [
        '0'.repeat(20),
        '1'.repeat(20),
        '00000000001010101111',
        'x01z'.repeat(5),
      ]) {
        const { text, shortText } = texts(bits, radix);
        expect(shortText(0, text(0).length)).toBe(text(0));
        expect(shortText(0, text(0).length - 1)).toBeNull();
      }
    }
  });

  it('reads few bits of a wide value that does not fit', () => {
    const data = logic('1'.repeat(1024));
    let reads = 0;
    const counted = new Proxy((data as { values: Uint8Array }).values, {
      get(target, key) {
        reads += 1;
        return target[Number(key)];
      },
    });
    for (const radix of ['hex', 'binary', 'unsigned', 'ascii'] as const) {
      const wide = { ...data, values: counted } as WaveSignalData;
      expect(createValueTexts(wide, variable(1024), [], radix).shortText(0, 40)).toBeNull();
    }
    expect(reads).toBeLessThan(10);
  });

  it('reads a value once', () => {
    const data = logic('0'.repeat(1023) + '1');
    let reads = 0;
    const counted = new Proxy((data as { values: Uint8Array }).values, {
      get(target, key) {
        reads += 1;
        return target[Number(key)];
      },
    });
    const wide = { ...data, values: counted } as WaveSignalData;
    const { shortText } = createValueTexts(wide, variable(1024), [], 'unsigned');
    expect(shortText(0, 40)).toBe('1');
    const first = reads;
    expect(shortText(0, 40)).toBe('1');
    expect(reads).toBe(first);
  });
});

describe('isHigh', () => {
  it('tells high from low', () => {
    expect([logic('1'), logic('h'), binary(1, [1])].every((data) => isHigh(data, 0))).toBe(true);
    expect([logic('0'), logic('l'), binary(1, [0])].some((data) => isHigh(data, 0))).toBe(false);
  });
});
