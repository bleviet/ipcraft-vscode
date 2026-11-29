import React, { useState } from 'react';
import type { VersionRefIssue } from '../../../shared/versioning/validateVersionRefs';
import { OUTLINE_KEYS_BLOCKED_ATTRIBUTE } from './outlineKeyBlocking';
import { AnchoredPickerMenu } from '../../shared/components/AnchoredPickerMenu';
import type { AnchoredPickerMenuItem } from '../../shared/components/AnchoredPickerMenu';

interface ArraySelectorChipProps {
  /** The array's `REGISTER.FIELD`, absent when the array is address-indexed. */
  selector: string | undefined;
  /** Valid `REGISTER.FIELD` choices (see `selectorCandidates`). */
  candidates: readonly string[];
  /** The selector diagnostics of this array; the chip turns red and shows the first message. */
  issues: readonly VersionRefIssue[];
  /** Called with the picked `REGISTER.FIELD`, or null to make the array address-indexed again. */
  onChange: (selector: string | null) => void;
}

const BANKED_TITLE = (selector: string) =>
  `Banked: one address window, instance chosen by ${selector}`;
const DIRECT_TITLE =
  'Address-indexed: one window per instance. Click to bank it behind a selector field';

/**
 * The selector control of a register array row in the Outline: `sel: REG.FIELD` for a banked array,
 * a muted `+ sel` for an address-indexed one. Clicking opens a picker; the commit (selector write
 * plus offset repack) is the caller's.
 */
const ArraySelectorChip = ({ selector, candidates, issues, onChange }: ArraySelectorChipProps) => {
  const [pickerPos, setPickerPos] = useState<{ x: number; y: number } | null>(null);

  const items: AnchoredPickerMenuItem[] = [
    { value: null, label: '-- none (address-indexed) --' },
    ...candidates.map((value) => ({ value, label: value })),
  ];
  // A selector that is no longer a valid choice stays visible and selected, so it can be cleared.
  if (selector && !candidates.includes(selector)) {
    items.push({ value: selector, label: `${selector} (invalid)` });
  }

  const hasIssue = issues.length > 0;
  const title = hasIssue ? issues[0].message : selector ? BANKED_TITLE(selector) : DIRECT_TITLE;

  const label = selector ? `sel: ${selector}` : '+ sel';

  return (
    // The wrapper keeps clicks, double clicks and Enter/Space of the chip and its picker (which React
    // bubbles through the portal-less tree) from selecting the row or toggling it in the Outline.
    // While the picker is open it marks itself so the Outline keyboard ignores every key that comes
    // from the chip (see OUTLINE_KEYS_BLOCKED_ATTRIBUTE); the picker reads them from the document, so
    // they must not be stopped here.
    <span
      className="shrink-0"
      {...{ [OUTLINE_KEYS_BLOCKED_ATTRIBUTE]: pickerPos ? '' : undefined }}
      onClick={(e) => e.stopPropagation()}
      onDoubleClick={(e) => e.stopPropagation()}
      onKeyDown={(e) => {
        if (!pickerPos && (e.key === 'Enter' || e.key === ' ')) {
          e.stopPropagation();
        }
      }}
    >
      <button
        type="button"
        className={`text-xs font-mono rounded px-1 border cursor-pointer ${
          selector || hasIssue ? '' : 'vscode-muted opacity-70 hover:opacity-100'
        }`}
        style={{
          background: 'transparent',
          color: hasIssue
            ? 'var(--vscode-errorForeground)'
            : selector
              ? 'var(--vscode-foreground)'
              : undefined,
          borderColor: hasIssue
            ? 'var(--vscode-inputValidation-errorBorder, var(--vscode-errorForeground))'
            : 'var(--vscode-widget-border, var(--vscode-panel-border, transparent))',
        }}
        title={title}
        aria-label={selector ? `Selector ${selector}` : 'Add selector'}
        aria-haspopup="menu"
        aria-invalid={hasIssue || undefined}
        data-testid="array-selector-chip"
        onClick={(e) => {
          const rect = e.currentTarget.getBoundingClientRect();
          setPickerPos({ x: rect.left, y: rect.bottom });
        }}
        onKeyDown={(e) => {
          // While the picker is open its own Enter handling picks; the button must not click again.
          if (pickerPos && (e.key === 'Enter' || e.key === ' ')) {
            e.preventDefault();
          }
        }}
      >
        {label}
      </button>
      <AnchoredPickerMenu
        position={pickerPos}
        items={items}
        selectedValue={selector ?? null}
        onSelect={(value) => {
          if (value !== (selector ?? null)) {
            onChange(value);
          }
        }}
        onClose={() => setPickerPos(null)}
      />
    </span>
  );
};

export default ArraySelectorChip;
