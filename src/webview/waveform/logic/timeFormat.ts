import type { WaveTimescale } from '../../../shared/messages/waveform';

interface TimeUnit {
  symbol: string;
  exponent: number;
}

const TIME_UNITS: TimeUnit[] = [
  { symbol: 's', exponent: 0 },
  { symbol: 'ms', exponent: -3 },
  { symbol: 'µs', exponent: -6 },
  { symbol: 'ns', exponent: -9 },
  { symbol: 'ps', exponent: -12 },
  { symbol: 'fs', exponent: -15 },
  { symbol: 'as', exponent: -18 },
  { symbol: 'zs', exponent: -21 },
];

const FREQUENCY_UNITS: { symbol: string; scale: number }[] = [
  { symbol: 'THz', scale: 1e12 },
  { symbol: 'GHz', scale: 1e9 },
  { symbol: 'MHz', scale: 1e6 },
  { symbol: 'kHz', scale: 1e3 },
  { symbol: 'Hz', scale: 1 },
];

/** What a number of steps of one timescale is multiplied by for another. */
export function stepRatio(from: WaveTimescale, to: WaveTimescale): number {
  const exponent = from.exponent - to.exponent;
  // Only the powers with a positive exponent are exact.
  return exponent >= 0
    ? (from.factor * 10 ** exponent) / to.factor
    : from.factor / (to.factor * 10 ** -exponent);
}

/** The largest unit in which `steps` is at least 1. */
export function fittingUnit(steps: number, timescale: WaveTimescale): TimeUnit {
  const digits = (BigInt(Math.abs(steps)) * BigInt(timescale.factor)).toString();
  const magnitude = digits.length - 1 + timescale.exponent;
  return (
    TIME_UNITS.find((unit) => digits !== '0' && unit.exponent <= magnitude) ??
    TIME_UNITS.find((unit) => unit.exponent <= timescale.exponent) ??
    TIME_UNITS[TIME_UNITS.length - 1]
  );
}

/** The exact time in `unit` (by default the fitting one), without trailing zeros: `1.25 µs`. */
export function formatTime(
  steps: number,
  timescale: WaveTimescale,
  unit: TimeUnit = fittingUnit(steps, timescale)
): string {
  const digits = (BigInt(Math.abs(steps)) * BigInt(timescale.factor)).toString();
  const shift = timescale.exponent - unit.exponent;
  const sign = steps < 0 ? '-' : '';
  if (shift >= 0) {
    return `${sign}${digits === '0' ? '0' : digits + '0'.repeat(shift)} ${unit.symbol}`;
  }
  const padded = digits.padStart(1 - shift, '0');
  const fraction = padded.slice(shift).replace(/0+$/, '');
  return `${sign}${padded.slice(0, shift)}${fraction && `.${fraction}`} ${unit.symbol}`;
}

/** The frequency whose period is `steps`, with up to so many digits. */
export function formatFrequency(steps: number, timescale: WaveTimescale, digits = 6): string {
  const exact = 1 / (Math.abs(steps) * timescale.factor * 10 ** timescale.exponent);
  // Before the unit is found: 999.99 kHz with four digits is 1 MHz.
  const hertz = Number(exact.toPrecision(digits));
  const unit =
    FREQUENCY_UNITS.find(({ scale }) => hertz >= scale * (1 - 1e-9)) ??
    FREQUENCY_UNITS[FREQUENCY_UNITS.length - 1];
  return `${Number((hertz / unit.scale).toPrecision(digits))} ${unit.symbol}`;
}
