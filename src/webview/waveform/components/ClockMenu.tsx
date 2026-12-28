import React, { useState } from 'react';
import type { WaveTimescale } from '../../../shared/messages/waveform';
import type { MenuPosition } from '../../shared/hooks/useClampedMenuPosition';
import type { ClockDomains } from '../hooks/useClockDomains';
import { clocksNearFirst, selectedClock } from '../logic/clockChoice';
import { clockFrequency } from '../logic/clockTexts';
import type { RunHierarchy } from '../logic/nextRun';
import type { RowList, RowListAction } from '../logic/rowList';
import { ContextMenu, type ContextMenuItem } from './ContextMenu';

interface ClockMenuProps {
  list: RowList;
  domains: ClockDomains;
  hierarchy: RunHierarchy;
  timescale: WaveTimescale;
  position: MenuPosition;
  dispatch: (action: RowListAction) => void;
  onClose: () => void;
}

/** The menu in which the user says which clock the selected signals belong to. */
export function ClockMenu(props: ClockMenuProps) {
  const { list, domains, hierarchy, timescale, position, dispatch, onClose } = props;
  const { shown } = domains;
  // The entries stay in their places while it is open.
  const [clocks] = useState(() =>
    clocksNearFirst(
      domains.clocks,
      shown.map(({ clock }) => clock),
      list.rows,
      hierarchy
    )
  );
  const common = selectedClock(list.entries, list.selection.keys, domains.clocks);
  const colors = new Map(shown.map(({ clock, color }) => [clock, color]));
  const items = clocks.map(
    (clock): ContextMenuItem => ({
      label: clock.name,
      title: clock.path,
      detail: clockFrequency(clock, timescale),
      isChecked: clock === common,
      color: colors.get(clock),
      onSelect: () => dispatch({ type: 'setClock', clock: clock.path }),
    })
  );
  return (
    <ContextMenu
      label="Clock of the selected signals"
      position={position}
      onClose={onClose}
      items={[
        {
          label: 'Automatic',
          isChecked: common === null,
          onSelect: () => dispatch({ type: 'setClock' }),
        },
        ...items,
      ]}
    />
  );
}
