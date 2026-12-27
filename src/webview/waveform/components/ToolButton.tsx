import React from 'react';

interface ToolButtonProps {
  title: string;
  onClick: () => void;
  disabled?: boolean;
  pressed?: boolean;
  children: React.ReactNode;
}

export function ToolButton({ title, onClick, disabled, pressed, children }: ToolButtonProps) {
  return (
    <button
      type="button"
      className="wave-tool"
      title={title}
      aria-label={title}
      aria-pressed={pressed}
      disabled={disabled}
      // A click keeps the focus in the waves, so their keys go on working.
      onMouseDown={(event) => event.preventDefault()}
      onClick={onClick}
    >
      {children}
    </button>
  );
}

export function ToolIcon({ name }: { name: string }) {
  return <span aria-hidden="true" className={`codicon codicon-${name}`} />;
}
