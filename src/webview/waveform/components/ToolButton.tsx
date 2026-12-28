import React from 'react';

interface ToolButtonProps {
  title: string;
  onClick: () => void;
  disabled?: boolean;
  /** What to do before the button can be used; it is disabled then. */
  needs?: string;
  pressed?: boolean;
  children: React.ReactNode;
}

export function ToolButton({
  title,
  onClick,
  disabled = false,
  needs,
  pressed,
  children,
}: ToolButtonProps) {
  const text = needs === undefined ? title : `${title}: ${needs}`;
  return (
    <button
      type="button"
      className="wave-tool"
      title={text}
      aria-label={text}
      aria-pressed={pressed}
      disabled={disabled || needs !== undefined}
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

/** Tools that stay on one line, with a separator before them unless they start it. */
export function ToolGroup({ children }: { children: React.ReactNode }) {
  return <div className="wave-tool-group">{children}</div>;
}
