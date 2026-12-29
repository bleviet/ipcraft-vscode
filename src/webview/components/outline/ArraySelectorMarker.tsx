import React from 'react';
import type { VersionRefIssue } from '../../../shared/versioning/validateVersionRefs';

interface ArraySelectorMarkerProps {
  /** The array's `REGISTER.FIELD`. */
  selector: string;
  /** The selector diagnostics of this array; the marker turns red and shows the first message. */
  issues: readonly VersionRefIssue[];
}

/**
 * Tells a banked register array apart in the Outline: `⇄ REG.FIELD` after the count/stride badge.
 * Purely informational; the selector is set, changed and removed from the row's context menu.
 */
const ArraySelectorMarker = ({ selector, issues }: ArraySelectorMarkerProps) => {
  const hasIssue = issues.length > 0;
  return (
    <span
      className="text-xs font-mono truncate min-w-0"
      style={hasIssue ? { color: 'var(--vscode-errorForeground)' } : undefined}
      title={
        hasIssue ? issues[0].message : `Banked: one address window, instance chosen by ${selector}`
      }
      data-testid="array-selector-marker"
    >
      {'⇄'} {selector}
    </span>
  );
};

export default ArraySelectorMarker;
