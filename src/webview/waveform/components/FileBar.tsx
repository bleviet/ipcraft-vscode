import React, { useMemo } from 'react';
import { useHeldWhilePressed } from '../hooks/useHeldWhilePressed';
import type { Notice, ProgressMessage } from '../logic/messageState';
import { ReadingProgress } from './ReadingProgress';
import { ReloadButton } from './ReloadButton';

interface FileBarProps {
  notice?: Notice;
  /** Set while the file is being read again. */
  reload?: { progress?: ProgressMessage };
  onReload: () => void;
  /** The button had the focus and goes away. */
  onLeave: () => void;
}

const TEXT_ID = 'wave-file-text';

function textOf(notice: Notice | undefined): string {
  switch (notice?.kind) {
    case 'changed':
      return 'The file has changed.';
    case 'failed':
      return `The file could not be read again. ${notice.message}`;
    default:
      return '';
  }
}

/**
 * Says above the waves what has happened to the file, and offers to read it again. It comes and
 * goes only while no pointer button is down, as it moves the rows.
 */
export function FileBar({ notice: newNotice, reload: newReload, onReload, onLeave }: FileBarProps) {
  const latest = useMemo(() => ({ notice: newNotice, reload: newReload }), [newNotice, newReload]);
  const { notice, reload } = useHeldWhilePressed(latest);
  const problem = !reload && notice?.kind === 'problem' ? notice.message : null;
  const isError = !reload && notice !== undefined && notice.kind !== 'changed';
  const isEmpty = !reload && !notice;
  return (
    <div className="wave-file-bar" data-empty={isEmpty}>
      {!isEmpty && (
        <span
          aria-hidden="true"
          className={`codicon codicon-${isError ? 'error wave-error-icon' : 'info wave-info-icon'}`}
        />
      )}
      {/* Always there: assistive technology reads what changes in it. */}
      <span id={TEXT_ID} role="status">
        {reload ? 'Reading the file again' : textOf(notice)}
      </span>
      {problem !== null && <span role="alert">{problem}</span>}
      {reload && <ReadingProgress progress={reload.progress} labelledBy={TEXT_ID} />}
      {!reload && notice && <ReloadButton onReload={onReload} onLeave={onLeave} />}
    </div>
  );
}
