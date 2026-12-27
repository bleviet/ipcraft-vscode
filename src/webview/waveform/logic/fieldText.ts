/** Shows the bits of a field as its packet format says. The decoder of the format reads them. */

import type { WaveWords } from '../../../shared/messages/waveform';
import { decode, type DecodedField } from '../../../shared/packetFormat/decode';
import type { ResolvedField, ResolvedFormat } from '../../../shared/packetFormat/types';
import { bitsOf, formatVector } from './valueFormat';

const MAX_DIGITS = 100;

/** The number of digits after the point of a number. */
function fractionDigits(value: number): number {
  const [, fraction = '', exponent = '0'] = /^-?\d+(?:\.(\d+))?(?:e([+-]\d+))?$/.exec(
    String(value)
  )!;
  return Math.max(fraction.length - Number(exponent), 0);
}

/** A scaled number with the digits that its scale can produce, so without rounding errors. */
function scaledText(value: number, { scale = 1, offsetValue = 0 }: ResolvedField): string {
  const digits = Math.max(fractionDigits(scale), fractionDigits(offsetValue));
  const fixed = value.toFixed(Math.min(digits, MAX_DIGITS));
  const text = fixed.includes('.') ? fixed.replace(/\.?0+$/, '') : fixed;
  return text === '-0' ? '0' : text;
}

function decodedText({ defn, value, text, elements }: DecodedField): string {
  if (elements.length > 0) {
    return elements.map(decodedText).join(', ');
  }
  if (text !== undefined) {
    return text;
  }
  if (value instanceof Uint8Array) {
    return Array.from(value, (byte) => byte.toString(16).padStart(2, '0')).join(' ');
  }
  if (typeof value === 'boolean') {
    return String(value);
  }
  const number = typeof value === 'number' ? scaledText(value, defn) : String(value);
  return defn.unit ? `${number} ${defn.unit}` : number;
}

/**
 * Makes the function that shows the bits of a field, given as a word of its width. With an unknown
 * bit it shows them like the row of a signal does.
 * @param definition the field at bit 0.
 */
export function createFieldText(definition: ResolvedField): (word: WaveWords) => string {
  const section = 'beat';
  const format: ResolvedFormat = {
    name: definition.name,
    description: '',
    dataWidth: definition.width,
    busTypes: [],
    extends: [],
    beats: [{ name: section, description: '', count: 1, signals: { data: [definition] } }],
  };
  return (word) => {
    const bits = bitsOf(word, 0).replace(/h/g, '1').replace(/l/g, '0');
    if (!/^[01]+$/.test(bits)) {
      return formatVector(word, 0, 'hex');
    }
    const { sections } = decode(format, [BigInt(`0b${bits}`)]);
    return decodedText(sections[section][0][definition.name]);
  };
}
