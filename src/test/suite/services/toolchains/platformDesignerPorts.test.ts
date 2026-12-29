import { platformDesignerPortWarnings } from '../../../../services/toolchains/platformDesignerPorts';

const iface = (name: string, type: string, isSlave: boolean, ...ports: string[]) => ({
  name,
  type,
  is_consumer: isSlave,
  ports: ports.map((logical_name) => ({ logical_name })),
});
const warningsFor = (...interfaces: Array<Record<string, unknown>>) =>
  platformDesignerPortWarnings(interfaces, (type) => String(type));
const ADDRESS_AND_DATA = ['AWADDR', 'WDATA', 'ARADDR'];

describe('platformDesignerPortWarnings', () => {
  it('names the older versions for an AXI4-Lite slave', () => {
    expect(warningsFor(iface('S', 'axi4lite', true, ...ADDRESS_AND_DATA))).toEqual([
      expect.stringMatching(/21\.1\.1.*25\.1 accepts.*S: useOptionalPorts: \[AWPROT, ARPROT\]\.$/),
    ]);
  });

  it.each([
    ['axi4lite', 'AWPROT, ARPROT'],
    ['axi4', 'AWPROT, WLAST, ARPROT'],
  ])('says that Platform Designer rejects an %s master', (type, ports) => {
    const warnings = warningsFor(iface('M', type, false, ...ADDRESS_AND_DATA));
    expect(warnings).toEqual([expect.stringContaining(`M: useOptionalPorts: [${ports}]`)]);
    expect(warnings[0]).not.toContain('21.1.1');
  });

  it('names only what is missing on the channels that the interface has', () => {
    const [warning] = warningsFor(
      iface('A', 'axi4lite', false, 'AWADDR', 'AWPROT', 'ARADDR'),
      iface('B', 'axi4', false, 'ARADDR'),
      iface('C', 'axi4lite', false, 'AWADDR', 'AWPROT', 'ARADDR', 'ARPROT')
    );
    expect(warning).toContain('A: useOptionalPorts: [ARPROT]; B: useOptionalPorts: [ARPROT].');
    expect(warning).not.toContain('C:');
  });

  it('is silent for interfaces that do not need the signals', () => {
    expect(
      warningsFor(
        iface('F', 'axi4', true, ...ADDRESS_AND_DATA),
        iface('T', 'axi4stream', true, 'TDATA'),
        iface('V', 'avalon', false, 'address')
      )
    ).toEqual([]);
  });
});
