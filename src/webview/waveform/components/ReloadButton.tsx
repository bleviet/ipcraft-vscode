import React, { useLayoutEffect, useRef } from 'react';

interface ReloadButtonProps {
  /** Takes the focus when it appears. */
  autoFocus?: boolean;
  onReload: () => void;
  /** The button goes away while it has the focus. */
  onLeave?: () => void;
}

export function ReloadButton({ autoFocus, onReload, onLeave }: ReloadButtonProps) {
  const buttonRef = useRef<HTMLButtonElement>(null);
  const leave = useRef(onLeave);
  leave.current = onLeave;

  useLayoutEffect(() => {
    const button = buttonRef.current;
    // Runs while the button is still in the page.
    return () => {
      if (document.activeElement === button) {
        leave.current?.();
      }
    };
  }, []);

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
