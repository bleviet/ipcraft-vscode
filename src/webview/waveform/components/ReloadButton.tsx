import React, { useRef } from 'react';
import { useLeavingFocus } from '../hooks/useLeavingFocus';

interface ReloadButtonProps {
  /** Takes the focus when it appears. */
  autoFocus?: boolean;
  onReload: () => void;
  /** The button goes away while it has the focus. */
  onLeave?: () => void;
}

export function ReloadButton({ autoFocus, onReload, onLeave }: ReloadButtonProps) {
  const buttonRef = useRef<HTMLButtonElement>(null);
  useLeavingFocus(buttonRef, onLeave);

  return (
    <button
      ref={buttonRef}
      type="button"
      autoFocus={autoFocus}
      className="wave-button"
      title="Read the file again (Ctrl+Shift+R)"
      // A click keeps the focus where it is.
      onMouseDown={(event) => event.preventDefault()}
      onClick={onReload}
    >
      Reload
    </button>
  );
}
