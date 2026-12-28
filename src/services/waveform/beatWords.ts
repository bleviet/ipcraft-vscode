import type { WaveSignalData, WaveWords } from '../../shared/messages/waveform';

export type BitSignal = Extract<WaveSignalData, { kind: 'binary' | 'logic' }>;

export function isBitSignal(signal: WaveSignalData | undefined): signal is BitSignal {
  return signal?.kind === 'binary' || signal?.kind === 'logic';
}

const [ZERO, ONE, UNKNOWN] = [...'01x'].map((letter) => letter.charCodeAt(0));
const HIGH = 'h'.charCodeAt(0);
const LOW = 'l'.charCodeAt(0);

const wordBytes = (kind: WaveWords['kind'], width: number): number =>
  kind === 'binary' ? Math.ceil(width / 8) : width;

/** The character of a bit of word `index`, counted from the least significant. */
function bitOf(words: WaveWords, index: number, bit: number): number {
  const end = (index + 1) * wordBytes(words.kind, words.width);
  return words.kind === 'binary'
    ? ZERO + ((words.values[end - 1 - (bit >> 3)] >> (bit & 7)) & 1)
    : words.values[end - 1 - bit];
}

/** `1` or `h`. */
export function isHigh(signal: BitSignal, index: number): boolean {
  if (index < 0) {
    return false;
  }
  const bit = bitOf(signal, index, 0);
  return bit === ONE || bit === HIGH;
}

/** `0` or `l`. */
export function isLow(signal: BitSignal, index: number): boolean {
  if (index < 0) {
    return false;
  }
  const bit = bitOf(signal, index, 0);
  return bit === ZERO || bit === LOW;
}

/** The unsigned value of some bits of a word, 0 above its width; undefined with an unknown bit. */
export function readBits(
  words: WaveWords,
  index: number,
  lsb: number,
  width: number
): number | undefined {
  let value = 0;
  for (let bit = Math.min(lsb + width, words.width) - 1; bit >= lsb; bit--) {
    const letter = bitOf(words, index, bit);
    if (letter !== ZERO && letter !== ONE && letter !== HIGH && letter !== LOW) {
      return undefined;
    }
    value = value * 2 + (letter === ONE || letter === HIGH ? 1 : 0);
  }
  return value;
}

/** For each of the ascending times the index of the last change before it, -1 without one. */
function changesBefore({ times }: BitSignal, before: Float64Array): Int32Array {
  let change = -1;
  return Int32Array.from(before, (time) => {
    while (change + 1 < times.length && times[change + 1] < time) {
      change++;
    }
    return change;
  });
}

/**
 * The words with one bit per character, big-endian; undefined when a bit is not 0 or 1. The loops
 * over the characters matter: a stream may have a million words of a thousand bits.
 */
function packWords({ values, width }: BitSignal, changes: Int32Array): Uint8Array | undefined {
  const bytes = wordBytes('binary', width);
  const packed = new Uint8Array(changes.length * bytes);
  let to = 0;
  for (const change of changes) {
    let from = change * width;
    const end = from + width;
    // The first byte has the bits left over from whole bytes.
    let byteEnd = end - (bytes - 1) * 8;
    while (from < end) {
      let byte = 0;
      for (; from < byteEnd; from++) {
        const bit = values[from] - ZERO;
        if (bit !== 0 && bit !== 1) {
          return undefined;
        }
        byte = byte * 2 + bit;
      }
      packed[to++] = byte;
      byteEnd += 8;
    }
  }
  return packed;
}

/** The words of a two-state signal with one character per bit; `x` before the first change. */
function spellWords({ values, width }: BitSignal, changes: Int32Array): Uint8Array {
  const bytes = wordBytes('binary', width);
  const spelled = new Uint8Array(changes.length * width).fill(UNKNOWN);
  changes.forEach((change, index) => {
    if (change >= 0) {
      let to = index * width;
      const last = (change + 1) * bytes - 1;
      for (let bit = width - 1; bit >= 0; bit--) {
        spelled[to++] = ZERO + ((values[last - (bit >> 3)] >> (bit & 7)) & 1);
      }
    }
  });
  return spelled;
}

/** The words as the signal has them; `x` before the first change of a `logic` signal. */
function copyWords({ values, width, kind }: BitSignal, changes: Int32Array): Uint8Array {
  const bytes = wordBytes(kind, width);
  const copied = new Uint8Array(changes.length * bytes);
  changes.forEach((change, index) => {
    if (change < 0) {
      copied.fill(UNKNOWN, index * bytes, (index + 1) * bytes);
    } else {
      copied.set(values.subarray(change * bytes, (change + 1) * bytes), index * bytes);
    }
  });
  return copied;
}

/**
 * The values just before each of the ascending times. They are `binary` when all of them have two
 * states, also if the signal has others elsewhere: data is often `x` while it is not valid.
 */
export function wordsBefore(signal: BitSignal, before: Float64Array): WaveWords {
  const { width } = signal;
  const changes = changesBefore(signal, before);
  // The indices ascend, so the first one tells whether a time lies before the first change.
  const isKnown = changes.length === 0 || changes[0] >= 0;
  if (signal.kind === 'binary') {
    return isKnown
      ? { kind: 'binary', width, values: copyWords(signal, changes) }
      : { kind: 'logic', width, values: spellWords(signal, changes) };
  }
  const packed = isKnown ? packWords(signal, changes) : undefined;
  return packed
    ? { kind: 'binary', width, values: packed }
    : { kind: 'logic', width, values: copyWords(signal, changes) };
}
