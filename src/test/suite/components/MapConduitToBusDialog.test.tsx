import React from 'react';
import { render, screen, fireEvent } from '@testing-library/react';
import {
  MapConduitToBusDialog,
  type MapConduitToBusResult,
} from '../../../webview/ipcore/components/canvas/MapConduitToBusDialog';
import type { BusPortDef } from '../../../webview/ipcore/utils/busLibrary';
import { applyMapConduitToKnownBus } from '../../../webview/ipcore/hooks/useGroupPorts';
import type { ConduitPort, IpCore } from '../../../webview/types/ipCore';

const FIFO_WRITE_PORTS: BusPortDef[] = [
  { name: 'WR_DATA', direction: 'out', presence: 'required', role: 'data' },
  { name: 'WR_EN', width: 1, direction: 'out', presence: 'required', role: 'control' },
  { name: 'FULL', width: 1, direction: 'in', presence: 'optional', role: 'control' },
];

const CONDUIT_PORTS: ConduitPort[] = [
  { name: 'fifo_wr_en', direction: 'out', width: 1 },
  { name: 'fifo_wr_data', direction: 'out', width: 8 },
  { name: 'fifo_almost_full', direction: 'in', width: 1 },
];

const POLARITY_PORTS: BusPortDef[] = [
  {
    name: 'read',
    width: 1,
    direction: 'out',
    presence: 'required',
    role: 'control',
    polarity: {
      default: 'activeHigh',
      roles: { activeHigh: 'read', activeLow: 'read_n' },
    },
  },
];

function renderDialog(overrides?: {
  conduitPorts?: ConduitPort[];
  libraryPortDefs?: BusPortDef[];
  onConfirm?: (r: MapConduitToBusResult) => void;
  onCancel?: () => void;
}) {
  const onConfirm = overrides?.onConfirm ?? jest.fn();
  const onCancel = overrides?.onCancel ?? jest.fn();
  render(
    <MapConduitToBusDialog
      busLabel="fifo_write"
      conduitPorts={overrides?.conduitPorts ?? CONDUIT_PORTS}
      libraryPortDefs={overrides?.libraryPortDefs ?? FIFO_WRITE_PORTS}
      onConfirm={onConfirm}
      onCancel={onCancel}
    />
  );
  return { onConfirm, onCancel };
}

