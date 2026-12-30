import React from 'react';
import { render, screen } from '@testing-library/react';
import { PortMappingOverlay } from '../../../webview/ipcore/components/canvas/PortMappingOverlay';
import { lookupBusDef } from '../../../webview/ipcore/utils/busLibrary';
import type { IpCore } from '../../../webview/types/ipCore';
import { builtinBusLibrary } from '../../helpers/busLibrary';

describe('PortMappingOverlay', () => {
  it.each([
    ['master', 1],
    ['slave', 0],
  ])('shows AWPROT of an AXI4-Lite %s as a port the bus already has: %p', (mode, count) => {
    const ipCore = {
      ports: [{ name: 'spare', direction: 'in', width: 1 }],
      busInterfaces: [
        { name: 'axi', type: 'ipcraft:busif:axi4_lite:1.0', mode, physicalPrefix: 'axi_' },
      ],
    } as unknown as IpCore;
    render(
      <PortMappingOverlay
        ipCore={ipCore}
        pendingPortDrop={{ portIndex: 0, busIndex: 0 }}
        busDefs={(type, portMode) => lookupBusDef(type, builtinBusLibrary(), portMode)}
        onConfirm={jest.fn()}
        onCancel={jest.fn()}
      />
    );

    expect(screen.getByText('axi_awaddr')).toBeInTheDocument();
    expect(screen.queryAllByText('axi_awprot')).toHaveLength(count);
  });
});
