import type { BusInterface } from '../../../domain/ipcore.types';
import {
  contractForMode,
  normalizeBusLibrary,
  portPresence,
  resolveBusInterface,
} from '../../../shared/busContracts';
import { builtinBusLibrary } from '../../helpers/busLibrary';

const library = builtinBusLibrary();
const AXI4_LITE = 'ipcraft:busif:axi4_lite:1.0';
const AXI4_FULL = 'ipcraft:busif:axi4_full:1.0';

/** LINK is optional except for the producer, IRQ is required except for the producer. */
const CUSTOM = normalizeBusLibrary([
  {
    sourceFile: '/workspace/link.yml',
    sourceKind: 'workspace',
    definitions: {
      LINK: {
        busType: { vendor: 'acme', library: 'busif', name: 'link', version: '1.0' },
        contract: {
          version: 1,
          interfaceKind: 'streaming',
          modePolicy: { producer: 'source', consumer: 'sink', aliases: { master: 'source' } },
          interfaceProperties: {},
          constraints: [],
        },
        ports: [
          { name: 'DATA', direction: 'out', presence: 'required' },
          { name: 'LINK', direction: 'out', presence: 'optional', producerPresence: 'required' },
          { name: 'IRQ', direction: 'in', presence: 'required', producerPresence: 'optional' },
        ],
      },
    },
  },
]).definitions.LINK;

const presences = (contract: typeof CUSTOM) => contract.ports.map((port) => port.presence);

describe('producerPresence', () => {
  it('is kept by the normalizer only where a port declares it', () => {
    expect(CUSTOM.ports.map((port) => port.producerPresence)).toEqual([
      undefined,
      'required',
      'optional',
    ]);
    expect(CUSTOM.ports[0]).not.toHaveProperty('producerPresence');
  });

  it('replaces the presence of a port only for the producer', () => {
    const [data, link] = CUSTOM.ports;
    expect(portPresence(link, true)).toBe('required');
    expect(portPresence(link, false)).toBe('optional');
    expect(portPresence(data, true)).toBe('required');
  });
});

describe('contractForMode', () => {
  it.each(['source', 'master', ' Source '])('has the presence of the producer for %p', (mode) => {
    const contract = contractForMode(CUSTOM, mode);
    expect(presences(contract)).toEqual(['required', 'required', 'optional']);
    expect(Object.isFrozen(contract)).toBe(true);
    expect(Object.isFrozen(contract.ports)).toBe(true);
    expect(contract.ports.every((port) => Object.isFrozen(port))).toBe(true);
    expect(presences(CUSTOM)).toEqual(['required', 'optional', 'required']);
  });

  it.each(['sink', 'conduit', '', undefined, null])(
    'is the same contract for %p, which is not the producer',
    (mode) => {
      expect(contractForMode(CUSTOM, mode)).toBe(CUSTOM);
    }
  );

  it('is the same contract when no presence differs, also when applied twice', () => {
    const { AXI_STREAM } = library.definitions;
    expect(contractForMode(AXI_STREAM, 'master')).toBe(AXI_STREAM);
    const once = contractForMode(CUSTOM, 'source');
    expect(contractForMode(once, 'source')).toBe(once);
  });
});

describe('resolveBusInterface with producerPresence', () => {
  const resolve = (type: string, mode: string, extra: Partial<BusInterface> = {}) =>
    resolveBusInterface({
      busInterface: { name: 'axi', type, mode, ...extra },
      busIndex: 0,
      parameters: [],
      library,
    });
  const extraPorts = (resolution: ReturnType<typeof resolve>) =>
    resolution.activePorts
      .map((port) => port.name)
      .filter((name) => ['AWPROT', 'ARPROT', 'WLAST'].includes(name));

  it.each([
    [AXI4_LITE, ['AWPROT', 'ARPROT']],
    [AXI4_FULL, ['AWPROT', 'WLAST', 'ARPROT']],
  ])('activates the ports of a master of %s, but not of a slave', (type, ports) => {
    const master = resolve(type, 'master');
    expect(extraPorts(master)).toEqual(ports);
    expect(master.diagnostics).toEqual([]);
    expect(master.activePorts.find((port) => port.name === 'AWPROT')).toMatchObject({
      effectiveDirection: 'out',
      effectiveWidth: { state: 'concrete', value: 3 },
    });
    expect(extraPorts(resolve(type, 'slave'))).toEqual([]);
  });

  it('returns the contract with the presences of the mode', () => {
    const presenceOfAwprot = (mode: string) =>
      resolve(AXI4_LITE, mode).match?.contract.ports.find((port) => port.name === 'AWPROT')
        ?.presence;
    expect(presenceOfAwprot('master')).toBe('required');
    expect(presenceOfAwprot('slave')).toBe('optional');
    expect(resolve(AXI4_LITE, 'slave').match?.contract).toBe(library.definitions.AXI4_LITE);
  });

  it('uses the presence of both modes for an unknown mode', () => {
    expect(extraPorts(resolve(AXI4_LITE, 'monitor'))).toEqual([]);
  });

  it('lets absentPorts win, and does not duplicate a port that is also listed as optional', () => {
    expect(extraPorts(resolve(AXI4_LITE, 'master', { absentPorts: ['AWPROT'] }))).toEqual([
      'ARPROT',
    ]);
    expect(
      extraPorts(
        resolve(AXI4_LITE, 'master', {
          absentPorts: ['AWPROT'],
          useOptionalPorts: ['AWPROT', 'ARPROT'],
        })
      )
    ).toEqual(['ARPROT']);
    expect(
      extraPorts(resolve(AXI4_LITE, 'master', { useOptionalPorts: ['AWPROT', 'ARPROT'] }))
    ).toEqual(['AWPROT', 'ARPROT']);
  });
});
