import React, { useRef, useState } from 'react';
import type { WaveTimescale } from '../../../shared/messages/waveform';
import type { MenuPosition } from '../../shared/hooks/useClampedMenuPosition';
import type { ClockDomains, ShownClock } from '../hooks/useClockDomains';
import { useLeavingFocus } from '../hooks/useLeavingFocus';
import { CLOCK_COLORS } from '../logic/clockColors';
import type { RunClock } from '../logic/clockNames';
import { clockFrequency } from '../logic/clockTexts';
import type { WaveSource } from '../logic/rowEntries';
import type { WaveAction } from '../logic/waveKeys';
import { ContextMenu } from './ContextMenu';

/** A click keeps the focus in the waves, so their keys go on working. */
const keepFocus = (event: React.MouseEvent): void => event.preventDefault();

/** Of a long name, the start is cut and these last letters stay: `axi_inter…_0_aclk`. */
const END_LENGTH = 7;

const titleOf = (clock: RunClock, timescale: WaveTimescale): string =>
  `${clock.path}, ${clockFrequency(clock, timescale)}\nSelect its rows`;

interface ClockButtonProps {
  shown: ShownClock;
  timescale: WaveTimescale;
  /** The active row belongs to it. */
  isCurrent: boolean;
  onSelect: (clock: RunClock) => void;
  /** It had the focus and goes away. */
  onLeave: () => void;
}

function ClockButton({ shown, timescale, isCurrent, onSelect, onLeave }: ClockButtonProps) {
  const buttonRef = useRef<HTMLButtonElement>(null);
  useLeavingFocus(buttonRef, onLeave);
  const { clock, color } = shown;
  const { name } = clock;
  return (
    <button
      ref={buttonRef}
      type="button"
      className="wave-clock"
      title={titleOf(clock, timescale)}
      aria-label={`${name} ${clockFrequency(clock, timescale)}`}
      aria-current={isCurrent ? 'true' : undefined}
      onMouseDown={keepFocus}
      onClick={() => onSelect(clock)}
    >
      <span className="wave-clock-label">
        <span aria-hidden="true" className="wave-swatch" data-color={color} />
        <span className="wave-clock-name">
          <span className="wave-clock-start">{name.slice(0, -END_LENGTH)}</span>
          <span className="wave-clock-end">{name.slice(-END_LENGTH)}</span>
        </span>
      </span>
      <span className="wave-clock-frequency">{clockFrequency(clock, timescale)}</span>
    </button>
  );
}

interface MoreClocksProps {
  shown: readonly ShownClock[];
  timescale: WaveTimescale;
  onSelect: (clock: RunClock) => void;
  onLeave: () => void;
}

/** The clocks that find no color any more, as a menu. */
function MoreClocks({ shown, timescale, onSelect, onLeave }: MoreClocksProps) {
  const partRef = useRef<HTMLDivElement>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);
  /** The entries stay in their places while it is open. */
  const [menu, setMenu] = useState<{ at: MenuPosition; clocks: RunClock[] } | null>(null);
  // The menu can have the focus, and would give it back to the button.
  useLeavingFocus(partRef, onLeave);
  const toggle = (): void => {
    const { left, bottom } = buttonRef.current!.getBoundingClientRect();
    const clocks = shown.map(({ clock }) => clock);
    setMenu(menu ? null : { at: { x: left, y: bottom }, clocks });
  };
  return (
    <div ref={partRef} className="wave-clock-others">
      <button
        ref={buttonRef}
        type="button"
        className="wave-clock wave-clock-more"
        title="Other clocks of the rows. A chosen one gets a color"
        aria-haspopup="menu"
        aria-expanded={menu !== null}
        onMouseDown={keepFocus}
        onClick={toggle}
      >
        {shown.length} more
        <span aria-hidden="true" className="codicon codicon-chevron-down" />
      </button>
      {menu && (
        <ContextMenu
          label="Other clocks"
          position={menu.at}
          openerRef={buttonRef}
          onClose={() => setMenu(null)}
          items={menu.clocks.map((clock) => ({
            label: clock.name,
            title: titleOf(clock, timescale),
            detail: clockFrequency(clock, timescale),
            onSelect: () => onSelect(clock),
          }))}
        />
      )}
    </div>
  );
}

interface ClockBarProps {
  domains: ClockDomains;
  timescale: WaveTimescale;
  /** What the active row shows; null for one without a wave. */
  active: WaveSource | null;
  onAction: (action: WaveAction) => void;
  onLeave: () => void;
}

/** Says which color stands for which clock, and what the clock of the active row is. */
export function ClockBar({ domains, timescale, active, onAction, onLeave }: ClockBarProps) {
  const { shown, notice, rowClocks, clockOf, onGiveColor } = domains;
  // In the order of the colors, so that no clock moves when another one comes or goes.
  const colored = CLOCK_COLORS.flatMap((color) => shown.find((each) => each.color === color) ?? []);
  const others = shown.filter(({ color }) => color === undefined);
  const current = active && clockOf(active);
  const activeText = active ? (rowClocks.textOf(active) ?? '') : '';
  const select = ({ varIndex }: RunClock): void => {
    // As it is now: its rows can have changed since a menu was opened.
    const chosen = shown.find(({ clock }) => clock.varIndex === varIndex);
    if (chosen) {
      onGiveColor(chosen.clock);
      onAction({ type: 'selectRows', keys: chosen.keys });
    }
  };
  return (
    <div role="group" aria-label="Clocks" className="wave-clock-bar">
      {colored.map((each) => (
        <ClockButton
          key={each.clock.varIndex}
          shown={each}
          timescale={timescale}
          isCurrent={each.clock === current}
          onSelect={select}
          onLeave={onLeave}
        />
      ))}
      {others.length > 0 && (
        <MoreClocks shown={others} timescale={timescale} onSelect={select} onLeave={onLeave} />
      )}
      {shown.length > 0 && (
        <span className="wave-clock-none" title="No color: other clocks, unsure or mixed">
          <span aria-hidden="true" className="wave-swatch" data-color="gray" />
          <span>No color: other clocks, unsure or mixed</span>
        </span>
      )}
      {/* Always there: assistive technology reads what changes in it. */}
      <span role="status" className="wave-clock-notice" title={notice}>
        {notice}
      </span>
      <span className="wave-clock-active" title={activeText}>
        {activeText}
      </span>
    </div>
  );
}
