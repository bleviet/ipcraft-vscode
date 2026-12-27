/** Turns the recorded values of a signal into text. */

import type {
  WaveEnum,
  WaveSignalData,
  WaveVar,
  WaveWords,
} from '../../../shared/messages/waveform';

export const RADICES = ['hex', 'binary', 'unsigned', 'signed', 'ascii'] as const;
export type Radix = (typeof RADICES)[number];

const ZERO = '0'.charCodeAt(0);
const ONE = '1'.charCodeAt(0);
const WEAK_ONE = 'h'.charCodeAt(0);
const BYTE_HEX = Array.from({ length: 256 }, (_, byte) => byte.toString(16).padStart(2, '0'));

/** Character code of a bit; bit 0 is the most significant one. */
function bitCode(data: WaveWords, index: number, bit: number): number {
  if (data.kind === 'logic') {
    return data.values[index * data.width + bit];
  }
  const size = Math.ceil(data.width / 8);
  // The value ends at the end of its last byte.
  const at = bit + 8 * size - data.width;
  return ZERO + ((data.values[index * size + (at >> 3)] >> (7 - (at & 7))) & 1);
}

/** Some bits of a word as a word of their own; those above its width are 0. */
export function sliceWord(words: WaveWords, index: number, lsb: number, width: number): WaveWords {
  const values = new Uint8Array(width).fill(ZERO);
  for (let bit = lsb; bit < Math.min(lsb + width, words.width); bit++) {
    values[width - 1 - (bit - lsb)] = bitCode(words, index, words.width - 1 - bit);
  }
  return { kind: 'logic', width, values };
}

/** The bits from `first` to the least significant one, a character each. */
export function bitsOf(data: WaveWords, index: number, first = 0): string {
  let bits = '';
  for (let bit = first; bit < data.width; bit++) {
    bits += String.fromCharCode(bitCode(data, index, bit));
  }
  return bits;
}

/** A digit with a bit that is not 0 or 1 shows that state if its bits agree, else `x`. */
function hexDigit(bits: Uint8Array, first: number, end: number): string {
  let digit = 0;
  for (let at = first; at < end; at++) {
    if (bits[at] !== ZERO && bits[at] !== ONE) {
      const agree = bits.subarray(first, end).every((bit) => bit === bits[at]);
      return agree ? String.fromCharCode(bits[at]) : 'x';
    }
    digit = 2 * digit + bits[at] - ZERO;
  }
  return digit.toString(16);
}

function toHex(data: WaveWords, index: number): string {
  const length = Math.ceil(data.width / 4);
  let hex = '';
  if (data.kind === 'binary') {
    const size = Math.ceil(data.width / 8);
    for (let at = index * size; at < (index + 1) * size; at++) {
      hex += BYTE_HEX[data.values[at]];
    }
    return hex.slice(hex.length - length);
  }
  const start = index * data.width;
  const last = start + data.width;
  for (let end = last - 4 * (length - 1); end <= last; end += 4) {
    hex += hexDigit(data.values, Math.max(start, end - 4), end);
  }
  return hex;
}

/** One character per byte; a dot for what cannot be printed. */
function bitsToAscii(bits: string): string {
  const bytes = bits.padStart(Math.max(1, Math.ceil(bits.length / 8)) * 8, '0');
  return bytes.replace(/.{8}/g, (byte) => {
    const code = parseInt(byte, 2);
    return code >= 0x20 && code < 0x7f ? String.fromCharCode(code) : '.';
  });
}

/**
 * The first bit that the size of a number depends on: the one after its leading zeros, or after
 * its repeated sign bits.
 */
function firstSignificantBit(data: WaveWords, index: number, radix: Radix): number {
  const lead = radix === 'signed' ? bitCode(data, index, 0) : ZERO;
  let bit = 0;
  while (bit < data.width && bitCode(data, index, bit) === lead) {
    bit += 1;
  }
  return bit;
}

