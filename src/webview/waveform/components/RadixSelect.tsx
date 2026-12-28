import React from 'react';
import type { FieldRadix } from '../logic/rowEntries';
import type { SelectedRadix } from '../logic/rowRadix';
import { RADICES } from '../logic/valueFormat';

const RADIX_LABELS: Record<FieldRadix, string> = {
  format: 'Packet format',
  hex: 'Hexadecimal',
  binary: 'Binary',
  unsigned: 'Unsigned',
  signed: 'Signed',
  ascii: 'ASCII',
};

interface RadixSelectProps {
  /** Undefined when neither a signal nor a field is selected. */
  radix: SelectedRadix | undefined;
  onChange: (radix: FieldRadix) => void;
}

export function RadixSelect({ radix, onChange }: RadixSelectProps) {
  const radices: readonly FieldRadix[] = radix?.hasField ? ['format', ...RADICES] : RADICES;
  return (
    <select
      className="wave-select"
      aria-label="Radix of the selected signals"
      title="Radix of the selected signals"
      disabled={!radix}
      value={radix?.radix ?? 'hex'}
      onChange={(event) => onChange(event.target.value as FieldRadix)}
    >
      {radix?.radix === 'mixed' && (
        <option value="mixed" disabled>
          Mixed
        </option>
      )}
      {radices.map((name) => (
        <option key={name} value={name}>
          {RADIX_LABELS[name]}
        </option>
      ))}
    </select>
  );
}
