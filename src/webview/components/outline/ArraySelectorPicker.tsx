import React from 'react';
import { AnchoredPickerMenu } from '../../shared/components/AnchoredPickerMenu';
import type { AnchoredPickerMenuItem } from '../../shared/components/AnchoredPickerMenu';

interface ArraySelectorPickerProps {
  position: { x: number; y: number } | null;
  /** Valid `REGISTER.FIELD` choices (see `selectorCandidates`). */
  candidates: readonly string[];
  /** The array's current selector, undefined while it is address-indexed. */
  selector: string | undefined;
  /** Called with a `REGISTER.FIELD` other than the current one. */
  onChange: (selector: string) => void;
  onClose: () => void;
}

/** Picks the selector field of a register array; the commit (write plus repack) is the caller's. */
const ArraySelectorPicker = ({
  position,
  candidates,
  selector,
  onChange,
  onClose,
}: ArraySelectorPickerProps) => {
  const items: AnchoredPickerMenuItem[] = candidates.map((value) => ({ value, label: value }));
  // A selector that is no longer a valid choice stays visible and selected.
  if (selector && !candidates.includes(selector)) {
    items.push({ value: selector, label: `${selector} (invalid)` });
  }
  return (
    <AnchoredPickerMenu
      position={position}
      items={items}
      selectedValue={selector ?? null}
      onSelect={(value) => {
        if (value !== null && value !== selector) {
          onChange(value);
        }
      }}
      onClose={onClose}
    />
  );
};

export default ArraySelectorPicker;
