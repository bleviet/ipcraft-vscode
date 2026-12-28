import React, { useLayoutEffect, useRef, useState } from 'react';
import { searchKeyHelp, type KeyCombination, type KeyHelpSection } from '../logic/keyHelp';
import { ToolButton, ToolIcon } from './ToolButton';

const TITLE_ID = 'wave-keys-title';

const ARROWS: Partial<Record<string, string>> = { Left: '←', Right: '→', Up: '↑', Down: '↓' };

function KeyCap({ name }: { name: string }) {
  const arrow = ARROWS[name];
  return (
    <kbd>
      {arrow ? (
        <>
          <span aria-hidden="true" className="wave-keys-arrow">
            {arrow}
          </span>
          <span className="sr-only">{name}</span>
        </>
      ) : (
        name
      )}
    </kbd>
  );
}

function Combinations({ combinations }: { combinations: readonly KeyCombination[] }) {
  return (
    <>
      {combinations.map(({ keys, gesture }, at) => (
        <React.Fragment key={at}>
          {at > 0 && <span className="wave-keys-or">or</span>}
          <span className="wave-keys-combination">
            {keys.map((name) => (
              <KeyCap key={name} name={name} />
            ))}
            {gesture}
          </span>
        </React.Fragment>
      ))}
    </>
  );
}

function Section({ title, icon, entries }: KeyHelpSection) {
  return (
    <section>
      <h3>
        <ToolIcon name={icon} />
        {title}
      </h3>
      <dl>
        {entries.map(({ action, combinations }) => (
          <div key={action} className="wave-keys-row">
            <dt>{action}</dt>
            <dd>
              <Combinations combinations={combinations} />
            </dd>
          </div>
        ))}
      </dl>
    </section>
  );
}

interface KeysDialogProps {
  onClose: () => void;
  /** Nothing has the focus after it, as what had it before has gone. */
  onLeave: () => void;
}

/**
 * All keys and mouse actions, with a search. `useViewerKeys` closes it with the question mark, and
 * the browser with Escape.
 */
export function KeysDialog({ onClose, onLeave }: KeysDialogProps) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const leave = useRef(onLeave);
  leave.current = onLeave;
  const [query, setQuery] = useState('');
  const sections = searchKeyHelp(query);

  useLayoutEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) {
      return;
    }
    // Gives the focus to the search box, which is the first element that takes it.
    dialog.showModal();
    // The search box stays in its place while the list gets shorter.
    dialog.style.height = `${dialog.offsetHeight}px`;
    return () => {
      // Gives the focus back to where it was.
      dialog.close();
      const focused = document.activeElement;
      // The browser takes the focus out of a closed dialog only later.
      if (focused === document.body || dialog.contains(focused)) {
        leave.current();
      }
    };
  }, []);

  return (
    <dialog
      ref={dialogRef}
      aria-labelledby={TITLE_ID}
      className="wave-keys"
      onClose={onClose}
      onKeyDown={(event) => {
        if (event.key === 'Escape' && query !== '') {
          event.preventDefault();
          setQuery('');
        }
      }}
      onMouseDown={(event) => {
        // The content covers the dialog, so this is the backdrop.
        if (event.button === 0 && event.target === event.currentTarget) {
          // The focus goes back, and not to what is under the pointer.
          event.preventDefault();
          onClose();
        }
      }}
    >
      <div className="wave-keys-content">
        <div className="wave-keys-header">
          <h2 id={TITLE_ID}>Keys and mouse</h2>
          <input
            type="text"
            className="wave-input"
            aria-label="Search keys and mouse actions"
            placeholder="Search actions and keys"
            spellCheck={false}
            value={query}
            onChange={(event) => setQuery(event.target.value)}
          />
          <ToolButton title="Close (Escape)" onClick={onClose}>
            <ToolIcon name="close" />
          </ToolButton>
        </div>
        {/* It takes the focus so that the arrow keys can scroll it. */}
        <div role="region" aria-label="Actions" tabIndex={0} className="wave-keys-list">
          <div className="wave-keys-sections">
            {sections.map((section) => (
              <Section key={section.title} {...section} />
            ))}
          </div>
          <p role="status" className="wave-keys-none">
            {sections.length === 0 && 'Nothing matches'}
          </p>
        </div>
        <p className="wave-keys-note">
          On macOS, Cmd takes the place of Ctrl, except with the wheel.
        </p>
      </div>
    </dialog>
  );
}
