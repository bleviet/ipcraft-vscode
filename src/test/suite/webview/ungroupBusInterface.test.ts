import { renderHook, act } from '@testing-library/react';
import { useGroupPorts } from '../../../webview/ipcore/hooks/useGroupPorts';
import type { IpCore } from '../../../webview/types/ipCore';
import { lookupBusDef, type BusPortDef } from '../../../webview/ipcore/utils/busLibrary';
import { builtinBusLibrary } from '../../helpers/busLibrary';

function makeStandardBusIpCore(): IpCore {
  return {
    ports: [],
    busInterfaces: [
      {
        name: 's_axi',
        type: 'xilinx.com:interface:aximm:2.0',
        mode: 'slave',
        physicalPrefix: 's_axi_',
        portNameOverrides: { AWADDR: 'awaddr', WDATA: 'wdata' },
        portWidthOverrides: { AWADDR: 16, WDATA: 64 },
        useOptionalPorts: [],
      },
    ],
  } as unknown as IpCore;
}

/**
 * A minimal library bus definition for the xilinx.com:interface:aximm:2.0 type
 * with only the signals needed to verify port reconstruction.
 */
const LIBRARY_BUS_DEFS: BusPortDef[] = [
  { name: 'AWADDR', width: 32, direction: 'out', presence: 'required', role: 'control' },
  { name: 'WDATA', width: 32, direction: 'out', presence: 'required', role: 'data' },
  { name: 'BRESP', width: 2, direction: 'in', presence: 'required', role: 'control' },
];

function makeBusDefs(type: string): BusPortDef[] | null {
  if (type === 'xilinx.com:interface:aximm:2.0') {
    return LIBRARY_BUS_DEFS;
  }
  return null;
}

describe('ungroupBusInterface', () => {
  it('restores ports for library bus type using the busDefs resolver', () => {
    const ipCore = makeStandardBusIpCore();
    const mutations: Array<[Array<string | number>, unknown]>[] = [];
    const batchUpdate = (m: Array<[Array<string | number>, unknown]>) => mutations.push(m);

    const { result } = renderHook(() => useGroupPorts(ipCore, batchUpdate, makeBusDefs));

    act(() => {
      result.current.ungroupBusInterface(0);
    });

    expect(mutations).toHaveLength(1);
    const [portsMutation, busesMutation] = mutations[0];

    expect(portsMutation[0]).toEqual(['ports']);
    const restoredPorts = portsMutation[1] as Array<{
      name: string;
      direction: string;
      width?: number | string;
    }>;
    expect(restoredPorts).toHaveLength(3);

    // AWADDR should use portNameOverride ('awaddr') and portWidthOverride (16)
    const awaddr = restoredPorts.find((p) => p.name === 's_axi_awaddr');
    expect(awaddr).toBeDefined();
    expect(awaddr?.width).toBe(16);

    // WDATA should use portNameOverride ('wdata') and portWidthOverride (64)
    const wdata = restoredPorts.find((p) => p.name === 's_axi_wdata');
    expect(wdata).toBeDefined();
    expect(wdata?.width).toBe(64);

    // BRESP should use definition default width (2)
    const bresp = restoredPorts.find((p) => p.name === 's_axi_bresp');
    expect(bresp).toBeDefined();
    expect(bresp?.width).toBe(2);

    // Directions for slave mode: in=out and out=in relative to master definition
    expect(awaddr?.direction).toBe('in');
    expect(wdata?.direction).toBe('in');
    expect(bresp?.direction).toBe('out');

    expect(busesMutation[0]).toEqual(['busInterfaces']);
    expect(busesMutation[1]).toBeUndefined();
  });

  it.each([
    ['master', true],
    ['slave', false],
  ])('restores AWPROT of an AXI4-Lite %s: %p', (mode, isRestored) => {
    const ipCore = makeStandardBusIpCore();
    Object.assign(ipCore.busInterfaces![0], { type: 'ipcraft:busif:axi4_lite:1.0', mode });
    const batchUpdate = jest.fn();
    const { result } = renderHook(() =>
      useGroupPorts(ipCore, batchUpdate, (type, portMode) =>
        lookupBusDef(type, builtinBusLibrary(), portMode)
      )
    );

    act(() => result.current.ungroupBusInterface(0));

    const [[[, ports]]] = batchUpdate.mock.calls[0] as [Array<[string[], unknown]>];
    const names = (ports as Array<{ name: string }>).map((port) => port.name);
    expect(names).toContain('s_axi_awaddr');
    expect(names.includes('s_axi_awprot')).toBe(isRestored);
  });

  it('restores no ports when busDefs returns null for an unknown library type', () => {
    const ipCore = makeStandardBusIpCore();
    const mutations: Array<[Array<string | number>, unknown]>[] = [];
    const batchUpdate = (m: Array<[Array<string | number>, unknown]>) => mutations.push(m);

    // Pass a resolver that knows nothing about the bus type
    const { result } = renderHook(() => useGroupPorts(ipCore, batchUpdate, () => null));

    act(() => {
      result.current.ungroupBusInterface(0);
    });

    expect(mutations).toHaveLength(1);
    const [portsMutation] = mutations[0];
    // No ports can be restored — result should be an empty ports array
    expect((portsMutation[1] as unknown[]).length).toBe(0);
  });

  it('moves portFields back to the restored ports, matching logical names case-insensitively', () => {
    const ipCore = makeStandardBusIpCore();
    (ipCore.busInterfaces![0] as unknown as Record<string, unknown>).portFields = {
      awaddr: [{ name: 'page', bits: '[15:12]' }],
    };
    const mutations: Array<[Array<string | number>, unknown]>[] = [];
    const { result } = renderHook(() =>
      useGroupPorts(ipCore, (m) => mutations.push(m), makeBusDefs)
    );

    act(() => result.current.ungroupBusInterface(0));

    const restored = mutations[0][0][1] as Array<{ name: string; fields?: unknown[] }>;
    expect(restored.find((p) => p.name === 's_axi_awaddr')?.fields).toEqual([
      { name: 'page', bits: '[15:12]' },
    ]);
    expect('fields' in restored.find((p) => p.name === 's_axi_wdata')!).toBe(false);
  });

  it('moves conduit port fields back to the restored ports', () => {
    const ipCore = {
      ports: [],
      busInterfaces: [
        {
          name: 'dbg',
          type: 'ipcraft:busif:conduit:1.0',
          mode: 'conduit',
          conduitPorts: [
            { name: 'dbg_val', direction: 'out', width: 4, fields: [{ name: 'n', bits: '[3:0]' }] },
            { name: 'dbg_other', direction: 'in', width: 1 },
          ],
        },
      ],
    } as unknown as IpCore;
    const mutations: Array<[Array<string | number>, unknown]>[] = [];
    const { result } = renderHook(() => useGroupPorts(ipCore, (m) => mutations.push(m)));

    act(() => result.current.ungroupBusInterface(0));

    expect(mutations[0][0][1]).toEqual([
      { name: 'dbg_val', direction: 'out', width: 4, fields: [{ name: 'n', bits: '[3:0]' }] },
      { name: 'dbg_other', direction: 'in', width: 1 },
    ]);
  });
});