describe('MapConduitToBusDialog', () => {
  it('keeps Confirm disabled after clearing an auto-matched required signal', () => {
    const { onConfirm } = renderDialog({
      conduitPorts: [{ name: 'read_n', direction: 'out', width: 1 }],
      libraryPortDefs: POLARITY_PORTS,
    });
    const selects = screen.getAllByRole('combobox');
    fireEvent.change(selects[0], { target: { value: 'master' } });
    fireEvent.change(selects[1], { target: { value: '' } });

    expect(screen.getByText('Confirm')).toBeDisabled();
    fireEvent.click(screen.getByText('Confirm'));
    expect(onConfirm).not.toHaveBeenCalled();
  });

  it('keeps an unselected alternate polarity spelling as an unmapped conduit group', () => {
    const onConfirm = jest.fn<void, [MapConduitToBusResult]>();
    renderDialog({
      conduitPorts: [
        { name: 'read', direction: 'out', width: 1 },
        { name: 'read_n', direction: 'out', width: 1 },
      ],
      libraryPortDefs: POLARITY_PORTS,
      onConfirm,
    });
    const selects = screen.getAllByRole('combobox');
    fireEvent.change(selects[0], { target: { value: 'master' } });
    fireEvent.click(screen.getByText('Confirm'));

    expect(onConfirm).toHaveBeenCalledWith({
      mode: 'master',
      portNameOverrides: {},
      portWidthOverrides: { read: 1 },
      unmappedConduitPorts: [{ name: 'read_n', direction: 'out', width: 1 }],
      useOptionalPorts: [],
    });

    const converted = applyMapConduitToKnownBus(
      {
        busInterfaces: [
          {
            name: 'request',
            type: 'acme:bus:request:1.0',
            mode: 'conduit',
            physicalPrefix: null,
            conduitPorts: [
              { name: 'read', direction: 'out', width: 1 },
              { name: 'read_n', direction: 'out', width: 1 },
            ],
          },
        ],
      } as IpCore,
      0,
      onConfirm.mock.calls[0][0]
    );
    expect(converted[1].conduitPorts).toEqual([{ name: 'read_n', direction: 'out', width: 1 }]);
  });

  it('infers a declared active-low role without emitting a matching suffix override', () => {
    const { onConfirm } = renderDialog({
      conduitPorts: [{ name: 'read_n', direction: 'out', width: 1 }],
      libraryPortDefs: POLARITY_PORTS,
    });
    const selects = screen.getAllByRole('combobox');
    fireEvent.change(selects[0], { target: { value: 'master' } });

    expect(screen.getByText('Confirm')).not.toBeDisabled();
    fireEvent.click(screen.getByText('Confirm'));

    expect(onConfirm).toHaveBeenCalledWith({
      mode: 'master',
      portNameOverrides: {},
      portWidthOverrides: { read: 1 },
      portPolarityOverrides: { read: 'activeLow' },
      useOptionalPorts: [],
    });
  });

  it('keeps a manually selected active-high polarity even when the physical spelling is low', () => {
    const { onConfirm } = renderDialog({
      conduitPorts: [{ name: 'read_n', direction: 'out', width: 1 }],
      libraryPortDefs: POLARITY_PORTS,
    });
    const selects = screen.getAllByRole('combobox');
    fireEvent.change(selects[0], { target: { value: 'master' } });
    fireEvent.change(selects[2], { target: { value: 'activeHigh' } });
    fireEvent.click(screen.getByText('Confirm'));

    expect(onConfirm).toHaveBeenCalledWith({
      mode: 'master',
      portNameOverrides: { read: 'read_n' },
      portWidthOverrides: { read: 1 },
      useOptionalPorts: [],
    });
  });

  describe('with a port that only a master must have', () => {
    const PORTS: BusPortDef[] = [
      { name: 'ADDR', presence: 'required', role: 'control' },
      { name: 'PROT', presence: 'optional', producerPresence: 'required', role: 'control' },
    ];
    const confirmed = (mode: 'slave' | 'master') => {
      const onConfirm = jest.fn<void, [MapConduitToBusResult]>();
      renderDialog({
        conduitPorts: [
          { name: 'addr', direction: 'out', width: 1 },
          { name: 'prot', direction: 'out', width: 1 },
        ],
        libraryPortDefs: PORTS,
        onConfirm,
      });
      fireEvent.change(screen.getAllByRole('combobox')[0], { target: { value: mode } });
      fireEvent.click(screen.getByText('Confirm'));
      return onConfirm.mock.calls[0][0].useOptionalPorts;
    };

    it('lists the port in useOptionalPorts of a slave', () => {
      expect(confirmed('slave')).toEqual(['PROT']);
    });

    it('does not list the port in useOptionalPorts of a master', () => {
      expect(confirmed('master')).toEqual([]);
    });

    it('follows the mode with the required mark and the Confirm button', () => {
      renderDialog({
        conduitPorts: [{ name: 'addr', direction: 'out', width: 1 }],
        libraryPortDefs: PORTS,
      });
      const mark = () =>
        screen.getByText('PROT').closest('tr')?.querySelector('td:last-child')?.textContent;
      const mode = screen.getAllByRole('combobox')[0];
      expect(mark()).toBe('');
      expect(screen.getByText('Confirm')).not.toBeDisabled();
      fireEvent.change(mode, { target: { value: 'master' } });
      expect(mark()).toBe('✓');
      expect(screen.getByText('Confirm')).toBeDisabled();
      fireEvent.change(mode, { target: { value: 'slave' } });
      expect(mark()).toBe('');
      expect(screen.getByText('Confirm')).not.toBeDisabled();
    });
  });

  it('renders a row for every non-role logical port', () => {
    renderDialog();
    expect(screen.getByText('WR_DATA')).toBeInTheDocument();
    expect(screen.getByText('WR_EN')).toBeInTheDocument();
    expect(screen.getByText('FULL')).toBeInTheDocument();
  });

  it('skips clock/reset-role logical ports', () => {
    renderDialog({
      libraryPortDefs: [...FIFO_WRITE_PORTS, { name: 'ACLK', presence: 'required', role: 'clock' }],
    });
    expect(screen.queryByText('ACLK')).not.toBeInTheDocument();
  });

  it('disables Confirm while a required port is unassigned', () => {
    renderDialog();
    expect(screen.getByText('Confirm')).toBeDisabled();
  });

  // CONDUIT_PORTS' directions (fifo_wr_en/fifo_wr_data: out, fifo_almost_full: in)
  // match FIFO_WRITE_PORTS' own onMaster directions exactly, so these "confirm flow"
  // tests switch to master mode first to keep direction filtering out of their way
  // (direction filtering itself is covered separately below, in slave — the default).

  it('enables Confirm once all required ports are assigned and calls onConfirm with the mapping', () => {
    const { onConfirm } = renderDialog();
    const selects = screen.getAllByRole('combobox');
    fireEvent.change(selects[0], { target: { value: 'master' } });
    // selects[0] is Mode; the rest follow row order (WR_DATA, WR_EN, FULL).
    fireEvent.change(selects[1], { target: { value: 'fifo_wr_data' } });
    fireEvent.change(selects[2], { target: { value: 'fifo_wr_en' } });

    expect(screen.getByText('Confirm')).not.toBeDisabled();
    fireEvent.click(screen.getByText('Confirm'));

    expect(onConfirm).toHaveBeenCalledWith({
      mode: 'master',
      portNameOverrides: { WR_DATA: 'fifo_wr_data', WR_EN: 'fifo_wr_en' },
      portWidthOverrides: { WR_DATA: 8, WR_EN: 1 },
      unmappedConduitPorts: [{ name: 'fifo_almost_full', direction: 'in', width: 1 }],
      useOptionalPorts: [],
    });
  });

  it('adds an assigned optional port to useOptionalPorts', () => {
    const { onConfirm } = renderDialog();
    const selects = screen.getAllByRole('combobox');
    fireEvent.change(selects[0], { target: { value: 'master' } });
    fireEvent.change(selects[1], { target: { value: 'fifo_wr_data' } });
    fireEvent.change(selects[2], { target: { value: 'fifo_wr_en' } });
    fireEvent.change(selects[3], { target: { value: 'fifo_almost_full' } });

    fireEvent.click(screen.getByText('Confirm'));

    expect(onConfirm).toHaveBeenCalledWith({
      mode: 'master',
      portNameOverrides: {
        WR_DATA: 'fifo_wr_data',
        WR_EN: 'fifo_wr_en',
        FULL: 'fifo_almost_full',
      },
      portWidthOverrides: { WR_DATA: 8, WR_EN: 1, FULL: 1 },
      useOptionalPorts: ['FULL'],
    });
  });

  it('confirms with no overrides when only optional ports exist and none are assigned', () => {
    const { onConfirm } = renderDialog({
      libraryPortDefs: [
        { name: 'FULL', width: 1, direction: 'in', presence: 'optional', role: 'control' },
      ],
    });
    expect(screen.getByText('Confirm')).not.toBeDisabled();
    fireEvent.click(screen.getByText('Confirm'));
    expect(onConfirm).toHaveBeenCalledWith({
      mode: 'slave',
      portNameOverrides: {},
      unmappedConduitPorts: CONDUIT_PORTS,
      useOptionalPorts: [],
    });
  });

  it('auto-seeds an exact case-insensitive name match', () => {
    const { onConfirm } = renderDialog({
      conduitPorts: [
        { name: 'wr_data', direction: 'out', width: 8 },
        { name: 'wr_en', direction: 'out', width: 1 },
      ],
    });
    const selects = screen.getAllByRole('combobox');
    fireEvent.change(selects[0], { target: { value: 'master' } });
    // Both required ports are pre-matched by exact (lowercased) name, so Confirm
    // should already be enabled without any manual selection.
    expect(screen.getByText('Confirm')).not.toBeDisabled();
    fireEvent.click(screen.getByText('Confirm'));
    // The names equal the generator's default suffixes, so no override is needed.
    expect(onConfirm).toHaveBeenCalledWith({
      mode: 'master',
      portNameOverrides: {},
      portWidthOverrides: { WR_DATA: 8, WR_EN: 1 },
      useOptionalPorts: [],
    });
  });

  it('keeps an uppercase physical name that differs from the lowercase default suffix', () => {
    const { onConfirm } = renderDialog({
      conduitPorts: [
        { name: 'WR_DATA', direction: 'out', width: 8 },
        { name: 'WR_EN', direction: 'out', width: 1 },
      ],
    });
    fireEvent.change(screen.getAllByRole('combobox')[0], { target: { value: 'master' } });
    fireEvent.click(screen.getByText('Confirm'));

    expect(onConfirm).toHaveBeenCalledWith(
      expect.objectContaining({ portNameOverrides: { WR_DATA: 'WR_DATA', WR_EN: 'WR_EN' } })
    );
  });

  it('only offers direction-compatible candidates for a given logical port and mode', () => {
    renderDialog();
    const selects = screen.getAllByRole('combobox');
    // WR_DATA is an out-on-master logical port; in slave mode (default) the expected
    // physical direction is "in". fifo_wr_en/fifo_wr_data are "out", fifo_almost_full
    // is "in" — only the "in" port should be offered.
    const wrDataSelect = selects[1];
    const optionValues = Array.from(wrDataSelect.querySelectorAll('option')).map((o) => o.value);
    expect(optionValues).toContain('fifo_almost_full');
    expect(optionValues).not.toContain('fifo_wr_en');
    expect(optionValues).not.toContain('fifo_wr_data');
  });

  it('excludes a port already assigned to a different logical signal from other dropdowns', () => {
    renderDialog();
    const selects = screen.getAllByRole('combobox');
    fireEvent.change(selects[0], { target: { value: 'master' } });
    fireEvent.change(selects[1], { target: { value: 'fifo_wr_data' } });

    // WR_EN is also a master-mode "out" port, so fifo_wr_en/fifo_wr_data are both
    // direction-compatible — but fifo_wr_data must be excluded once WR_DATA claims it.
    const wrEnOptions = Array.from(selects[2].querySelectorAll('option')).map((o) => o.value);
    expect(wrEnOptions).toContain('fifo_wr_en');
    expect(wrEnOptions).not.toContain('fifo_wr_data');
  });

  it('switching mode updates which candidates are direction-compatible', () => {
    renderDialog();
    const selects = screen.getAllByRole('combobox');
    fireEvent.change(selects[0], { target: { value: 'master' } });

    // In master mode, WR_DATA's expected physical direction matches its own ("out").
    const wrDataOptions = Array.from(selects[1].querySelectorAll('option')).map((o) => o.value);
    expect(wrDataOptions).toContain('fifo_wr_data');
    expect(wrDataOptions).toContain('fifo_wr_en');
    expect(wrDataOptions).not.toContain('fifo_almost_full');
  });

  it('calls onCancel when Cancel is clicked', () => {
    const { onCancel } = renderDialog();
    fireEvent.click(screen.getByText('Cancel'));
    expect(onCancel).toHaveBeenCalledTimes(1);
  });

  it('shows a message and an always-enabled Confirm when there are no assignable ports', () => {
    const { onConfirm } = renderDialog({ libraryPortDefs: [] });
    expect(screen.getByText(/no signal-level ports to map/i)).toBeInTheDocument();
    expect(screen.getByText('Confirm')).not.toBeDisabled();
    fireEvent.click(screen.getByText('Confirm'));
    expect(onConfirm).toHaveBeenCalledWith({
      mode: 'slave',
      portNameOverrides: {},
      unmappedConduitPorts: CONDUIT_PORTS,
      useOptionalPorts: [],
    });
  });

  it('carries the fields of an assigned conduit port into portFields by logical name', () => {
    const fields = [{ name: 'low', bits: '[3:0]' }];
    const onConfirm = jest.fn<void, [MapConduitToBusResult]>();
    renderDialog({
      onConfirm,
      conduitPorts: CONDUIT_PORTS.map((port) =>
        port.name === 'fifo_wr_data' ? { ...port, fields } : port
      ),
    });
    const selects = screen.getAllByRole('combobox');
    fireEvent.change(selects[0], { target: { value: 'master' } });
    fireEvent.change(selects[1], { target: { value: 'fifo_wr_data' } });
    fireEvent.change(selects[2], { target: { value: 'fifo_wr_en' } });
    fireEvent.click(screen.getByText('Confirm'));

    expect(onConfirm.mock.calls[0][0].portFields).toEqual({ WR_DATA: fields });
  });
});