/** A value as a number or as characters, or in binary when a bit is not 0 or 1. */
function formatNumber(data: WaveWords, index: number, radix: Radix): string {
  const bits = bitsOf(data, index, firstSignificantBit(data, index, radix));
  const sign = bitCode(data, index, 0);
  if (!/^[01]*$/.test(bits) || (sign !== ZERO && sign !== ONE)) {
    return bitsOf(data, index);
  }
  if (radix === 'ascii') {
    return bitsToAscii(bits);
  }
  const value = BigInt(`0b0${bits}`);
  const isNegative = radix === 'signed' && sign === ONE;
  return (isNegative ? value - (BigInt(1) << BigInt(bits.length)) : value).toString();
}

/** A value of a vector. One with unknown bits shows these. */
export function formatVector(data: WaveWords, index: number, radix: Radix): string {
  if (data.width === 1 || radix === 'binary') {
    return bitsOf(data, index);
  }
  return radix === 'hex' ? toHex(data, index) : formatNumber(data, index, radix);
}

/** The least number of characters `formatVector` gives, found without formatting. */
function minVectorLength(data: WaveWords, index: number, radix: Radix): number {
  if (radix === 'binary') {
    return data.width;
  }
  if (radix === 'hex') {
    return Math.ceil(data.width / 4);
  }
  // A number of n significant bits is at least 2^(n - 1).
  const bits = data.width - firstSignificantBit(data, index, radix);
  const digits =
    radix === 'ascii' ? Math.ceil(bits / 8) : Math.floor((bits - 1) * Math.log10(2)) + 1;
  return Math.max(1, digits);
}

/** The literals of an enum by bit string, spelled like `bitsOf` spells them. */
function enumLiterals(waveEnum: WaveEnum, width: number): Map<string, string> {
  return new Map(
    Object.entries(waveEnum.labels).map(([bits, literal]) => [
      bits.toLowerCase().padStart(width, '0'),
      literal,
    ])
  );
}

/** The values of one signal as text. */
export interface ValueTexts {
  text: (index: number) => string;
  /** The text when it has at most `maxLength` characters, else null, without building long ones. */
  shortText: (index: number, maxLength: number) => string | null;
}

/** Values whose text is kept, more than one row can show at a time. */
const MAX_KEPT = 2000;

/** Computes `read` once per index, as long as not too many are kept. */
export function keepRecent<T>(read: (index: number) => T): (index: number) => T {
  const kept = new Map<number, T>();
  return (index) => {
    let value = kept.get(index);
    if (value === undefined) {
      value = read(index);
      if (kept.size === MAX_KEPT) {
        kept.clear();
      }
      kept.set(index, value);
    }
    return value;
  };
}

export function createValueTexts(
  data: WaveSignalData,
  variable: WaveVar,
  enums: WaveEnum[],
  radix: Radix
): ValueTexts {
  const literals =
    variable.enumId === undefined || radix === 'binary'
      ? undefined
      : enumLiterals(enums[variable.enumId], variable.width);
  const text = keepRecent((index) => {
    switch (data.kind) {
      case 'binary':
      case 'logic':
        return literals?.get(bitsOf(data, index)) ?? formatVector(data, index, radix);
      case 'real':
        return String(data.values[index]);
      case 'string':
        return data.values[index];
      case 'event':
        return '';
    }
  });
  const minLength = keepRecent((index) =>
    !literals && (data.kind === 'binary' || data.kind === 'logic')
      ? minVectorLength(data, index, radix)
      : 0
  );
  return {
    text,
    shortText: (index, maxLength) => {
      const short = minLength(index) <= maxLength ? text(index) : null;
      return short !== null && short.length <= maxLength ? short : null;
    },
  };
}

/** Whether a known one-bit value is high. */
export function isHigh(data: WaveSignalData, index: number): boolean {
  if (data.kind === 'binary') {
    return data.values[index] === 1;
  }
  return data.kind === 'logic' && (data.values[index] === ONE || data.values[index] === WEAK_ONE);
}
