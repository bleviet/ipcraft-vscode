import * as yaml from 'js-yaml';
import * as fs from 'fs';
import * as path from 'path';
import * as os from 'os';
import {
  crc32Hex,
  generateComponentXml as generateComponentXmlImpl,
  generateCustomBusDefs as generateCustomBusDefsCurrent,
} from '../../../generator/VivadoComponentXmlGenerator';
import { AVALON_RTL_PORTS } from '../../../generator/vivadoBusCatalog';
import { parseComponentXmlText as parseComponentXmlTextImpl } from '../../../parser/ComponentXmlParser';
import { parseVivadoInterfaceFiles } from '../../../parser/VivadoInterfaceXmlParser';
import type { BusDefinitions, IpCoreData } from '../../../generator/types';
import type { NormalizedMemoryMap } from '../../../domain/internal.types';
import { parseMemoryMap } from '../../../domain/parse';
import { resolveVersionRefsInMap } from '../../../shared/versioning/resolveVersionRefs';
import { xguiVersionSuffix } from '../../../generator/xguiFileName';
import { builtinBusDefinitionSources, builtinBusLibrary } from '../../helpers/busLibrary';
import { normalizeBusLibrary } from '../../../shared/busContracts';
import type { BusDefinitionFile } from '../../../domain/busDefinition.types';

function libraryWithDefinitions(definitions: BusDefinitions) {
  const customDefinitions = Object.fromEntries(
    Object.entries(definitions).filter(([, definition]) => definition.busType)
  ) as BusDefinitionFile;
  if (Object.keys(customDefinitions).length === 0) {
    return builtinBusLibrary();
  }
  return normalizeBusLibrary([
    ...builtinBusDefinitionSources(),
    {
      sourceFile: '/workspace/test-bus-definitions.yml',
      sourceKind: 'workspace',
      definitions: customDefinitions,
    },
  ]);
}

const generateComponentXml = (
  ipCore: IpCoreData,
  definitions: BusDefinitions,
  options: Record<string, unknown> = {}
) =>
  generateComponentXmlImpl(ipCore, definitions, {
    ...options,
    busLibrary: libraryWithDefinitions(definitions),
  });
const generateCustomBusDefs = (ipCore: IpCoreData, definitions: BusDefinitions) =>
  generateCustomBusDefsCurrent(ipCore, libraryWithDefinitions(definitions));
const parseComponentXmlText = (text: string) =>
  parseComponentXmlTextImpl(text, { busLibrary: builtinBusLibrary() });

const compilationOrder = jest.requireActual<typeof import('../../../utils/compilationOrder')>(
  '../../../utils/compilationOrder'
);

// ── Fixtures ─────────────────────────────────────────────────────────────────

const AXI4L_PORTS = [
  { name: 'AWADDR', width: 8, direction: 'out' },
  { name: 'AWVALID', width: 1, direction: 'out' },
  { name: 'AWREADY', width: 1, direction: 'in' },
  { name: 'WDATA', width: 32, direction: 'out' },
  { name: 'WSTRB', width: 4, direction: 'out' },
  { name: 'WVALID', width: 1, direction: 'out' },
  { name: 'WREADY', width: 1, direction: 'in' },
  { name: 'BRESP', width: 2, direction: 'in' },
  { name: 'BVALID', width: 1, direction: 'in' },
  { name: 'BREADY', width: 1, direction: 'out' },
  { name: 'ARADDR', width: 8, direction: 'out' },
  { name: 'ARVALID', width: 1, direction: 'out' },
  { name: 'ARREADY', width: 1, direction: 'in' },
  { name: 'RDATA', width: 32, direction: 'in' },
  { name: 'RRESP', width: 2, direction: 'in' },
  { name: 'RVALID', width: 1, direction: 'in' },
  { name: 'RREADY', width: 1, direction: 'out' },
];

const BUS_DEFS: BusDefinitions = {
  AXI4_LITE: { ports: AXI4L_PORTS },
  AXI4_FULL: { ports: AXI4L_PORTS },
  AXI_STREAM: {
    ports: [
      { name: 'TDATA', width: 8, direction: 'out' },
      { name: 'TVALID', width: 1, direction: 'out' },
      { name: 'TREADY', width: 1, direction: 'in' },
      { name: 'TLAST', width: 1, direction: 'out' },
      { name: 'TKEEP', width: 4, direction: 'out', presence: 'optional' },
    ],
  },
};

function makeIp(overrides: Partial<IpCoreData> = {}): IpCoreData {
  return {
    vlnv: { vendor: 'acme', library: 'ip', name: 'my_core', version: '2.0.0' },
    description: 'A test core',
    clocks: [{ name: 'clk' }],
    resets: [{ name: 'rst_n', polarity: 'activeLow' }],
    busInterfaces: [
      {
        name: 's_axi',
        type: 'ipcraft:busif:axi4_lite:1.0',
        mode: 'slave',
        physicalPrefix: 's_axi_',
        associatedClock: 'clk',
        associatedReset: 'rst_n',
        useOptionalPorts: [],
        portWidthOverrides: {},
      },
    ],
    ports: [{ name: 'out_port', direction: 'out', width: 8 }],
    parameters: [],
    ...overrides,
  };
}

async function gen(overrides: Partial<IpCoreData> = {}, options = {}) {
  return generateComponentXml(makeIp(overrides), BUS_DEFS, options);
}

// ── Tests ─────────────────────────────────────────────────────────────────────

describe('generateComponentXml', () => {
  describe('VLNV header', () => {
    it('emits vendor, library, name, version', async () => {
      const xml = await gen();
      expect(xml).toContain('<spirit:vendor>acme</spirit:vendor>');
      expect(xml).toContain('<spirit:library>ip</spirit:library>');
      expect(xml).toContain('<spirit:name>my_core</spirit:name>');
      expect(xml).toContain('<spirit:version>2.0.0</spirit:version>');
    });

    it('uses default vlnv when absent', async () => {
      const xml = await generateComponentXml({ busInterfaces: [] }, BUS_DEFS);
      expect(xml).toContain('<spirit:vendor>user</spirit:vendor>');
      expect(xml).toContain('<spirit:library>ip</spirit:library>');
      expect(xml).toContain('<spirit:name>ip_core</spirit:name>');
    });

    it('escapes XML special characters', async () => {
      const xml = await gen({ description: 'Core for <test> & "examples"' });
      expect(xml).toContain('Core for &lt;test&gt; &amp; &quot;examples&quot;');
    });
  });

  describe('AXI4-Lite bus interface', () => {
    it('uses xilinx.com interface aximm bus type', async () => {
      const xml = await gen();
      expect(xml).toContain(
        'spirit:vendor="xilinx.com" spirit:library="interface" spirit:name="aximm"'
      );
      expect(xml).toContain(
        'spirit:vendor="xilinx.com" spirit:library="interface" spirit:name="aximm_rtl"'
      );
    });

    it('emits <spirit:slave /> for slave mode', async () => {
      const xml = await gen();
      expect(xml).toContain('<spirit:slave />');
    });

    it('emits <spirit:master /> for master mode', async () => {
      const xml = await gen({
        busInterfaces: [
          {
            name: 'm_axi',
            type: 'ipcraft:busif:axi4_lite:1.0',
            mode: 'master',
            physicalPrefix: 'm_axi_',
            useOptionalPorts: [],
            portWidthOverrides: {},
          },
        ],
      });
      expect(xml).toContain('<spirit:master />');
    });

    it('includes PROTOCOL=AXI4LITE parameter', async () => {
      const xml = await gen();
      expect(xml).toContain('<spirit:name>PROTOCOL</spirit:name>');
      expect(xml).toContain('>AXI4LITE<');
    });

    it('builds portMaps from bus library', async () => {
      const xml = await gen();
      expect(xml).toContain('<spirit:name>AWADDR</spirit:name>');
      expect(xml).toContain('<spirit:name>s_axi_awaddr</spirit:name>');
      expect(xml).toContain('<spirit:name>WDATA</spirit:name>');
      expect(xml).toContain('<spirit:name>s_axi_wdata</spirit:name>');
    });
  });

  describe('AXI4 Full bus interface', () => {
    it('includes PROTOCOL=AXI4', async () => {
      const xml = await gen({
        busInterfaces: [
          {
            name: 's_axi',
            type: 'ipcraft:busif:axi4_full:1.0',
            mode: 'slave',
            physicalPrefix: 's_axi_',
            useOptionalPorts: [],
            portWidthOverrides: {},
          },
        ],
      });
      expect(xml).toContain('>AXI4<');
      expect(xml).not.toContain('>AXI4LITE<');
    });
  });

  describe('Avalon-MM polarity port maps', () => {
    const avmmDefinitions: BusDefinitions = {
      AVALON_MEMORY_MAPPED: {
        ports: [
          {
            name: 'write',
            width: 1,
            direction: 'out',
            presence: 'optional',
          },
          {
            name: 'byteenable',
            width: 4,
            direction: 'out',
            presence: 'optional',
            role: 'byteQualifier',
          },
        ],
      },
    };

    function importedAvalon(logicalRole: string, physicalName: string): IpCoreData {
      const source = `<?xml version="1.0" encoding="UTF-8"?>
<spirit:component xmlns:spirit="http://www.spiritconsortium.org/XMLSchema/SPIRIT/1685-2009">
  <spirit:vendor>acme</spirit:vendor><spirit:library>ip</spirit:library>
  <spirit:name>polarity_core</spirit:name><spirit:version>1.0</spirit:version>
  <spirit:busInterfaces><spirit:busInterface>
    <spirit:name>avs</spirit:name>
    <spirit:busType spirit:vendor="xilinx.com" spirit:library="interface" spirit:name="avalon" spirit:version="1.0"/>
    <spirit:slave/>
    <spirit:portMaps>
      <spirit:portMap>
        <spirit:logicalPort><spirit:name>${logicalRole}</spirit:name></spirit:logicalPort>
        <spirit:physicalPort><spirit:name>${physicalName}</spirit:name></spirit:physicalPort>
      </spirit:portMap>
      <spirit:portMap>
        <spirit:logicalPort><spirit:name>write</spirit:name></spirit:logicalPort>
        <spirit:physicalPort><spirit:name>avs_write</spirit:name></spirit:physicalPort>
      </spirit:portMap>
    </spirit:portMaps>
  </spirit:busInterface></spirit:busInterfaces>
  <spirit:model><spirit:ports><spirit:port>
    <spirit:name>${physicalName}</spirit:name><spirit:wire><spirit:direction>in</spirit:direction>
    <spirit:vector><spirit:left>3</spirit:left><spirit:right>0</spirit:right></spirit:vector>
    </spirit:wire>
  </spirit:port><spirit:port>
    <spirit:name>avs_write</spirit:name><spirit:wire><spirit:direction>in</spirit:direction></spirit:wire>
  </spirit:port></spirit:ports></spirit:model>
</spirit:component>`;
      return yaml.load(
        parseComponentXmlTextImpl(source, { busLibrary: builtinBusLibrary() }).ipYamlText
      ) as IpCoreData;
    }

    it.each([
      {
        label: 'active-low semantic role with a positive-looking physical suffix',
        logicalRole: 'byteenable_n',
        generatedLogicalRole: 'byteenable_n',
        physicalName: 'avs_byteenable',
        polarity: 'activeLow',
        nameOverride: 'byteenable',
      },
      {
        label: 'active-high semantic role with an _n-looking physical suffix',
        logicalRole: 'byteenable',
        // Native avalon_rtl: Vivado requires the uppercase logical name.
        generatedLogicalRole: 'BYTEENABLE',
        physicalName: 'avs_byteenable_n',
        polarity: undefined,
        nameOverride: 'byteenable_n',
      },
    ])(
      'preserves $label across IP-XACT import, generation, and re-import',
      async ({ logicalRole, generatedLogicalRole, physicalName, polarity, nameOverride }) => {
        const imported = importedAvalon(logicalRole, physicalName);
        expect(imported.busInterfaces?.[0]).toMatchObject({
          physicalPrefix: 'avs_',
          portNameOverrides: { byteenable: nameOverride },
          ...(polarity ? { portPolarityOverrides: { byteenable: polarity } } : {}),
        });
        const generated = await generateComponentXmlImpl(imported, avmmDefinitions, {
          busLibrary: builtinBusLibrary(),
        });
        const interfaceStart = generated.indexOf('<spirit:name>avs</spirit:name>');
        const interfaceBlock = generated.slice(
          interfaceStart,
          generated.indexOf('</spirit:busInterface>', interfaceStart)
        );

        // An alternate polarity role cannot map onto Xilinx's avalon_rtl, which declares
        // only the active-high ports; it uses IPCraft's own bus definition instead.
        expect(interfaceBlock.includes('spirit:name="avalon_rtl"')).toBe(!polarity);
        expect(interfaceBlock).toMatch(
          new RegExp(
            `<spirit:logicalPort>[\\s\\S]*?<spirit:name>${generatedLogicalRole}</spirit:name>[\\s\\S]*?` +
              `<spirit:physicalPort>[\\s\\S]*?<spirit:name>${physicalName}</spirit:name>`
          )
        );
        const reimported = yaml.load(
          parseComponentXmlTextImpl(generated, { busLibrary: builtinBusLibrary() }).ipYamlText
        ) as IpCoreData;
        expect(reimported.busInterfaces?.[0]).toMatchObject({
          portNameOverrides: { byteenable: nameOverride },
          ...(polarity ? { portPolarityOverrides: { byteenable: polarity } } : {}),
        });
        expect(reimported.busInterfaces?.[0].useOptionalPorts).toEqual(
          expect.arrayContaining(['byteenable', 'write'])
        );
        if (!polarity) {
          expect(reimported.busInterfaces?.[0].portPolarityOverrides).toBeUndefined();
        }
      }
    );
  });

  describe('Avalon-ST contract metadata', () => {
    const avalonInterface: NonNullable<IpCoreData['busInterfaces']>[number] = {
      name: 'stream',
      type: 'ipcraft:busif:avalon_st:1.0',
      mode: 'source',
      physicalPrefix: 'stream_',
      endianness: 'big',
      portWidthOverrides: { data: 5 },
      interfaceProperties: {
        dataBitsPerSymbol: 1,
        symbolsPerBeat: 5,
        readyLatency: 0,
      },
    };

    it('keeps the custom Avalon identity and mirrors authored properties', async () => {
      const xml = await gen({ busInterfaces: [avalonInterface] });

      expect(xml).toContain('spirit:vendor="ipcraft"');
      expect(xml).toContain('spirit:name="avalon_st"');
      expect(xml).not.toContain('spirit:name="axis"');
      expect(xml).toContain('xmlns:ipcraft="urn:ipcraft:interface-contract:1"');
      expect(xml).toContain('<ipcraft:property name="dataBitsPerSymbol" value="1" />');
      expect(xml).toContain('<ipcraft:property name="symbolsPerBeat" value="5" />');
      expect(xml).toContain('<ipcraft:property name="endianness" value="big" />');
      expect(xml).toContain('<spirit:name>data</spirit:name>');
      expect(xml).toContain('<spirit:name>stream_data</spirit:name>');
    });

    it('exports vendor defaults as standard parameters but keeps an empty authorship mirror', async () => {
      const xml = await gen({
        busInterfaces: [
          {
            name: 'stream',
            type: 'ipcraft:busif:avalon_st:1.0',
            mode: 'source',
            physicalPrefix: 'stream_',
          },
        ],
      });

      expect(xml).toMatch(
        /<spirit:name>dataBitsPerSymbol<\/spirit:name>[\s\S]*?<spirit:value[^>]*>8<\/spirit:value>/
      );
      expect(xml).toMatch(
        /<spirit:name>symbolsPerBeat<\/spirit:name>[\s\S]*?<spirit:value[^>]*>4<\/spirit:value>/
      );
      expect(xml).toMatch(
        /<ipcraft:interfaceContract version="1">\s*<\/ipcraft:interfaceContract>/
      );

      const parsed = yaml.load(parseComponentXmlText(xml).ipYamlText) as IpCoreData;
      expect(parsed.busInterfaces?.[0].interfaceProperties).toBeUndefined();
      expect(parsed.busInterfaces?.[0].endianness).toBeUndefined();
    });

    it('preserves explicitly authored little endianness in the mirror', async () => {
      const xml = await gen({
        busInterfaces: [
          {
            name: 'stream',
            type: 'ipcraft:busif:avalon_st:1.0',
            mode: 'source',
            physicalPrefix: 'stream_',
            endianness: 'little',
          },
        ],
      });

      expect(xml).toContain('<ipcraft:property name="endianness" value="little" />');
      const parsed = yaml.load(parseComponentXmlText(xml).ipYamlText) as IpCoreData;
      expect(parsed.busInterfaces?.[0].endianness).toBe('little');
    });

    it('does not mirror an invalid runtime endianness value', async () => {
      const invalidInterface = {
        name: 'stream',
        type: 'ipcraft:busif:avalon_st:1.0',
        mode: 'source',
        physicalPrefix: 'stream_',
        endianness: null,
      } as unknown as NonNullable<IpCoreData['busInterfaces']>[number];

      const xml = await gen({ busInterfaces: [invalidInterface] });

      expect(xml).not.toContain('<ipcraft:property name="endianness"');
    });

    it('uses the contract-derived width for an active empty port', async () => {
      const xml = await gen({
        busInterfaces: [{ ...avalonInterface, useOptionalPorts: ['empty'] }],
      });
      const portStart = xml.lastIndexOf('<spirit:name>stream_empty</spirit:name>');
      const portXml = xml.slice(portStart, portStart + 500);

      expect(portStart).toBeGreaterThan(-1);
      expect(portXml).toContain('<spirit:left spirit:format="long">2</spirit:left>');
    });

    it('bundles one non-addressable bus and abstraction definition per VLNV', () => {
      const files = generateCustomBusDefs(
        makeIp({ busInterfaces: [avalonInterface, { ...avalonInterface, name: 'stream_2' }] }),
        BUS_DEFS
      );

      expect(Object.keys(files).sort()).toEqual([
        'busdef/avalon_st.xml',
        'busdef/avalon_st_rtl.xml',
      ]);
      expect(files['busdef/avalon_st.xml']).toContain(
        '<spirit:isAddressable>false</spirit:isAddressable>'
      );
    });
  });

  describe('legacy contract-less custom metadata', () => {
    it('does not claim an IPCraft version-1 contract or mirror opaque properties', async () => {
      const definitions: BusDefinitions = {
        LEGACY: {
          busType: { vendor: 'acme', library: 'busif', name: 'legacy', version: '1.0' },
          ports: [{ name: 'DATA', width: 8, direction: 'out' }],
        },
      };
      const library = normalizeBusLibrary([
        {
          sourceFile: '/workspace/legacy.yml',
          sourceKind: 'workspace',
          definitions: definitions as BusDefinitionFile,
        },
      ]);
      const xml = await generateComponentXmlImpl(
        makeIp({
          busInterfaces: [
            {
              name: 'legacy',
              type: 'acme:busif:legacy:1.0',
              mode: 'master',
              physicalPrefix: 'legacy_',
              interfaceProperties: { vendorOpaque: 42 },
            },
          ],
        }),
        definitions,
        { busLibrary: library }
      );

      expect(xml).not.toContain('<ipcraft:interfaceContract');
      expect(xml).not.toContain('vendorOpaque');
    });
  });

  describe('AXI-Stream bus interface', () => {
    async function makeAxis(mode: string) {
      return gen({
        busInterfaces: [
          {
            name: 'axis_s',
            type: 'ipcraft:busif:axi_stream:1.0',
            mode,
            physicalPrefix: 'axis_s_',
            useOptionalPorts: [],
            portWidthOverrides: {},
          },
        ],
      });
    }

    it('uses xilinx.com interface axis bus type', async () => {
      const xml = await makeAxis('slave');
      expect(xml).toContain(
        'spirit:vendor="xilinx.com" spirit:library="interface" spirit:name="axis"'
      );
    });

    it('does not include PROTOCOL parameter', async () => {
      const xml = await makeAxis('slave');
      const axisBusSection = xml.slice(
        xml.indexOf('<spirit:busInterface>'),
        xml.indexOf('</spirit:busInterface>') + 22
      );
      expect(axisBusSection).not.toContain('<spirit:name>PROTOCOL</spirit:name>');
    });

    it('emits slave for sink mode', async () => {
      expect(await makeAxis('sink')).toContain('<spirit:slave />');
    });

    it('emits master for source mode', async () => {
      expect(await makeAxis('source')).toContain('<spirit:master />');
    });

    it('uses the TDATA-derived width for an active TKEEP port', async () => {
      const xml = await gen({
        busInterfaces: [
          {
            name: 'm_axis',
            type: 'ipcraft:busif:axi_stream:1.0',
            mode: 'master',
            physicalPrefix: 'm_axis_',
            useOptionalPorts: ['TKEEP'],
            portWidthOverrides: { TDATA: 64 },
          },
        ],
      });
      const portStart = xml.lastIndexOf('<spirit:name>m_axis_tkeep</spirit:name>');
      const portXml = xml.slice(portStart, portStart + 500);

      expect(portStart).toBeGreaterThan(-1);
      expect(portXml).toContain('<spirit:left spirit:format="long">7</spirit:left>');
    });

    it('preserves the parameter dependency of a derived TKEEP width', async () => {
      const xml = await gen({
        parameters: [{ name: 'DATA_WIDTH', value: 64 }],
        busInterfaces: [
          {
            name: 'm_axis',
            type: 'ipcraft:busif:axi_stream:1.0',
            mode: 'master',
            physicalPrefix: 'm_axis_',
            useOptionalPorts: ['TKEEP'],
            portWidthOverrides: { TDATA: 'DATA_WIDTH' },
          },
        ],
      });
      const portStart = xml.lastIndexOf('<spirit:name>m_axis_tkeep</spirit:name>');
      const portXml = xml.slice(portStart, portStart + 700);

      expect(portXml).toContain('spirit:resolve="dependent"');
      expect(portXml).toContain('MODELPARAM_VALUE.DATA_WIDTH');
      expect(portXml).toContain('/8');
    });
  });

  describe('Avalon-MM bus interface', () => {
    // The shipped IPCraft library, not a stub: the defects below came from
    // library ports that no hand-written fixture used.
    const avalonLibrary = yaml.load(
      fs.readFileSync(
        path.resolve(__dirname, '../../../../ipcraft-spec/bus_definitions/avalon_mm.yml'),
        'utf8'
      )
    ) as BusDefinitions;
    const avalonBusDefs: BusDefinitions = { ...BUS_DEFS, ...avalonLibrary };
    const allOptionalPorts = (avalonLibrary.AVALON_MEMORY_MAPPED.ports ?? [])
      .map((p) => String(p.name))
      .filter((n) => n !== 'clk' && n !== 'reset');

    function avalonIp(mode: string): IpCoreData {
      return makeIp({
        busInterfaces: [
          {
            name: 's0',
            type: 'ipcraft:busif:avalon_mm:1.0',
            mode,
            physicalPrefix: 's0_',
            useOptionalPorts: allOptionalPorts,
            portWidthOverrides: { address: 12, burstcount: 4 },
          },
        ],
      });
    }

    function logicalNames(xml: string): string[] {
      const block = xml.slice(
        xml.indexOf('<spirit:name>s0</spirit:name>'),
        xml.indexOf('</spirit:busInterface>', xml.indexOf('<spirit:name>s0</spirit:name>'))
      );
      return [...block.matchAll(/<spirit:logicalPort>\s*<spirit:name>([^<]+)</g)].map((m) => m[1]);
    }

    // Vivado matches logical names exactly (IP_Flow 19-4729, issue #215) and
    // rejects names avalon_rtl does not declare (IP_Flow 19-568).
    it.each(['slave', 'master'])(
      'maps every %s port avalon_rtl declares, in its uppercase spelling, and no other',
      async (mode) => {
        const xml = await generateComponentXml(avalonIp(mode), avalonBusDefs);
        expect(xml).toContain('spirit:name="avalon_rtl"');
        expect([...logicalNames(xml)].sort()).toEqual([...AVALON_RTL_PORTS].sort());
        expect(xml).toContain(
          '<spirit:logicalPort>\n            <spirit:name>ADDRESS</spirit:name>\n          </spirit:logicalPort>\n          <spirit:physicalPort>\n            <spirit:name>s0_address</spirit:name>'
        );
      }
    );

    it('keeps ports avalon_rtl lacks as plain component ports', async () => {
      const xml = await generateComponentXml(avalonIp('slave'), avalonBusDefs);
      const model = xml.slice(xml.indexOf('<spirit:model>'));
      // Active-low variants are polarity overrides of read/write/..., not separate ports,
      // so debugaccess is the only library port avalon_rtl lacks.
      expect(logicalNames(xml)).not.toContain('DEBUGACCESS');
      expect(model).toContain('<spirit:name>s0_debugaccess</spirit:name>');
    });

    it('re-imports as IPCraft Avalon-MM with library-spelled overrides', async () => {
      const xml = await generateComponentXml(avalonIp('slave'), avalonBusDefs);
      const ip = yaml.load(parseComponentXmlText(xml).ipYamlText) as {
        busInterfaces: Array<Record<string, unknown>>;
        ports?: Array<{ name: string }>;
      };
      const iface = ip.busInterfaces.find((b) => b.name === 's0');
      expect(iface).toMatchObject({
        type: 'ipcraft:busif:avalon_mm:1.0',
        mode: 'slave',
        physicalPrefix: 's0_',
        portWidthOverrides: { address: 12, burstcount: 4 },
      });
      expect(iface?.rawPortMaps).toBeUndefined();
      // Ports avalon_rtl lacks are plain ports in component.xml; import folds them back.
      expect([...(iface?.useOptionalPorts as string[])].sort()).toEqual(
        [...allOptionalPorts].sort()
      );
      expect((ip.ports ?? []).filter((p) => p.name.startsWith('s0_'))).toEqual([]);
    });
  });

  describe('Avalon-MM interface with only ports avalon_rtl lacks', () => {
    it('emits no bus interface and declares its ports as plain ports', async () => {
      const avalonLibrary = yaml.load(
        fs.readFileSync(
          path.resolve(__dirname, '../../../../ipcraft-spec/bus_definitions/avalon_mm.yml'),
          'utf8'
        )
      ) as BusDefinitions;
      const xml = await generateComponentXml(
        makeIp({
          busInterfaces: [
            {
              name: 's0',
              type: 'ipcraft:busif:avalon_mm:1.0',
              mode: 'slave',
              physicalPrefix: 's0_',
              associatedClock: 'clk',
              useOptionalPorts: ['debugaccess'],
            },
          ],
        }),
        avalonLibrary
      );
      expect(xml).not.toContain('<spirit:busInterface>\n      <spirit:name>s0<');
      expect(xml).not.toMatch(/ASSOCIATED_BUSIF[^<]*>[^<]*S0/);
      const model = xml.slice(xml.indexOf('<spirit:model>'));
      expect(model).toContain('<spirit:name>s0_debugaccess</spirit:name>');
    });
  });

  describe('interfaces Vivado cannot resolve as a bus', () => {
    const conduitPorts = [{ name: 'trace_data', direction: 'out', width: 8 }];

    it.each([
      ['a conduit type spelled differently', 'acme:busif:my_conduit:1.0'],
      ['a user VLNV with no busdef', 'acme:busif:debug_port:1.0'],
    ])('declares the ports of %s as plain ports', async (_label, type) => {
      const xml = await generateComponentXml(
        makeIp({
          busInterfaces: [
            {
              name: 'DBG',
              type,
              mode: 'conduit',
              physicalPrefix: 'dbg_',
              associatedClock: 'clk',
              conduitPorts,
            },
          ],
        }),
        BUS_DEFS
      );
      expect(xml).not.toContain('<spirit:name>DBG</spirit:name>');
      expect(xml).not.toMatch(/ASSOCIATED_BUSIF[^<]*>[^<]*DBG/);
      expect(xml.slice(xml.indexOf('<spirit:model>'))).toContain(
        '<spirit:name>dbg_trace_data</spirit:name>'
      );
    });

    it('keeps an imported unknown bus type with raw port maps as a bus interface', async () => {
      const xml = await generateComponentXml(
        makeIp({
          busInterfaces: [
            {
              name: 'FIFO',
              type: 'acme:busif:fifo:1.0',
              mode: 'master',
              busTypeVlnv: { vendor: 'acme', library: 'busif', name: 'fifo', version: '1.0' },
              rawPortMaps: [{ logical: 'DATA', physical: 'fifo_data', direction: 'out', width: 8 }],
            },
          ],
        }),
        BUS_DEFS
      );
      expect(xml).toContain('<spirit:name>FIFO</spirit:name>');
      expect(xml).toContain('<spirit:name>fifo_data</spirit:name>');
    });
  });

  describe('generic conduit interface', () => {
    const conduitIp = makeIp({
      busInterfaces: [
        {
          name: 'DBG',
          type: 'ipcraft:busif:conduit:1.0',
          mode: 'conduit',
          physicalPrefix: 'dbg_',
          associatedClock: 'clk',
          conduitPorts: [
            { name: 'trace_data', direction: 'out', width: 8 },
            { name: 'trigger', direction: 'in', width: 4 },
          ],
          useOptionalPorts: [],
          portWidthOverrides: {},
        },
      ],
    });

    // Vivado has no busdef for the generic conduit VLNV (IP_Flow 19-569/19-570).
    it('emits no bus interface and no clock association for it', async () => {
      const xml = await generateComponentXml(conduitIp, BUS_DEFS);
      expect(xml).not.toContain('conduit');
      expect(xml).not.toContain('<spirit:name>DBG</spirit:name>');
      expect(xml).not.toMatch(/ASSOCIATED_BUSIF[^<]*>[^<]*DBG/);
    });

    // Documented limitation: the conduit grouping is not recoverable from component.xml.
    it('re-imports its ports as top-level ports', async () => {
      const xml = await generateComponentXml(conduitIp, BUS_DEFS);
      const ip = yaml.load(parseComponentXmlText(xml).ipYamlText) as {
        busInterfaces?: Array<{ name: string }>;
        ports?: Array<{ name: string }>;
      };
      expect(ip.busInterfaces?.some((b) => b.name === 'DBG') ?? false).toBe(false);
      expect((ip.ports ?? []).map((p) => p.name)).toEqual(
        expect.arrayContaining(['dbg_trace_data', 'dbg_trigger'])
      );
    });

    it('declares its ports as plain component ports', async () => {
      const xml = await generateComponentXml(conduitIp, BUS_DEFS);
      const model = xml.slice(xml.indexOf('<spirit:model>'));
      expect(model).toMatch(
        /<spirit:name>dbg_trace_data<\/spirit:name>\s*<spirit:wire>\s*<spirit:direction>out<\/spirit:direction>\s*<spirit:vector>\s*<spirit:left[^>]*>7</
      );
      expect(model).toMatch(
        /<spirit:name>dbg_trigger<\/spirit:name>\s*<spirit:wire>\s*<spirit:direction>in<\/spirit:direction>\s*<spirit:vector>\s*<spirit:left[^>]*>3</
      );
    });
  });

  it('declares conduit signals named like a clock or reset as model ports', async () => {
    const ip = makeIp({
      busInterfaces: [
        {
          name: 'tx',
          type: 'ipcraft:busif:conduit:1.0',
          mode: 'conduit',
          physicalPrefix: 'tx_',
          conduitPorts: ['clk', 'reset', 'ACLK', 'ARESETn'].map((name) => ({
            name,
            direction: 'out',
            width: 1,
          })),
        },
      ],
    });
    const xml = await generateComponentXml(ip, BUS_DEFS);
    const model = xml.slice(xml.indexOf('<spirit:model>'));
    for (const name of ['tx_clk', 'tx_reset', 'tx_aclk', 'tx_aresetn']) {
      expect(model).toContain(`<spirit:name>${name}</spirit:name>`);
    }
  });

  describe('clock ports of a custom bus definition', () => {
    // The role decides, not the name: clk is a signal of this bus and pixclk is its clock.
    const library = normalizeBusLibrary([
      {
        sourceFile: '/workspace/video.yml',
        sourceKind: 'workspace',
        definitions: {
          VIDEO: {
            busType: { vendor: 'acme.com', library: 'interface', name: 'video', version: '1.0' },
            ports: [
              { name: 'pixclk', width: 1, role: 'clock' },
              { name: 'clk', width: 1, direction: 'out', presence: 'required' },
              { name: 'pixels', width: 8, direction: 'out', presence: 'required', role: 'data' },
            ],
          },
        } as unknown as BusDefinitionFile,
      },
    ]);
    const videoIp = (extra: Record<string, unknown>): IpCoreData =>
      makeIp({
        busInterfaces: [
          {
            name: 'video',
            type: 'acme.com:interface:video:1.0',
            mode: 'master',
            physicalPrefix: 'vid_',
            ...extra,
          },
        ],
      });
    const names = (xml: string, element: string): string[] =>
      [
        ...xml.matchAll(
          new RegExp(`<spirit:${element}>\\s*(?:<spirit:name>)?([^<\\s]+)</spirit:`, 'g')
        ),
      ].map((match) => match[1]);

    it('declares every mapped logical port in the abstraction, and not the clock', async () => {
      const xml = await generateComponentXmlImpl(videoIp({}), {}, { busLibrary: library });
      const files = generateCustomBusDefsCurrent(videoIp({}), library);

      const mapped = names(xml.slice(xml.indexOf('<spirit:name>video<')), 'logicalPort');
      expect(mapped.slice(0, 2)).toEqual(['clk', 'pixels']);
      expect(names(files['busdef/video_rtl.xml'], 'logicalName')).toEqual(['clk', 'pixels']);
    });

    it('does not map a conduit port that has the name of the clock', async () => {
      const conduitPorts = ['pixclk', 'pixels'].map((name) => ({
        name,
        direction: 'out',
        width: 1,
      }));
      const xml = await generateComponentXmlImpl(
        videoIp({ conduitPorts }),
        {},
        { busLibrary: library }
      );
      expect(names(xml, 'logicalPort')).toContain('pixels');
      expect(names(xml, 'logicalPort')).not.toContain('pixclk');
      const model = xml.slice(xml.indexOf('<spirit:model>'));
      expect(model).toContain('<spirit:name>vid_pixclk</spirit:name>');
    });
  });

  describe('unknown bus type (no bus definition)', () => {
    it('splits a well-formed VLNV type into its real components when busTypeVlnv is absent', async () => {
      const xml = await gen({
        busInterfaces: [
          {
            name: 'custom_if',
            type: 'custom:busif:mybus:1.0',
            mode: 'slave',
            physicalPrefix: 'custom_',
            rawPortMaps: [{ logical: 'DATA', physical: 'custom_data', direction: 'out', width: 8 }],
            useOptionalPorts: [],
            portWidthOverrides: {},
          },
        ],
      });
      expect(xml).toContain(
        'spirit:vendor="custom" spirit:library="busif" spirit:name="mybus" spirit:version="1.0"'
      );
      expect(xml).not.toContain('spirit:vendor="user.org"');
    });

    it('declares conduitPorts as plain ports for an interface with no busDefinitions entry', async () => {
      const xml = await gen({
        busInterfaces: [
          {
            name: 'fifo_write',
            type: 'xilinx.com:interface:fifo_write:1.0',
            mode: 'conduit',
            physicalPrefix: null,
            conduitPorts: [
              { name: 'fifo_wr_en', direction: 'out', presence: 'required', width: 1 },
              { name: 'fifo_wr_data', direction: 'out', presence: 'required', width: 8 },
              { name: 'fifo_almost_full', direction: 'in', presence: 'required', width: 1 },
            ],
            useOptionalPorts: [],
            portWidthOverrides: {},
          },
        ],
      });
      // Vivado cannot resolve the type without a busdef, so the ports stay plain
      // component ports instead of a bus interface that would fail check_integrity.
      expect(xml).not.toContain('<spirit:name>fifo_write</spirit:name>');
      const model = xml.slice(xml.indexOf('<spirit:model>'));
      for (const name of ['fifo_wr_en', 'fifo_wr_data', 'fifo_almost_full']) {
        expect(model).toContain(`<spirit:name>${name}</spirit:name>`);
      }
      // No 's_axi_' prefix should be injected when physicalPrefix is null.
      expect(model).not.toContain('s_axi_');

      const modelStart = xml.indexOf('<spirit:model>');
      const modelBlock = xml.slice(modelStart, xml.indexOf('</spirit:model>', modelStart));
      const modelPort = (name: string): string => {
        const start = modelBlock.indexOf(`<spirit:name>${name}</spirit:name>`);
        return modelBlock.slice(start, modelBlock.indexOf('</spirit:port>', start));
      };
      expect(modelPort('fifo_wr_en')).toContain('<spirit:direction>out</spirit:direction>');
      expect(modelPort('fifo_wr_data')).toContain('<spirit:direction>out</spirit:direction>');
      expect(modelPort('fifo_wr_data')).toContain(
        '<spirit:left spirit:format="long">7</spirit:left>'
      );
      expect(modelPort('fifo_almost_full')).toContain('<spirit:direction>in</spirit:direction>');
    });

    describe('conduitPorts on a type that matches a known busDefinitions entry', () => {
      const defsWithFifoWrite: BusDefinitions = {
        ...BUS_DEFS,
        FIFO_WRITE: {
          busType: {
            vendor: 'xilinx.com',
            library: 'interface',
            name: 'fifo_write',
            version: '1.0',
          },
          ports: [
            { name: 'WR_DATA', direction: 'out', presence: 'required' },
            { name: 'WR_EN', width: 1, direction: 'out', presence: 'required' },
            { name: 'FULL', width: 1, direction: 'in', presence: 'optional' },
          ],
        },
      };
      const fifoIp = (
        conduitPorts: Array<Record<string, unknown>>,
        portNameOverrides?: Record<string, string>
      ): IpCoreData =>
        makeIp({
          busInterfaces: [
            {
              name: 'fifo_write',
              type: 'xilinx.com:interface:fifo_write:1.0',
              mode: 'conduit',
              physicalPrefix: null,
              conduitPorts,
              ...(portNameOverrides ? { portNameOverrides } : {}),
              useOptionalPorts: [],
              portWidthOverrides: {},
            },
          ],
        });

      it('keeps conduitPorts the bus type does not declare as plain ports outside any bus interface', async () => {
        const xml = await generateComponentXml(
          fifoIp([
            { name: 'fifo_wr_en', direction: 'out', presence: 'required', width: 1 },
            { name: 'fifo_wr_data', direction: 'out', presence: 'required', width: 8 },
            { name: 'fifo_almost_full', direction: 'in', presence: 'required', width: 1 },
          ]),
          defsWithFifoWrite
        );
        expect(xml).not.toContain('<spirit:name>fifo_write</spirit:name>');
        const model = xml.slice(xml.indexOf('<spirit:model>'));
        for (const name of ['fifo_wr_en', 'fifo_wr_data', 'fifo_almost_full']) {
          expect(model).toContain(`<spirit:name>${name}</spirit:name>`);
        }
      });

      it('maps conduitPorts authored under a declared logical name and leaves the rest plain', async () => {
        const xml = await generateComponentXml(
          fifoIp(
            [
              { name: 'WR_EN', direction: 'out', presence: 'required', width: 1 },
              { name: 'WR_DATA', direction: 'out', presence: 'required', width: 8 },
              { name: 'fifo_almost_full', direction: 'in', presence: 'required', width: 1 },
            ],
            { WR_EN: 'fifo_wr_en', WR_DATA: 'fifo_wr_data' }
          ),
          defsWithFifoWrite
        );
        const idx = xml.indexOf('<spirit:name>fifo_write</spirit:name>');
        expect(idx).toBeGreaterThan(-1);
        const block = xml.slice(idx, xml.indexOf('</spirit:busInterface>', idx));
        expect(block).toContain('spirit:vendor="xilinx.com"');
        expect(block).toMatch(
          /<spirit:logicalPort>\s*<spirit:name>WR_EN<\/spirit:name>\s*<\/spirit:logicalPort>\s*<spirit:physicalPort>\s*<spirit:name>fifo_wr_en<\/spirit:name>/
        );
        expect(block).toMatch(
          /<spirit:logicalPort>\s*<spirit:name>WR_DATA<\/spirit:name>\s*<\/spirit:logicalPort>\s*<spirit:physicalPort>\s*<spirit:name>fifo_wr_data<\/spirit:name>/
        );
        expect(block).not.toContain('fifo_almost_full');
        const model = xml.slice(xml.indexOf('<spirit:model>'));
        expect(model).toContain('<spirit:name>fifo_almost_full</spirit:name>');
      });

      it('matches conduitPorts to declared logical names case-insensitively and emits the declared spelling', async () => {
        const xml = await generateComponentXml(
          fifoIp(
            [
              { name: 'wr_en', direction: 'out', presence: 'required', width: 1 },
              { name: 'wr_data', direction: 'out', presence: 'required', width: 8 },
            ],
            { wr_en: 'fifo_wr_en', wr_data: 'fifo_wr_data' }
          ),
          defsWithFifoWrite
        );
        const idx = xml.indexOf('<spirit:name>fifo_write</spirit:name>');
        expect(idx).toBeGreaterThan(-1);
        const block = xml.slice(idx, xml.indexOf('</spirit:busInterface>', idx));
        expect(block).toMatch(
          /<spirit:logicalPort>\s*<spirit:name>WR_EN<\/spirit:name>\s*<\/spirit:logicalPort>\s*<spirit:physicalPort>\s*<spirit:name>fifo_wr_en<\/spirit:name>/
        );
        expect(block).toMatch(
          /<spirit:logicalPort>\s*<spirit:name>WR_DATA<\/spirit:name>\s*<\/spirit:logicalPort>\s*<spirit:physicalPort>\s*<spirit:name>fifo_wr_data<\/spirit:name>/
        );
        expect(block).not.toContain('<spirit:name>wr_en</spirit:name>');
      });
    });

    describe('conduitPorts on a library contract with polarity roles (custom bus path)', () => {
      const polarityDefinitions = {
        ACME_STROBE: {
          busType: { vendor: 'acme.com', library: 'interface', name: 'strobe', version: '1.0' },
          contract: {
            version: 1,
            interfaceKind: 'streaming',
            modePolicy: { producer: 'initiator', consumer: 'target', aliases: {} },
            interfaceProperties: {},
            constraints: [],
          },
          ports: [
            {
              name: 'strobe',
              width: 1,
              direction: 'out',
              presence: 'optional',
              role: 'control',
              widthPolicy: 'fixed',
              polarity: {
                default: 'activeHigh',
                roles: { activeHigh: 'strobe_p', activeLow: 'strobe_n' },
              },
            },
          ],
        },
      } as unknown as BusDefinitionFile;
      const strobeIp = (conduitPorts: Array<Record<string, unknown>>): IpCoreData =>
        makeIp({
          busInterfaces: [
            {
              name: 'strobe_if',
              type: 'acme.com:interface:strobe:1.0',
              mode: 'conduit',
              physicalPrefix: null,
              conduitPorts,
              useOptionalPorts: [],
              portWidthOverrides: {},
            },
          ],
        });
      const generateStrobe = (conduitPorts: Array<Record<string, unknown>>) =>
        generateComponentXmlImpl(
          strobeIp(conduitPorts),
          {},
          {
            busLibrary: normalizeBusLibrary([
              {
                sourceFile: '/workspace/strobe.yml',
                sourceKind: 'workspace',
                definitions: polarityDefinitions,
              },
            ]),
          }
        );

      it('maps conduitPorts named after a polarity role', async () => {
        const xml = await generateStrobe([
          { name: 'strobe_n', direction: 'out', presence: 'required', width: 1 },
        ]);
        const idx = xml.indexOf('<spirit:name>strobe_if</spirit:name>');
        expect(idx).toBeGreaterThan(-1);
        const block = xml.slice(idx, xml.indexOf('</spirit:busInterface>', idx));
        expect(block).toMatch(
          /<spirit:logicalPort>\s*<spirit:name>strobe_n<\/spirit:name>\s*<\/spirit:logicalPort>\s*<spirit:physicalPort>\s*<spirit:name>strobe_n<\/spirit:name>/
        );
      });

      it('does not map a conduit port named after the canonical port name when only roles are declared', async () => {
        const xml = await generateStrobe([
          { name: 'strobe', direction: 'out', presence: 'required', width: 1 },
        ]);
        expect(xml).not.toContain('<spirit:name>strobe_if</spirit:name>');
        const model = xml.slice(xml.indexOf('<spirit:model>'));
        expect(model).toContain('<spirit:name>strobe</spirit:name>');
      });
    });

    it('falls back to user.org with the raw type as name when type is not a valid VLNV', async () => {
      const xml = await gen({
        busInterfaces: [
          {
            name: 'custom_if',
            type: 'mybus',
            mode: 'slave',
            physicalPrefix: 'custom_',
            rawPortMaps: [{ logical: 'DATA', physical: 'custom_data', direction: 'out', width: 8 }],
            useOptionalPorts: [],
            portWidthOverrides: {},
          },
        ],
      });
      expect(xml).toContain('spirit:vendor="user.org"');
      expect(xml).toContain('spirit:name="mybus"');
    });

    it('canonicalizes a recognized Avalon Streaming alias instead of preserving a stale VLNV', async () => {
      const xml = await gen({
        busInterfaces: [
          {
            name: 'st_source',
            type: 'altera.com:interface:avalon_streaming:19.1',
            busTypeVlnv: {
              vendor: 'altera.com',
              library: 'interface',
              name: 'avalon_streaming',
              version: '19.1',
            },
            mode: 'master',
            rawPortMaps: [{ logical: 'data', physical: 'st_data', direction: 'out', width: 8 }],
            useOptionalPorts: [],
            portWidthOverrides: {},
          },
        ],
      });
      expect(xml).toContain('spirit:vendor="ipcraft"');
      expect(xml).toContain('spirit:library="busif"');
      expect(xml).toContain('spirit:name="avalon_st"');
      expect(xml).toContain('spirit:version="1.0"');
      expect(xml).not.toContain('spirit:vendor="user.org"');
    });

    it('emits rawPortMaps verbatim for unknown bus types', async () => {
      const xml = await gen({
        busInterfaces: [
          {
            name: 'st_source',
            type: 'acme.com:interface:sample_stream:19.1',
            busTypeVlnv: {
              vendor: 'acme.com',
              library: 'interface',
              name: 'sample_stream',
              version: '19.1',
            },
            rawPortMaps: [
              { logical: 'DATA', physical: 'st_data', direction: 'out' as const, width: 8 },
              { logical: 'VALID', physical: 'st_valid', direction: 'out' as const, width: 1 },
            ],
            mode: 'master',
            useOptionalPorts: [],
            portWidthOverrides: {},
          },
        ],
      });
      // portMaps section
      expect(xml).toContain('<spirit:name>DATA</spirit:name>');
      expect(xml).toContain('<spirit:name>st_data</spirit:name>');
      expect(xml).toContain('<spirit:name>VALID</spirit:name>');
      expect(xml).toContain('<spirit:name>st_valid</spirit:name>');
      // spirit:ports section — physical ports must be declared
      const portsSection = xml.slice(xml.indexOf('<spirit:ports>'), xml.indexOf('</spirit:ports>'));
      expect(portsSection).toContain('<spirit:name>st_data</spirit:name>');
      expect(portsSection).toContain('<spirit:name>st_valid</spirit:name>');
    });
  });

  describe('custom bus type (with bus definition)', () => {
    const CUSTOM_BUS_DEFS: BusDefinitions = {
      ...BUS_DEFS,
      MY_PROTO: {
        busType: {
          vendor: 'acme.com',
          library: 'interface',
          name: 'my_proto',
          version: '1.0',
          description: 'A proprietary data bus',
        },
        ports: [
          { name: 'DATA', width: 32, direction: 'out', presence: 'required' },
          { name: 'VALID', width: 1, direction: 'out', presence: 'required' },
          { name: 'READY', width: 1, direction: 'in', presence: 'required' },
        ],
      },
    };

    function makeCustomIp(mode = 'slave') {
      return makeIp({
        busInterfaces: [
          {
            name: 'data_in',
            type: 'acme.com:interface:my_proto:1.0',
            mode,
            physicalPrefix: 'data_in_',
            useOptionalPorts: [],
            portWidthOverrides: {},
          },
        ],
      });
    }

    it('references the custom bus VLNV in component.xml', async () => {
      const xml = await generateComponentXml(makeCustomIp(), CUSTOM_BUS_DEFS);
      expect(xml).toContain('spirit:vendor="acme.com"');
      expect(xml).toContain('spirit:library="interface"');
      expect(xml).toContain('spirit:name="my_proto"');
      expect(xml).toContain('spirit:name="my_proto_rtl"');
      expect(xml).not.toContain('spirit:vendor="user.org"');
    });

    it('emits slave for slave mode', async () => {
      const xml = await generateComponentXml(makeCustomIp('slave'), CUSTOM_BUS_DEFS);
      expect(xml).toContain('<spirit:slave />');
    });

    it('emits master for master mode', async () => {
      const xml = await generateComponentXml(makeCustomIp('master'), CUSTOM_BUS_DEFS);
      expect(xml).toContain('<spirit:master />');
    });

    it('uses a custom initiator/target mode policy for IP-XACT role and port direction', async () => {
      const contractDefinitions: BusDefinitionFile = {
        MY_PROTO: {
          ...CUSTOM_BUS_DEFS.MY_PROTO,
          contract: {
            version: 1,
            interfaceKind: 'streaming',
            modePolicy: { producer: 'initiator', consumer: 'target', aliases: {} },
            interfaceProperties: {},
            constraints: [],
          },
          ports: CUSTOM_BUS_DEFS.MY_PROTO.ports!.map((port) => ({
            ...port,
            presence: 'required',
            role: port.name === 'DATA' ? 'data' : 'control',
            widthPolicy: 'root',
          })),
        },
      } as BusDefinitionFile;
      const library = normalizeBusLibrary([
        {
          sourceFile: '/workspace/my_proto.yml',
          sourceKind: 'workspace',
          definitions: contractDefinitions,
        },
      ]);
      const xml = await generateComponentXmlImpl(makeCustomIp('target'), CUSTOM_BUS_DEFS, {
        busLibrary: library,
      });

      expect(xml).toContain('<spirit:slave />');
      expect(xml).toMatch(
        /<spirit:name>data_in_data<\/spirit:name>[\s\S]*?<spirit:direction>in<\/spirit:direction>/
      );
      const roundTrip = parseComponentXmlTextImpl(xml, { busLibrary: library });
      const parsedRoundTrip = yaml.load(roundTrip.ipYamlText) as IpCoreData;
      expect(parsedRoundTrip.busInterfaces).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            name: 'data_in',
            type: 'acme.com:interface:my_proto:1.0',
            mode: 'target',
          }),
        ])
      );
    });

    it('mirrors only authored properties for a custom contract without symbol semantics', async () => {
      const contractDefinitions: BusDefinitionFile = {
        MY_PROTO: {
          ...CUSTOM_BUS_DEFS.MY_PROTO,
          contract: {
            version: 1,
            interfaceKind: 'streaming',
            modePolicy: { producer: 'initiator', consumer: 'target', aliases: {} },
            interfaceProperties: {
              lanes: { type: 'integer', minimum: 1 },
              interleaved: { type: 'boolean', default: false },
            },
            constraints: [],
          },
          ports: CUSTOM_BUS_DEFS.MY_PROTO.ports!.map((port) => ({
            ...port,
            presence: 'required',
            role: port.name === 'DATA' ? 'data' : 'control',
            widthPolicy: 'root',
          })),
        },
      } as BusDefinitionFile;
      const library = normalizeBusLibrary([
        {
          sourceFile: '/workspace/my_proto.yml',
          sourceKind: 'workspace',
          definitions: contractDefinitions,
        },
      ]);
      const ip = makeCustomIp('initiator');
      ip.busInterfaces![0].interfaceProperties = { lanes: 4 };

      const xml = await generateComponentXmlImpl(ip, CUSTOM_BUS_DEFS, { busLibrary: library });

      expect(xml).toContain('<spirit:name>lanes</spirit:name>');
      expect(xml).toMatch(
        /<spirit:name>interleaved<\/spirit:name>[\s\S]*?<spirit:value[^>]*>false<\/spirit:value>/
      );
      expect(xml).toContain('<ipcraft:interfaceContract version="1">');
      expect(xml).not.toContain('<ipcraft:property name="interleaved"');
      expect(xml).toContain('<ipcraft:property name="lanes" value="4" />');
      expect(xml).not.toContain('<ipcraft:property name="endianness"');
      const parsed = yaml.load(
        parseComponentXmlTextImpl(xml, { busLibrary: library }).ipYamlText
      ) as IpCoreData;
      expect(parsed.busInterfaces?.[0]).toMatchObject({
        interfaceProperties: { lanes: 4 },
      });
      expect(parsed.busInterfaces?.[0].endianness).toBeUndefined();
    });

    it('omits the contract mirror when nothing would be read back from it', async () => {
      const contractDefinitions: BusDefinitionFile = {
        MY_PROTO: {
          ...CUSTOM_BUS_DEFS.MY_PROTO,
          contract: {
            version: 1,
            interfaceKind: 'streaming',
            modePolicy: { producer: 'initiator', consumer: 'target', aliases: {} },
            interfaceProperties: {},
            constraints: [],
          },
          ports: CUSTOM_BUS_DEFS.MY_PROTO.ports!.map((port) => ({
            ...port,
            presence: 'required',
            role: port.name === 'DATA' ? 'data' : 'control',
            widthPolicy: 'root',
          })),
        },
      } as BusDefinitionFile;
      const library = normalizeBusLibrary([
        {
          sourceFile: '/workspace/my_proto.yml',
          sourceKind: 'workspace',
          definitions: contractDefinitions,
        },
      ]);

      const xml = await generateComponentXmlImpl(makeCustomIp('initiator'), CUSTOM_BUS_DEFS, {
        busLibrary: library,
      });

      expect(xml).not.toContain('ipcraft:interfaceContract');
      const parsed = yaml.load(
        parseComponentXmlTextImpl(xml, { busLibrary: library }).ipYamlText
      ) as IpCoreData;
      expect(parsed.busInterfaces?.[0].interfaceProperties).toBeUndefined();
      expect(parsed.busInterfaces?.[0].endianness).toBeUndefined();
    });

    it('builds portMaps from custom bus definition (slave reverses direction)', async () => {
      const xml = await generateComponentXml(makeCustomIp('slave'), CUSTOM_BUS_DEFS);
      // DATA is out from master → slave receives it (physical input)
      expect(xml).toContain('<spirit:name>DATA</spirit:name>');
      expect(xml).toContain('<spirit:name>data_in_data</spirit:name>');
    });

    it('includes all active ports in model ports', async () => {
      const xml = await generateComponentXml(makeCustomIp(), CUSTOM_BUS_DEFS);
      expect(xml).toContain('<spirit:name>data_in_data</spirit:name>');
      expect(xml).toContain('<spirit:name>data_in_valid</spirit:name>');
      expect(xml).toContain('<spirit:name>data_in_ready</spirit:name>');
    });

    it('resolves parameterized portWidthOverrides using IP core parameters', async () => {
      const ipWithParams = makeIp({
        parameters: [{ name: 'DATA_W', value: 32 }],
        busInterfaces: [
          {
            name: 'data_in',
            type: 'acme.com:interface:my_proto:1.0',
            mode: 'slave',
            physicalPrefix: 'data_in_',
            useOptionalPorts: [],
            portWidthOverrides: { DATA: 'DATA_W' },
          },
        ],
      });
      const xml = await generateComponentXml(ipWithParams, CUSTOM_BUS_DEFS);
      // DATA port should have width=32 (resolved from parameter), not std_logic (width=1)
      const portsSection = xml.slice(xml.indexOf('<spirit:ports>'), xml.indexOf('</spirit:ports>'));
      const dataPortIdx = portsSection.indexOf('<spirit:name>data_in_data</spirit:name>');
      expect(dataPortIdx).toBeGreaterThan(-1);
      const dataPortXml = portsSection.slice(dataPortIdx, dataPortIdx + 500);
      // Should render as a vector (width > 1)
      expect(dataPortXml).toContain('<spirit:vector>');
      // Should reference the parameter name in a dependent expression
      expect(dataPortXml).toContain('DATA_W');
    });

    it('uses literal numeric widths from bus definition for a standalone master interface with no overrides', async () => {
      const xml = await generateComponentXml(makeCustomIp('master'), CUSTOM_BUS_DEFS);
      // DATA port is width=32 from the bus definition — should render as vector
      const portsSection = xml.slice(xml.indexOf('<spirit:ports>'), xml.indexOf('</spirit:ports>'));
      const dataPortIdx = portsSection.indexOf('<spirit:name>data_in_data</spirit:name>');
      expect(dataPortIdx).toBeGreaterThan(-1);
      const dataPortXml = portsSection.slice(dataPortIdx, dataPortIdx + 300);
      expect(dataPortXml).toContain('<spirit:vector>');
      expect(dataPortXml).toContain('<spirit:left spirit:format="long">31</spirit:left>');
    });

    it('builds spirit:dependency correctly for complex expression port widths (Rb_ByteEna pattern)', async () => {
      // Simulates: Rb_ByteEna : out std_logic_vector((AxiDataWidth_g/8) - 1 downto 0)
      // where AxiDataWidth_g is a generic with default 32.
      const ip = makeIp({
        parameters: [{ name: 'AxiDataWidth_g', value: 32 }],
        ports: [{ name: 'Rb_ByteEna', direction: 'out', width: 'AxiDataWidth_g/8' }],
      });
      const xml = await generateComponentXml(ip, BUS_DEFS);
      const portsSection = xml.slice(xml.indexOf('<spirit:ports>'), xml.indexOf('</spirit:ports>'));
      const portIdx = portsSection.indexOf('<spirit:name>Rb_ByteEna</spirit:name>');
      expect(portIdx).toBeGreaterThan(-1);
      const portXml = portsSection.slice(portIdx, portIdx + 600);

      // Must render as a vector (expression is parameterized)
      expect(portXml).toContain('<spirit:vector>');
      // spirit:dependency must contain the full expression with spirit:decode for the param
      expect(portXml).toContain('spirit:resolve="dependent"');
      expect(portXml).toContain('AXIDATAWIDTH_G');
      expect(portXml).toContain('/8');
      // Must NOT use the bare expression as a MODELPARAM_VALUE key (the old bug)
      expect(portXml).not.toContain('MODELPARAM_VALUE.AXIDATAWIDTH_G/8');
    });

    it('resolves complex expression to correct numeric default width', async () => {
      // AxiDataWidth_g=32 → AxiDataWidth_g/8 = 4 bits → left = 3
      const ip = makeIp({
        parameters: [{ name: 'AxiDataWidth_g', value: 32 }],
        ports: [{ name: 'Rb_ByteEna', direction: 'out', width: 'AxiDataWidth_g/8' }],
      });
      const xml = await generateComponentXml(ip, BUS_DEFS);
      const portsSection = xml.slice(xml.indexOf('<spirit:ports>'), xml.indexOf('</spirit:ports>'));
      const portIdx = portsSection.indexOf('<spirit:name>Rb_ByteEna</spirit:name>');
      const portXml = portsSection.slice(portIdx, portIdx + 600);
      // Default text value should be 3 (= 4-1, where 4 = 32/8)
      expect(portXml).toContain('>3<');
    });

    it('each interface uses its own portWidthOverrides independently — no cross-interface inheritance', async () => {
      const ipWithBoth = makeIp({
        parameters: [{ name: 'DATA_W', value: 32 }],
        busInterfaces: [
          {
            name: 'data_in',
            type: 'acme.com:interface:my_proto:1.0',
            mode: 'slave',
            physicalPrefix: 'data_in_',
            useOptionalPorts: [],
            portWidthOverrides: { DATA: 'DATA_W' },
          },
          {
            name: 'data_out',
            type: 'acme.com:interface:my_proto:1.0',
            mode: 'master',
            physicalPrefix: 'data_out_',
            useOptionalPorts: [],
            portWidthOverrides: {},
          },
        ],
      });
      const xml = await generateComponentXml(ipWithBoth, CUSTOM_BUS_DEFS);
      const portsSection = xml.slice(xml.indexOf('<spirit:ports>'), xml.indexOf('</spirit:ports>'));

      // Slave has an explicit override: DATA_W expression must appear
      const slaveIdx = portsSection.indexOf('<spirit:name>data_in_data</spirit:name>');
      expect(slaveIdx).toBeGreaterThan(-1);
      const slavePortXml = portsSection.slice(slaveIdx, slaveIdx + 500);
      expect(slavePortXml).toContain('<spirit:vector>');
      expect(slavePortXml).toContain('DATA_W');

      // Master has no override: must use the bus definition's literal width (32), not the slave's expression
      const masterIdx = portsSection.indexOf('<spirit:name>data_out_data</spirit:name>');
      expect(masterIdx).toBeGreaterThan(-1);
      const masterPortXml = portsSection.slice(masterIdx, masterIdx + 500);
      expect(masterPortXml).toContain('<spirit:vector>');
      expect(masterPortXml).not.toContain('DATA_W');
      expect(masterPortXml).toContain('<spirit:left spirit:format="long">31</spirit:left>');
    });

    it('two sibling interfaces with independent portWidthOverrides each render their own widths', async () => {
      const ipWithBoth = makeIp({
        parameters: [{ name: 'DATA_W', value: 32 }],
        busInterfaces: [
          {
            name: 'data_in',
            type: 'acme.com:interface:my_proto:1.0',
            mode: 'slave',
            physicalPrefix: 'data_in_',
            useOptionalPorts: [],
            portWidthOverrides: { DATA: 'DATA_W' },
          },
          {
            name: 'data_out',
            type: 'acme.com:interface:my_proto:1.0',
            mode: 'master',
            physicalPrefix: 'data_out_',
            useOptionalPorts: [],
            portWidthOverrides: { DATA: 8 },
          },
        ],
      });
      const xml = await generateComponentXml(ipWithBoth, CUSTOM_BUS_DEFS);
      const portsSection = xml.slice(xml.indexOf('<spirit:ports>'), xml.indexOf('</spirit:ports>'));

      // Slave uses DATA_W expression
      const slaveIdx = portsSection.indexOf('<spirit:name>data_in_data</spirit:name>');
      expect(slaveIdx).toBeGreaterThan(-1);
      expect(portsSection.slice(slaveIdx, slaveIdx + 500)).toContain('DATA_W');

      // Master uses its own literal width 8 (left = 7), not the slave's DATA_W
      const masterIdx = portsSection.indexOf('<spirit:name>data_out_data</spirit:name>');
      expect(masterIdx).toBeGreaterThan(-1);
      const masterPortXml = portsSection.slice(masterIdx, masterIdx + 500);
      expect(masterPortXml).not.toContain('DATA_W');
      expect(masterPortXml).toContain('<spirit:left spirit:format="long">7</spirit:left>');
    });

    it('builds portMaps for workspace-sourced bus definition (source: workspace)', async () => {
      // Verifies that a custom bus definition discovered via WorkspaceBusDefinitionScanner
      // (tagged with source: 'workspace') still emits spirit:portMaps in component.xml.
      const defsWithWorkspaceSource: BusDefinitions = {
        ...CUSTOM_BUS_DEFS,
        MY_PROTO: { ...CUSTOM_BUS_DEFS.MY_PROTO, source: 'workspace' },
      };
      const xml = await generateComponentXml(makeCustomIp('slave'), defsWithWorkspaceSource);
      expect(xml).toContain('<spirit:name>DATA</spirit:name>');
      expect(xml).toContain('<spirit:name>data_in_data</spirit:name>');
    });
  });

  describe('clock bus interface', () => {
    it('uses xilinx.com signal clock bus type', async () => {
      const xml = await gen();
      expect(xml).toContain(
        'spirit:vendor="xilinx.com" spirit:library="signal" spirit:name="clock"'
      );
      expect(xml).toContain(
        'spirit:vendor="xilinx.com" spirit:library="signal" spirit:name="clock_rtl"'
      );
    });

    it('portMap CLK -> actual clock port name', async () => {
      const xml = await gen();
      const clockSection = xml.slice(
        xml.indexOf('spirit:name="clock"') - 200,
        xml.indexOf('spirit:name="clock"') + 1000
      );
      expect(clockSection).toContain('<spirit:name>CLK</spirit:name>');
      expect(clockSection).toContain('<spirit:name>clk</spirit:name>');
    });

    it('ASSOCIATED_BUSIF lists bus interfaces using this clock (uppercase)', async () => {
      const xml = await gen();
      expect(xml).toContain('<spirit:name>ASSOCIATED_BUSIF</spirit:name>');
      expect(xml).toContain('>S_AXI<');
    });

    it('ASSOCIATED_BUSIF is colon-separated when multiple bus interfaces share a clock', async () => {
      const xml = await gen({
        busInterfaces: [
          {
            name: 's_axi0',
            type: 'ipcraft:busif:axi4_lite:1.0',
            mode: 'slave',
            physicalPrefix: 's_axi0_',
            associatedClock: 'clk',
            useOptionalPorts: [],
            portWidthOverrides: {},
          },
          {
            name: 's_axi1',
            type: 'ipcraft:busif:axi4_lite:1.0',
            mode: 'slave',
            physicalPrefix: 's_axi1_',
            associatedClock: 'clk',
            useOptionalPorts: [],
            portWidthOverrides: {},
          },
        ],
      });
      expect(xml).toContain('>S_AXI0:S_AXI1<');
    });

    it('ASSOCIATED_RESET contains the reset port name', async () => {
      const xml = await gen();
      expect(xml).toContain('<spirit:name>ASSOCIATED_RESET</spirit:name>');
      expect(xml).toContain('>rst_n<');
    });

    it('omits ASSOCIATED_BUSIF when no bus interfaces reference this clock', async () => {
      const xml = await gen({
        busInterfaces: [
          {
            name: 's_axi',
            type: 'ipcraft:busif:axi4_lite:1.0',
            mode: 'slave',
            physicalPrefix: 's_axi_',
            associatedClock: 'other_clk',
            useOptionalPorts: [],
            portWidthOverrides: {},
          },
        ],
      });
      const clkSection = xml.slice(xml.indexOf('"clock"'), xml.indexOf('"clock"') + 800);
      expect(clkSection).not.toContain('ASSOCIATED_BUSIF');
    });
  });

  describe('reset bus interface', () => {
    it('uses xilinx.com signal reset bus type', async () => {
      const xml = await gen();
      expect(xml).toContain(
        'spirit:vendor="xilinx.com" spirit:library="signal" spirit:name="reset"'
      );
    });

    it('portMap RST -> actual reset port name', async () => {
      const xml = await gen();
      const resetSection = xml.slice(xml.indexOf('"reset"') - 200, xml.indexOf('"reset"') + 800);
      expect(resetSection).toContain('<spirit:name>RST</spirit:name>');
      expect(resetSection).toContain('<spirit:name>rst_n</spirit:name>');
    });

    it('POLARITY=ACTIVE_LOW for activeLow polarity', async () => {
      const xml = await gen();
      expect(xml).toContain('<spirit:name>POLARITY</spirit:name>');
      expect(xml).toContain('>ACTIVE_LOW<');
    });

    it('POLARITY=ACTIVE_HIGH for activeHigh polarity', async () => {
      const xml = await gen({ resets: [{ name: 'rst', polarity: 'activeHigh' }] });
      expect(xml).toContain('>ACTIVE_HIGH<');
    });
  });

  describe('model ports', () => {
    it('emits clock port as direction=in with typeName std_logic', async () => {
      const xml = await gen();
      const clkPort = extractPort(xml, 'clk');
      expect(clkPort).toContain('<spirit:direction>in</spirit:direction>');
      expect(clkPort).toContain('<spirit:typeName>std_logic</spirit:typeName>');
      expect(clkPort).not.toContain('<spirit:vector>');
    });

    it('emits reset port as direction=in with typeName std_logic', async () => {
      const xml = await gen();
      const rstPort = extractPort(xml, 'rst_n');
      expect(rstPort).toContain('<spirit:direction>in</spirit:direction>');
      expect(rstPort).toContain('<spirit:typeName>std_logic</spirit:typeName>');
    });

    it('emits single-bit bus port without vector element', async () => {
      const xml = await gen();
      const awvalidPort = extractPort(xml, 's_axi_awvalid');
      expect(awvalidPort).toContain('<spirit:direction>in</spirit:direction>');
      expect(awvalidPort).toContain('<spirit:typeName>std_logic</spirit:typeName>');
      expect(awvalidPort).not.toContain('<spirit:vector>');
    });

    it('emits multi-bit bus port with vector and std_logic_vector', async () => {
      const xml = await gen();
      const awaddrPort = extractPort(xml, 's_axi_awaddr');
      expect(awaddrPort).toContain('<spirit:direction>in</spirit:direction>');
      expect(awaddrPort).toContain('<spirit:vector>');
      // The canonical resolver owns the generated HDL and vendor-artifact width;
      // its AXI4-Lite default is 32, independent of stale legacy BUS_DEFS metadata.
      expect(awaddrPort).toContain('spirit:format="long">31<');
      expect(awaddrPort).toContain('<spirit:typeName>std_logic_vector</spirit:typeName>');
    });

    it('emits user port width=1 as std_logic without vector', async () => {
      const xml = await gen({ ports: [{ name: 'enable', direction: 'in', width: 1 }] });
      const port = extractPort(xml, 'enable');
      expect(port).toContain('<spirit:typeName>std_logic</spirit:typeName>');
      expect(port).not.toContain('<spirit:vector>');
    });

    it('emits user port width>1 with vector and std_logic_vector', async () => {
      const xml = await gen();
      const port = extractPort(xml, 'out_port');
      expect(port).toContain('<spirit:direction>out</spirit:direction>');
      expect(port).toContain('<spirit:vector>');
      expect(port).toContain('spirit:format="long">7<');
      expect(port).toContain('<spirit:typeName>std_logic_vector</spirit:typeName>');
    });

    it('flips direction for slave bus ports (master-out becomes slave-in)', async () => {
      const xml = await gen();
      const awaddrPort = extractPort(xml, 's_axi_awaddr');
      // AWADDR is out from master perspective → in for slave
      expect(awaddrPort).toContain('<spirit:direction>in</spirit:direction>');
    });

    it('includes ASSOCIATED_RESET and two view refs in wireTypeDef', async () => {
      const xml = await gen();
      expect(xml).toContain('<spirit:viewNameRef>xilinx_anylanguagesynthesis</spirit:viewNameRef>');
      expect(xml).toContain(
        '<spirit:viewNameRef>xilinx_anylanguagebehavioralsimulation</spirit:viewNameRef>'
      );
    });

    it('emits ports with typeName wire and correct view refs when isSv is true', async () => {
      const xml = await gen({}, { isSv: true });
      const clkPort = extractPort(xml, 'clk');
      expect(clkPort).toContain('<spirit:typeName>wire</spirit:typeName>');
      expect(clkPort).toContain(
        '<spirit:viewNameRef>xilinx_anylanguagesynthesis</spirit:viewNameRef>'
      );
      expect(clkPort).toContain(
        '<spirit:viewNameRef>xilinx_anylanguagebehavioralsimulation</spirit:viewNameRef>'
      );
    });
  });

  describe('views', () => {
    it('emits xilinx_anylanguagesynthesis view for VHDL', async () => {
      const xml = await gen();
      expect(xml).toContain('<spirit:name>xilinx_anylanguagesynthesis</spirit:name>');
      expect(xml).toContain(':vivado.xilinx.com:synthesis');
    });

    it('emits xilinx_anylanguagebehavioralsimulation view for VHDL', async () => {
      const xml = await gen();
      expect(xml).toContain('<spirit:name>xilinx_anylanguagebehavioralsimulation</spirit:name>');
      expect(xml).toContain(':vivado.xilinx.com:simulation');
    });

    it('emits xilinx_xpgui view', async () => {
      const xml = await gen();
      expect(xml).toContain('<spirit:name>xilinx_xpgui</spirit:name>');
    });

    it('uses entity name as modelName', async () => {
      const xml = await gen();
      expect(xml).toContain('<spirit:modelName>my_core</spirit:modelName>');
    });

    it('emits SystemVerilog anylanguage views when isSv is true', async () => {
      const xml = await gen({}, { isSv: true });
      expect(xml).toContain('<spirit:name>xilinx_anylanguagesynthesis</spirit:name>');
      expect(xml).toContain(
        '<spirit:envIdentifier>:vivado.xilinx.com:synthesis</spirit:envIdentifier>'
      );
      expect(xml).toContain('<spirit:name>xilinx_anylanguagebehavioralsimulation</spirit:name>');
      expect(xml).toContain(
        '<spirit:envIdentifier>:vivado.xilinx.com:simulation</spirit:envIdentifier>'
      );
    });
  });

  describe('file sets', () => {
    it('rtlFiles option populates synthesis and simulation filesets', async () => {
      const xml = await gen({}, { rtlFiles: ['../rtl/my_core.vhd', '../rtl/my_core_pkg.vhd'] });
      expect(xml).toContain('<spirit:name>xilinx_anylanguagesynthesis_view_fileset</spirit:name>');
      expect(xml).toContain(
        '<spirit:name>xilinx_anylanguagebehavioralsimulation_view_fileset</spirit:name>'
      );
      expect(xml).toContain('<spirit:name>../rtl/my_core.vhd</spirit:name>');
    });

    it('uses simFiles option for simulation fileset when provided', async () => {
      const xml = await gen(
        {},
        {
          rtlFiles: ['../rtl/my_core.vhd'],
          simFiles: ['../tb/my_core_tb.vhd'],
        }
      );
      expect(xml).toContain('<spirit:name>../tb/my_core_tb.vhd</spirit:name>');
    });

    it('does not resolve the fileSets fallback when rtlFiles is provided', async () => {
      const resolveSpy = jest.spyOn(compilationOrder, 'resolveFileSetRtlFiles');
      try {
        await generateComponentXml(
          makeIp({
            fileSets: [
              {
                name: 'RTL_Sources',
                files: [{ path: 'rtl/on_disk.vhd', type: 'vhdl' }],
              },
            ],
          }),
          BUS_DEFS,
          {
            rtlFiles: ['../rtl/pre_resolved.vhd'],
            ipCoreDir: '/unused',
          }
        );

        expect(resolveSpy).not.toHaveBeenCalled();
      } finally {
        resolveSpy.mockRestore();
      }
    });

    it('emits xgui fileset with tclSource', async () => {
      const xml = await gen({}, { xguiFile: 'xgui/my_core_v2_0_0.tcl' });
      expect(xml).toContain('<spirit:name>xilinx_xpgui_view_fileset</spirit:name>');
      expect(xml).toContain('<spirit:name>xgui/my_core_v2_0_0.tcl</spirit:name>');
      expect(xml).toContain('<spirit:fileType>tclSource</spirit:fileType>');
    });

    it('derives default xgui path from name and version', async () => {
      const xml = await gen();
      expect(xml).toContain('<spirit:name>xgui/my_core_v2_0_0.tcl</spirit:name>');
    });

    // The fileSets fallback (neither rtlFiles nor simFiles supplied) is exercised in
    // production whenever a vendor toolchain has no scaffolder-precomputed rtlFiles list
    // to work from (issue #91, reopened — a prior filename-suffix heuristic mis-sorted
    // non-conventionally-named files). These tests write real temp .vhd files with
    // genuine package/use work.X content and assert the real dependency order, following
    // the fs.mkdtempSync pattern already used in IpCoreScaffolder.test.ts.
    describe('ip.yml fileSets fallback (no rtlFiles/simFiles provided)', () => {
      let tmp: string;

      afterEach(() => {
        if (tmp) {
          fs.rmSync(tmp, { recursive: true, force: true });
        }
      });

      function writeVhd(relPath: string, content: string) {
        const full = path.join(tmp, relPath);
        fs.mkdirSync(path.dirname(full), { recursive: true });
        fs.writeFileSync(full, content);
      }

      it('uses ip.yml fileSets when rtlFiles not provided, reading real content via ipCoreDir', async () => {
        tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'ipcraft-vivado-xml-fileset-'));
        writeVhd('rtl/my_core.vhd', 'entity my_core is\nend entity my_core;\n');

        const xml = await generateComponentXml(
          {
            ...makeIp(),
            fileSets: [
              {
                name: 'RTL_Sources',
                files: [{ path: 'rtl/my_core.vhd', type: 'vhdl' }],
              },
            ],
          },
          BUS_DEFS,
          { filePathPrefix: '../', ipCoreDir: tmp }
        );
        expect(xml).toContain('<spirit:name>../rtl/my_core.vhd</spirit:name>');
      });

      it('sorts the fallback into real dependency order, defeating a naming-heuristic mis-sort', async () => {
        tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'ipcraft-vivado-xml-order-'));
        // Non-conventionally-named pair: 'weird_types.vhd' declares a package that
        // 'main_logic.vhd' depends on. Neither name matches a _pkg/_regs/_core/_bus
        // convention, and 'main_logic.vhd' sorts alphabetically BEFORE 'weird_types.vhd'
        // — a filename heuristic (or the raw declared order, used below) gets this
        // wrong; only real dependency parsing gets it right.
        writeVhd(
          'rtl/main_logic.vhd',
          [
            'library ieee;',
            'use ieee.std_logic_1164.all;',
            'use work.weird_types_pkg.all;',
            '',
            'entity main_logic is',
            '  port (clk : in std_logic);',
            'end entity main_logic;',
            '',
            'architecture rtl of main_logic is',
            'begin',
            'end architecture rtl;',
          ].join('\n')
        );
        writeVhd(
          'rtl/weird_types.vhd',
          [
            'package weird_types_pkg is',
            '  type my_type is (a, b, c);',
            'end package weird_types_pkg;',
          ].join('\n')
        );

        const xml = await generateComponentXml(
          {
            ...makeIp(),
            fileSets: [
              {
                name: 'RTL_Sources',
                files: [
                  { path: 'rtl/main_logic.vhd', type: 'vhdl' },
                  { path: 'rtl/weird_types.vhd', type: 'vhdl' },
                ],
              },
            ],
          },
          BUS_DEFS,
          { filePathPrefix: '../', ipCoreDir: tmp }
        );
        const names = Array.from(
          xml.matchAll(/<spirit:name>(\.\.\/rtl\/[^<]+)<\/spirit:name>/g)
        ).map((m) => m[1]);
        // Both the synthesis and simulation filesets render from the same
        // (sorted) fallback list, so each path appears once per fileset.
        expect(names.slice(0, 2)).toEqual(['../rtl/weird_types.vhd', '../rtl/main_logic.vhd']);
      });

      it('preserves the declared fileSets order when ipCoreDir is omitted (degrade, no heuristic tiebreak)', async () => {
        // Same deliberately-wrong-order pair as above, but with no ipCoreDir to read real
        // content from: the fallback must not reorder via any naming heuristic — it just
        // preserves exactly what the user declared.
        const xml = await generateComponentXml(
          {
            ...makeIp(),
            fileSets: [
              {
                name: 'RTL_Sources',
                files: [
                  { path: 'rtl/main_logic.vhd', type: 'vhdl' },
                  { path: 'rtl/weird_types.vhd', type: 'vhdl' },
                ],
              },
            ],
          },
          BUS_DEFS,
          { filePathPrefix: '../' }
        );
        const names = Array.from(
          xml.matchAll(/<spirit:name>(\.\.\/rtl\/[^<]+)<\/spirit:name>/g)
        ).map((m) => m[1]);
        expect(names.slice(0, 2)).toEqual(['../rtl/main_logic.vhd', '../rtl/weird_types.vhd']);
      });
    });

    describe('VHDL version', () => {
      it('defaults unspecified VHDL files to userFileType vhdlSource-2008', async () => {
        const xml = await gen({}, { rtlFiles: ['../rtl/my_core.vhd'] });
        expect(xml).toContain('<spirit:userFileType>vhdlSource-2008</spirit:userFileType>');
        expect(xml).not.toContain('<spirit:fileType>vhdlSource</spirit:fileType>');
      });

      it('registers a file marked version 93 as plain vhdlSource', async () => {
        const xml = await generateComponentXml(
          {
            ...makeIp(),
            fileSets: [
              {
                name: 'RTL_Sources',
                files: [{ path: 'rtl/my_core.vhd', type: 'vhdl', version: '93' }],
              },
            ],
          },
          BUS_DEFS,
          { filePathPrefix: '../', rtlFiles: ['../rtl/my_core.vhd'] }
        );
        expect(xml).toContain('<spirit:fileType>vhdlSource</spirit:fileType>');
        expect(xml).not.toContain('vhdlSource-93');
      });

      it('registers a file marked version 2002 as userFileType vhdlSource-2002', async () => {
        const xml = await generateComponentXml(
          {
            ...makeIp(),
            fileSets: [
              {
                name: 'RTL_Sources',
                files: [{ path: 'rtl/my_core.vhd', type: 'vhdl', version: '2002' }],
              },
            ],
          },
          BUS_DEFS,
          { filePathPrefix: '../', rtlFiles: ['../rtl/my_core.vhd'] }
        );
        expect(xml).toContain('<spirit:userFileType>vhdlSource-2002</spirit:userFileType>');
      });

      describe('resolves per-file version via the fileSets fallback (no rtlFiles)', () => {
        let tmp: string;

        afterEach(() => {
          if (tmp) {
            fs.rmSync(tmp, { recursive: true, force: true });
          }
        });

        it('resolves per-file version from ip.yml fileSets when rtlFiles not provided', async () => {
          tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'ipcraft-vivado-xml-version-'));
          fs.mkdirSync(path.join(tmp, 'rtl'), { recursive: true });
          fs.writeFileSync(
            path.join(tmp, 'rtl', 'my_core.vhd'),
            'entity my_core is\nend entity my_core;\n'
          );

          const xml = await generateComponentXml(
            {
              ...makeIp(),
              fileSets: [
                {
                  name: 'RTL_Sources',
                  files: [{ path: 'rtl/my_core.vhd', type: 'vhdl', version: '93' }],
                },
              ],
            },
            BUS_DEFS,
            { filePathPrefix: '../', ipCoreDir: tmp }
          );
          expect(xml).toContain('<spirit:fileType>vhdlSource</spirit:fileType>');
        });
      });

      it('does not apply VHDL version markers to SystemVerilog files', async () => {
        const xml = await gen({}, { rtlFiles: ['../rtl/my_core.sv'], isSv: true });
        expect(xml).toContain('<spirit:fileType>systemVerilogSource</spirit:fileType>');
        expect(xml).not.toContain('vhdlSource');
      });
    });
  });

  describe('description and parameters', () => {
    it('emits description element', async () => {
      const xml = await gen();
      expect(xml).toContain('<spirit:description>A test core</spirit:description>');
    });

    it('emits Component_Name parameter', async () => {
      const xml = await gen();
      expect(xml).toContain('<spirit:name>Component_Name</spirit:name>');
      expect(xml).toContain('PARAM_VALUE.Component_Name');
      expect(xml).toContain('>my_core_v2_0_0<');
    });

    it('emits integer parameter with format=long and resolve=user', async () => {
      const xml = await gen({
        parameters: [{ name: 'C_DATA_WIDTH', value: 32, dataType: 'integer' }],
      });
      expect(xml).toContain('<spirit:name>C_DATA_WIDTH</spirit:name>');
      expect(xml).toContain('spirit:format="long"');
      expect(xml).toContain('spirit:resolve="user"');
      expect(xml).toContain('>32<');
    });

    it('emits string parameter with format=string', async () => {
      const xml = await gen({
        parameters: [{ name: 'C_PROTOCOL', value: 'AXI4', dataType: 'string' }],
      });
      expect(xml).toContain('spirit:format="string"');
      expect(xml).toContain('>AXI4<');
    });

    it('normalizes natural/positive to integer in modelParameter dataType', async () => {
      const xml = await gen({
        parameters: [{ name: 'DEPTH', value: 8, dataType: 'natural' }],
      });
      expect(xml).toContain('spirit:dataType="integer"');
      expect(xml).not.toContain('spirit:dataType="natural"');
    });

    it('emits choices and choiceRef elements when parameter has allowed values', async () => {
      const xml = await gen({
        parameters: [
          { name: 'C_CHOICE_PARAM', value: 8, dataType: 'integer', allowedValues: [4, 8, 16] },
        ],
      });
      expect(xml).toContain('<spirit:choices>');
      expect(xml).toContain('<spirit:name>choice_C_CHOICE_PARAM</spirit:name>');
      expect(xml).toContain('<spirit:enumeration>4</spirit:enumeration>');
      expect(xml).toContain('<spirit:enumeration>8</spirit:enumeration>');
      expect(xml).toContain('<spirit:enumeration>16</spirit:enumeration>');
      expect(xml).toContain('spirit:choiceRef="choice_C_CHOICE_PARAM"');
    });

    it('does not emit spirit:rangeType when parameter has allowedValues', async () => {
      const xml = await gen({
        parameters: [
          { name: 'C_CHOICE_PARAM', value: 8, dataType: 'integer', allowedValues: [4, 8, 16] },
        ],
      });
      // rangeType and choiceRef are mutually exclusive in IP-XACT; only choiceRef must appear
      // Match the user parameter line (PARAM_VALUE.*) but not the model parameter line (MODELPARAM_VALUE.*)
      const paramValueLine = xml
        .split('\n')
        .find((l) => l.includes('"PARAM_VALUE.C_CHOICE_PARAM"'));
      expect(paramValueLine).toBeDefined();
      expect(paramValueLine).toContain('spirit:choiceRef');
      expect(paramValueLine).not.toContain('spirit:rangeType');
    });

    it('emits spirit:rangeType for integer parameter with min/max but not allowedValues', async () => {
      const xml = await gen({
        parameters: [{ name: 'DATA_WIDTH', value: 32, dataType: 'integer', min: 8, max: 512 }],
      });
      const paramValueLine = xml.split('\n').find((l) => l.includes('"PARAM_VALUE.DATA_WIDTH"'));
      expect(paramValueLine).toBeDefined();
      expect(paramValueLine).toContain('spirit:rangeType="long"');
      expect(paramValueLine).toContain('spirit:minimum="8"');
      expect(paramValueLine).toContain('spirit:maximum="512"');
      expect(paramValueLine).not.toContain('spirit:choiceRef');
    });

    it('defaults spirit:displayName to the raw parameter name (no mangling)', async () => {
      const xml = await gen({
        parameters: [{ name: 'AXI_ID_WIDTH', value: 4, dataType: 'integer' }],
      });
      expect(xml).toContain('<spirit:displayName>AXI_ID_WIDTH</spirit:displayName>');
      expect(xml).not.toContain('<spirit:displayName>Axi Id Width</spirit:displayName>');
    });

    it('uses an explicit displayName override for spirit:displayName when provided', async () => {
      const xml = await gen({
        parameters: [
          { name: 'AXI_ID_WIDTH', value: 4, dataType: 'integer', displayName: 'AXI ID Width' },
        ],
      });
      expect(xml).toContain('<spirit:displayName>AXI ID Width</spirit:displayName>');
      expect(xml).not.toContain('<spirit:displayName>AXI_ID_WIDTH</spirit:displayName>');
    });
  });

  describe('vendorExtensions', () => {
    it('uses xilinx namespace not amd', async () => {
      const xml = await gen();
      expect(xml).toContain('xmlns:xilinx="http://www.xilinx.com"');
      expect(xml).toContain('<xilinx:coreExtensions>');
      expect(xml).not.toContain('<amd:coreExtensions>');
    });

    it('includes standard supported FPGA families', async () => {
      const xml = await gen();
      expect(xml).toContain('versal');
      expect(xml).toContain('zynquplus');
      expect(xml).toContain('virtex7');
      expect(xml).toContain('kintex7');
      expect(xml).toContain('artix7');
      expect(xml).toContain('spartan7');
      expect(xml).toContain('kintexu');
    });

    it('includes display name derived from entity name', async () => {
      const xml = await gen();
      expect(xml).toContain('<xilinx:displayName>My Core</xilinx:displayName>');
    });

    it('accepts custom display name option', async () => {
      const xml = await gen({}, { displayName: 'Custom Display' });
      expect(xml).toContain('<xilinx:displayName>Custom Display</xilinx:displayName>');
    });

    it('includes xilinx:packagingInfo', async () => {
      const xml = await gen();
      expect(xml).toContain('<xilinx:packagingInfo>');
    });
  });

  describe('xgui checksum', () => {
    it('crc32Hex matches Vivado reference for known content', async () => {
      // Standard CRC32 test vector derived from the Vivado-packaged mydff example
      const known = '# Definitional proc to organize widgets for parameters.\n';
      expect(crc32Hex(known)).toMatch(/^[0-9a-f]{8}$/);
      // Exact match against Vivado's own output for a well-known string
      expect(crc32Hex('123456789')).toBe('cbf43926');
    });

    it('embeds CHECKSUM_ and viewChecksum when xguiChecksum is provided', async () => {
      const xml = await gen({}, { xguiChecksum: 'abcd1234' });
      expect(xml).toContain('<spirit:userFileType>CHECKSUM_abcd1234</spirit:userFileType>');
      expect(xml).toContain('<spirit:name>viewChecksum</spirit:name>');
      expect(xml).toContain('<spirit:value>abcd1234</spirit:value>');
    });

    it('omits CHECKSUM_ and viewChecksum when no xguiChecksum provided', async () => {
      const xml = await gen();
      expect(xml).not.toContain('CHECKSUM_');
      expect(xml).not.toContain('viewChecksum');
    });
  });

  describe('valid XML structure', () => {
    it('starts with XML declaration', async () => {
      expect(await gen()).toMatch(/^<\?xml version="1\.0" encoding="UTF-8"\?>/);
    });

    it('has spirit:component root element', async () => {
      const xml = await gen();
      expect(xml).toContain('<spirit:component ');
      expect(xml).toContain('</spirit:component>');
    });
  });

  describe('interrupts', () => {
    const interrupts = [
      { name: 'irq_out', direction: 'out', sensitivity: 'LEVEL_HIGH' },
      { name: 'irq_in', direction: 'in', sensitivity: 'LEVEL_HIGH' },
    ];

    it('emits interrupt bus interface for output (master)', async () => {
      const xml = await gen({ interrupts });
      expect(xml).toContain('<spirit:name>irq_out</spirit:name>');
      expect(xml).toContain(
        '<spirit:busType spirit:vendor="xilinx.com" spirit:library="signal" spirit:name="interrupt" spirit:version="1.0" />'
      );
      expect(xml).toContain(
        '<spirit:abstractionType spirit:vendor="xilinx.com" spirit:library="signal" spirit:name="interrupt_rtl" spirit:version="1.0" />'
      );
      expect(xml).toContain('<spirit:master />');
    });

    it('emits interrupt bus interface for input (slave)', async () => {
      const xml = await gen({ interrupts });
      expect(xml).toContain('<spirit:name>irq_in</spirit:name>');
      expect(xml).toContain('<spirit:slave />');
    });

    it('maps interrupt port to logical INTERRUPT signal', async () => {
      const xml = await gen({ interrupts });
      expect(xml).toContain('<spirit:name>INTERRUPT</spirit:name>');
    });

    it('emits SENSITIVITY parameter for interrupt', async () => {
      const xml = await gen({ interrupts });
      expect(xml).toContain('BUSIFPARAM_VALUE.IRQ_OUT.SENSITIVITY');
      expect(xml).toContain('>LEVEL_HIGH<');
    });

    it('emits physical port in spirit:ports for interrupt output', async () => {
      const xml = await gen({ interrupts });
      const portsSection = xml.slice(xml.indexOf('<spirit:ports>'), xml.indexOf('</spirit:ports>'));
      expect(portsSection).toContain('<spirit:name>irq_out</spirit:name>');
      expect(portsSection).toContain('<spirit:direction>out</spirit:direction>');
    });

    it('emits physical port in spirit:ports for interrupt input', async () => {
      const xml = await gen({ interrupts });
      const portsSection = xml.slice(xml.indexOf('<spirit:ports>'), xml.indexOf('</spirit:ports>'));
      expect(portsSection).toContain('<spirit:name>irq_in</spirit:name>');
      expect(portsSection).toContain('<spirit:direction>in</spirit:direction>');
    });

    it('emits no interrupt elements when interrupts array is empty', async () => {
      const xml = await gen({ interrupts: [] });
      expect(xml).not.toContain('spirit:name="interrupt"');
      expect(xml).not.toContain('SENSITIVITY');
    });
  });
});

// ── generateCustomBusDefs ────────────────────────────────────────────────────

// ── generateCustomBusDefs ────────────────────────────────────────────────────

describe('array bus interface expansion', () => {
  const AXIS_IP: IpCoreData = {
    vlnv: { vendor: 'acme', library: 'ip', name: 'axis_core', version: '1.0.0' },
    description: '',
    clocks: [{ name: 'clk' }],
    resets: [{ name: 'rst_n', polarity: 'activeLow' }],
    busInterfaces: [
      {
        name: 'S_AXIS',
        type: 'ipcraft:busif:axi_stream:1.0',
        mode: 'slave',
        physicalPrefix: 's_axis_',
        associatedClock: 'clk',
        associatedReset: 'rst_n',
        useOptionalPorts: [],
        portWidthOverrides: {},
        array: {
          count: 3,
          indexStart: 0,
          namingPattern: 'S_AXIS_{index}',
          physicalPrefixPattern: 's_axis_{index}_',
        },
      },
    ],
    ports: [],
    parameters: [],
  };

  it('expands array interface into N individual bus interface entries', async () => {
    const xml = await generateComponentXml(AXIS_IP, BUS_DEFS);
    expect(xml).toContain('<spirit:name>S_AXIS_0</spirit:name>');
    expect(xml).toContain('<spirit:name>S_AXIS_1</spirit:name>');
    expect(xml).toContain('<spirit:name>S_AXIS_2</spirit:name>');
    expect(xml).not.toContain('<spirit:name>S_AXIS</spirit:name>');
  });

  it('emits physical ports for all expanded array instances', async () => {
    const xml = await generateComponentXml(AXIS_IP, BUS_DEFS);
    // Each expanded instance has its own prefixed physical port (physical names are lowercased)
    expect(xml).toContain('s_axis_0_tdata');
    expect(xml).toContain('s_axis_1_tdata');
    expect(xml).toContain('s_axis_2_tdata');
  });

  it('ASSOCIATED_BUSIF clock parameter lists all expanded instance names', async () => {
    const xml = await generateComponentXml(AXIS_IP, BUS_DEFS);
    // Clock must associate with all expanded instances
    expect(xml).toContain('S_AXIS_0');
    expect(xml).toContain('S_AXIS_1');
    expect(xml).toContain('S_AXIS_2');
  });
});

describe('subcores in vendorExtensions', () => {
  it('emits no subCoreRef elements when subcores is empty', async () => {
    const xml = await gen({ subcores: [] });
    expect(xml).not.toContain('subCoreRef');
  });

  it('emits xilinx:subCoreRef for a single subcore', async () => {
    const xml = await gen({ subcores: [{ vlnv: 'xilinx.com:ip:fifo_generator:13.2' }] });
    expect(xml).toContain('<xilinx:subCoreRef>');
    expect(xml).toContain('xilinx:vendor="xilinx.com"');
    expect(xml).toContain('xilinx:library="ip"');
    expect(xml).toContain('xilinx:name="fifo_generator"');
    expect(xml).toContain('xilinx:version="13.2"');
  });

  it('emits multiple subCoreRef elements for multiple subcores (2 filesets each)', async () => {
    const xml = await gen({
      subcores: [
        { vlnv: 'xilinx.com:ip:fifo_generator:13.2' },
        { vlnv: 'xilinx.com:ip:axi_uartlite:2.0' },
      ],
    });
    const count = (xml.match(/<xilinx:subCoreRef>/g) ?? []).length;
    expect(count).toBe(4); // 2 subcores × 2 filesets (synthesis + simulation)
  });

  it('emits subCoreRef inside spirit:fileSet vendorExtensions, not in coreExtensions', async () => {
    const xml = await gen({ subcores: [{ vlnv: 'xilinx.com:ip:fifo_generator:13.2' }] });
    const extOpen = xml.indexOf('<xilinx:coreExtensions>');
    const extClose = xml.indexOf('</xilinx:coreExtensions>');
    const refIdx = xml.indexOf('<xilinx:subCoreRef>');
    // subCoreRef must be OUTSIDE coreExtensions (either before or after it)
    expect(refIdx).toBeGreaterThan(-1);
    expect(extOpen === -1 || refIdx < extOpen || refIdx > extClose).toBe(true);
  });

  it('emits componentRef (not vlnv) inside subCoreRef', async () => {
    const xml = await gen({ subcores: [{ vlnv: 'xilinx.com:ip:fifo_generator:13.2' }] });
    expect(xml).toContain('<xilinx:componentRef');
    expect(xml).toContain('<xilinx:mode xilinx:name="create_mode"/>');
  });

  it('adds fileSetRef for synthesis and simulation views', async () => {
    const xml = await gen({ subcores: [{ vlnv: 'xilinx.com:ip:fifo_generator:13.2' }] });
    expect(xml).toContain(
      'xilinx_anylanguagesynthesis_xilinx_com_ip_fifo_generator_13_2__ref_view_fileset'
    );
    expect(xml).toContain(
      'xilinx_anylanguagebehavioralsimulation_xilinx_com_ip_fifo_generator_13_2__ref_view_fileset'
    );
  });
});

describe('generateCustomBusDefs', () => {
  const CUSTOM_PORTS = [
    { name: 'DATA', width: 32, direction: 'out', presence: 'required' },
    { name: 'VALID', width: 1, direction: 'out', presence: 'required' },
    { name: 'READY', width: 1, direction: 'in', presence: 'required' },
  ];

  const DEFS_WITH_CUSTOM: BusDefinitions = {
    ...BUS_DEFS,
    MY_PROTO: {
      busType: {
        vendor: 'acme.com',
        library: 'interface',
        name: 'my_proto',
        version: '2.0',
        description: 'Proprietary streaming bus',
      },
      ports: CUSTOM_PORTS,
    },
  };

  const IP_WITH_CUSTOM: IpCoreData = {
    vlnv: { vendor: 'acme', library: 'ip', name: 'my_ip', version: '1.0.0' },
    clocks: [{ name: 'clk' }],
    resets: [],
    busInterfaces: [
      {
        name: 'stream_in',
        type: 'acme.com:interface:my_proto:2.0',
        mode: 'slave',
        physicalPrefix: 's_',
        useOptionalPorts: [],
        portWidthOverrides: {},
      },
    ],
    ports: [],
    parameters: [],
  };

  it('returns empty object when all interfaces are standard types', async () => {
    const ip: IpCoreData = {
      ...IP_WITH_CUSTOM,
      busInterfaces: [
        {
          name: 's_axi',
          type: 'ipcraft:busif:axi4_lite:1.0',
          mode: 'slave',
          physicalPrefix: 's_axi_',
          useOptionalPorts: [],
          portWidthOverrides: {},
        },
      ],
    };
    expect(generateCustomBusDefs(ip, BUS_DEFS)).toEqual({});
  });

  it('returns busdef and abstraction XMLs for a custom interface', async () => {
    const files = generateCustomBusDefs(IP_WITH_CUSTOM, DEFS_WITH_CUSTOM);
    expect(Object.keys(files)).toContain('busdef/my_proto.xml');
    expect(Object.keys(files)).toContain('busdef/my_proto_rtl.xml');
  });

  it('busDefinition XML contains correct VLNV and directConnection', async () => {
    const { 'busdef/my_proto.xml': xml } = generateCustomBusDefs(IP_WITH_CUSTOM, DEFS_WITH_CUSTOM);
    expect(xml).toContain('<spirit:vendor>acme.com</spirit:vendor>');
    expect(xml).toContain('<spirit:library>interface</spirit:library>');
    expect(xml).toContain('<spirit:name>my_proto</spirit:name>');
    expect(xml).toContain('<spirit:version>2.0</spirit:version>');
    expect(xml).toContain('<spirit:directConnection>false</spirit:directConnection>');
    expect(xml).toContain('<spirit:isAddressable>false</spirit:isAddressable>');
    expect(xml).toContain('My-Proto interface');
  });

  it('abstractionDefinition XML lists ports with correct master/slave directions', async () => {
    const { 'busdef/my_proto_rtl.xml': xml } = generateCustomBusDefs(
      IP_WITH_CUSTOM,
      DEFS_WITH_CUSTOM
    );
    expect(xml).toContain('<spirit:name>my_proto_rtl</spirit:name>');
    expect(xml).toContain('<spirit:logicalName>DATA</spirit:logicalName>');
    // DATA: master out → slave in
    const dataBlock = xml.slice(
      xml.indexOf('<spirit:logicalName>DATA</spirit:logicalName>'),
      xml.indexOf('</spirit:port>', xml.indexOf('<spirit:logicalName>DATA</spirit:logicalName>'))
    );
    expect(dataBlock).toContain('<spirit:direction>out</spirit:direction>'); // onMaster
    expect(dataBlock).toContain('<spirit:direction>in</spirit:direction>'); // onSlave
  });

  it.each(['source', 'sink'])(
    'declares the presence of the producer for onMaster, whatever the mode is (%s)',
    (mode) => {
      const polarity = {
        default: 'activeHigh',
        roles: { activeHigh: 'enable', activeLow: 'enable_n' },
      };
      const library = normalizeBusLibrary([
        {
          sourceFile: '/workspace/link.yml',
          sourceKind: 'workspace',
          definitions: {
            LINK: {
              busType: { vendor: 'acme.com', library: 'interface', name: 'link', version: '1.0' },
              contract: {
                version: 1,
                interfaceKind: 'streaming',
                modePolicy: { producer: 'source', consumer: 'sink', aliases: {} },
                interfaceProperties: {},
                constraints: [],
              },
              ports: [
                { name: 'DATA', presence: 'required' },
                { name: 'PROT', presence: 'optional', producerPresence: 'required' },
                { name: 'READY', presence: 'required', producerPresence: 'optional' },
                { name: 'enable', presence: 'required', producerPresence: 'required', polarity },
              ],
            },
          } as BusDefinitionFile,
        },
      ]);
      const ip = {
        ...IP_WITH_CUSTOM,
        busInterfaces: [{ name: 'link', type: 'acme.com:interface:link:1.0', mode }],
      } as IpCoreData;
      const files = generateCustomBusDefsCurrent(ip, library);
      const xml = files['busdef/link_rtl.xml'];
      const presences = Object.fromEntries(
        [...xml.matchAll(/<spirit:port>[\s\S]*?<\/spirit:port>/g)].map(([port]) => [
          /<spirit:logicalName>(.*?)</.exec(port)?.[1],
          [...port.matchAll(/<spirit:presence>(.*?)</g)].map(([, presence]) => presence),
        ])
      );
      expect(presences).toEqual({
        DATA: ['required', 'required'],
        PROT: ['required', 'optional'],
        READY: ['optional', 'required'],
        enable: ['optional', 'optional'],
        enable_n: ['optional', 'optional'],
      });

      const [imported] = parseVivadoInterfaceFiles(Object.values(files));
      expect(
        imported.ports.map((port) => [port.name, port.presence, port.producerPresence])
      ).toEqual([
        ['DATA', 'required', undefined],
        ['PROT', 'optional', 'required'],
        ['READY', 'required', 'optional'],
        ['enable', 'optional', undefined],
        ['enable_n', 'optional', undefined],
      ]);
    }
  );

  it('declares every configured polarity role but maps only the selected interface role', async () => {
    const definitions: BusDefinitionFile = {
      POLARITY_BUS: {
        busType: {
          vendor: 'acme.com',
          library: 'interface',
          name: 'polarity_bus',
          version: '1.0',
        },
        contract: {
          version: 1,
          interfaceKind: 'streaming',
          modePolicy: { producer: 'source', consumer: 'sink', aliases: {} },
          interfaceProperties: {},
          constraints: [],
        },
        ports: [
          {
            name: 'request',
            width: 1,
            direction: 'out',
            presence: 'required',
            role: 'control',
            widthPolicy: 'fixed',
            polarity: {
              default: 'activeHigh',
              roles: { activeHigh: 'request', activeLow: 'request_n' },
            },
          },
        ],
      },
    };
    const library = normalizeBusLibrary([
      {
        sourceFile: '/workspace/polarity_bus.yml',
        sourceKind: 'workspace',
        definitions,
      },
    ]);
    const ip: IpCoreData = {
      ...IP_WITH_CUSTOM,
      busInterfaces: [
        {
          name: 'requests',
          type: 'acme.com:interface:polarity_bus:1.0',
          mode: 'sink',
          physicalPrefix: 'req_',
          portNameOverrides: { request: 'request' },
          portPolarityOverrides: { request: 'activeLow' },
        },
      ],
    };

    const files = generateCustomBusDefsCurrent(ip, library);
    const abstraction = files['busdef/polarity_bus_rtl.xml'];
    expect(abstraction).toContain('<spirit:logicalName>request</spirit:logicalName>');
    expect(abstraction).toContain('<spirit:logicalName>request_n</spirit:logicalName>');

    const component = await generateComponentXmlImpl(ip, definitions as BusDefinitions, {
      busLibrary: library,
    });
    const interfaceStart = component.indexOf('<spirit:name>requests</spirit:name>');
    const interfaceBlock = component.slice(
      interfaceStart,
      component.indexOf('</spirit:busInterface>', interfaceStart)
    );
    expect(interfaceBlock).toContain('<spirit:name>request_n</spirit:name>');
    expect(interfaceBlock).toContain('<spirit:name>req_request</spirit:name>');
    expect(interfaceBlock).not.toMatch(
      /<spirit:logicalPort>\s*<spirit:name>request<\/spirit:name>/
    );
  });

  it('deduplicates when the same custom type appears on multiple interfaces', async () => {
    const ip: IpCoreData = {
      ...IP_WITH_CUSTOM,
      busInterfaces: [
        { ...IP_WITH_CUSTOM.busInterfaces![0], name: 'if_a' },
        { ...IP_WITH_CUSTOM.busInterfaces![0], name: 'if_b' },
      ],
    };
    const files = generateCustomBusDefs(ip, DEFS_WITH_CUSTOM);
    expect(Object.keys(files)).toHaveLength(2); // only one bus def pair
  });

  it('skips busdef generation for interfaces discovered from a local Vivado install', async () => {
    const ip: IpCoreData = {
      ...IP_WITH_CUSTOM,
      busInterfaces: [
        {
          name: 'fifo_write',
          type: 'xilinx.com:interface:fifo_write:1.0',
          mode: 'master',
          physicalPrefix: null,
          useOptionalPorts: [],
          portWidthOverrides: {},
        },
      ],
    };
    const defs: BusDefinitions = {
      ...BUS_DEFS,
      FIFO_WRITE: {
        busType: { vendor: 'xilinx.com', library: 'interface', name: 'fifo_write', version: '1.0' },
        source: 'vivado',
        ports: [{ name: 'WR_EN', width: 1, direction: 'out', presence: 'required' }],
      },
    };
    expect(generateCustomBusDefs(ip, defs)).toEqual({});
  });

  it('preserves Vivado provenance when the discovered definition is also normalized', () => {
    const definition = {
      busType: {
        vendor: 'xilinx.com',
        library: 'interface',
        name: 'fifo_write',
        version: '1.0',
      },
      source: 'vivado',
      ports: [{ name: 'WR_EN', width: 1, direction: 'out', presence: 'required' }],
    } as const;
    const definitions = { FIFO_WRITE: definition } as unknown as BusDefinitions;
    const library = normalizeBusLibrary([
      {
        sourceFile: '/vivado/fifo_write.yml',
        sourceKind: 'configured',
        definitions: definitions as unknown as BusDefinitionFile,
      },
    ]);
    const ip: IpCoreData = {
      ...IP_WITH_CUSTOM,
      busInterfaces: [
        {
          name: 'fifo_write',
          type: 'xilinx.com:interface:fifo_write:1.0',
          mode: 'master',
          physicalPrefix: null,
          useOptionalPorts: [],
          portWidthOverrides: {},
        },
      ],
    };

    expect(generateCustomBusDefsCurrent(ip, library)).toEqual({});
  });

  it('does not resurrect a malformed project definition rejected by normalization', () => {
    const malformedDefinitions = {
      BROKEN: {
        busType: {
          vendor: 'acme.com',
          library: 'interface',
          name: 'broken',
          version: '1.0',
        },
        ports: [
          { name: 'DATA', width: 8, direction: 'out' },
          { name: 'DATA', width: 8, direction: 'out' },
        ],
      },
    } as BusDefinitionFile;
    const library = normalizeBusLibrary([
      {
        sourceFile: '/workspace/broken.yml',
        sourceKind: 'workspace',
        definitions: malformedDefinitions,
      },
    ]);
    const ip: IpCoreData = {
      ...IP_WITH_CUSTOM,
      busInterfaces: [
        {
          ...IP_WITH_CUSTOM.busInterfaces![0],
          type: 'acme.com:interface:broken:1.0',
        },
      ],
    };

    expect(library.definitions.BROKEN).toBeUndefined();
    expect(generateCustomBusDefsCurrent(ip, library)).toEqual({});
  });

  it('still generates busdef files for a user-authored custom type with no source tag', async () => {
    const ip: IpCoreData = {
      ...IP_WITH_CUSTOM,
      busInterfaces: [
        {
          name: 'stream_in',
          type: 'acme.com:interface:my_proto:2.0',
          mode: 'slave',
          physicalPrefix: 's_',
          useOptionalPorts: [],
          portWidthOverrides: {},
        },
      ],
    };
    const files = generateCustomBusDefs(ip, DEFS_WITH_CUSTOM);
    expect(Object.keys(files)).toContain('busdef/my_proto.xml');
  });

  it('generates busdef files for workspace-sourced custom types (source: workspace)', async () => {
    const defs: BusDefinitions = {
      ...BUS_DEFS,
      MY_PROTO: { ...DEFS_WITH_CUSTOM.MY_PROTO, source: 'workspace' },
    };
    const files = generateCustomBusDefs(IP_WITH_CUSTOM, defs);
    expect(Object.keys(files)).toContain('busdef/my_proto.xml');
    expect(Object.keys(files)).toContain('busdef/my_proto_rtl.xml');
  });

  it('generates separate busdef files for two different custom types', async () => {
    const ip: IpCoreData = {
      ...IP_WITH_CUSTOM,
      busInterfaces: [
        {
          name: 'if_a',
          type: 'acme.com:interface:my_proto:2.0',
          mode: 'slave',
          physicalPrefix: 'a_',
          useOptionalPorts: [],
          portWidthOverrides: {},
        },
        {
          name: 'if_b',
          type: 'acme.com:interface:other_bus:1.0',
          mode: 'slave',
          physicalPrefix: 'b_',
          useOptionalPorts: [],
          portWidthOverrides: {},
        },
      ],
    };
    const defs: BusDefinitions = {
      ...DEFS_WITH_CUSTOM,
      OTHER_BUS: {
        busType: { vendor: 'acme.com', library: 'interface', name: 'other_bus', version: '1.0' },
        ports: [{ name: 'SIG', width: 1, direction: 'out', presence: 'required' }],
      },
    };
    const files = generateCustomBusDefs(ip, defs);
    expect(Object.keys(files)).toContain('busdef/my_proto.xml');
    expect(Object.keys(files)).toContain('busdef/other_bus.xml');
    expect(Object.keys(files)).toHaveLength(4); // two bus def pairs
  });
});

// ── Memory maps ─────────────────────────────────────────────────────────────

describe('generateComponentXml memory maps', () => {
  function map(overrides: Partial<NormalizedMemoryMap> = {}): NormalizedMemoryMap {
    return {
      name: 'S_AXI',
      description: '',
      addressBlocks: [
        {
          rowId: 'ab1',
          name: 'Reg',
          baseAddress: 0,
          range: 4096,
          usage: 'register',
          description: '',
          defaultRegWidth: 32,
          registers: [
            {
              rowId: 'r1',
              name: 'CTRL',
              offset: 0,
              size: 32,
              resetValue: 0,
              description: 'Control register',
              fields: [
                {
                  rowId: 'f1',
                  name: 'ENABLE',
                  bits: '[0:0]',
                  offset: 0,
                  width: 1,
                  access: 'read-write',
                  resetValue: 0,
                  description: 'Global enable',
                },
                {
                  rowId: 'f2',
                  name: 'STATE',
                  bits: '[2:1]',
                  offset: 1,
                  width: 2,
                  access: 'read-only',
                  resetValue: 0,
                  description: '',
                },
              ],
            },
            {
              rowId: 'r2',
              name: 'MASK',
              offset: 4,
              size: 32,
              resetValue: 0,
              description: '',
              fields: [
                {
                  rowId: 'f3',
                  name: 'BITS',
                  bits: '[31:0]',
                  offset: 0,
                  width: 32,
                  access: 'read-write',
                  resetValue: 0xffffffff,
                  description: '',
                },
              ],
            },
          ],
        },
      ],
      ...overrides,
    };
  }

  it('emits a <spirit:memoryMaps> tree between busInterfaces and model', async () => {
    const xml = await gen({}, { memoryMaps: [map()] });
    expect(xml).toContain('<spirit:memoryMaps>');
    expect(xml).toContain('<spirit:memoryMap>');
    expect(xml).toContain('<spirit:name>S_AXI</spirit:name>');
    expect(xml).toContain('<spirit:addressBlock>');
    expect(xml).toContain('<spirit:name>Reg</spirit:name>');
    expect(xml).toContain('<spirit:baseAddress spirit:format="long">0</spirit:baseAddress>');
    expect(xml).toContain('<spirit:range spirit:format="long">4096</spirit:range>');
    expect(xml).toContain('<spirit:width spirit:format="long">32</spirit:width>');
    // Ordering: memoryMaps after busInterfaces, before model.
    expect(xml.indexOf('<spirit:busInterfaces>')).toBeLessThan(xml.indexOf('<spirit:memoryMaps>'));
    expect(xml.indexOf('<spirit:memoryMaps>')).toBeLessThan(xml.indexOf('<spirit:model>'));
  });

  it('parses a size-suffixed range (4K) for a register-less memory block', async () => {
    const base = map();
    const block = {
      ...base.addressBlocks[0],
      range: '4K',
      usage: 'memory' as const,
      registers: [],
    };
    const xml = await gen({}, { memoryMaps: [map({ addressBlocks: [block] })] });
    expect(xml).toContain('<spirit:range spirit:format="long">4096</spirit:range>');
  });

  it('references the map from its owning slave interface so it is not orphaned', async () => {
    // IP_Flow 19-1980: a memory map must be referenced by a bus interface.
    const ip = makeIp({
      busInterfaces: [
        {
          name: 's_axi',
          type: 'ipcraft:busif:axi4_lite:1.0',
          mode: 'slave',
          memoryMapRef: 'S_AXI',
          useOptionalPorts: [],
          portWidthOverrides: {},
        },
      ],
    });
    const xml = await generateComponentXml(ip, BUS_DEFS, { memoryMaps: [map()] });
    expect(xml).toContain('<spirit:slave>');
    expect(xml).toContain('<spirit:memoryMapRef spirit:memoryMapRef="S_AXI" />');
    // The referenced name matches the emitted <spirit:memoryMap><spirit:name>.
    expect(xml).toContain('<spirit:name>S_AXI</spirit:name>');
    expect(xml.indexOf('<spirit:memoryMapRef')).toBeLessThan(xml.indexOf('<spirit:memoryMaps>'));
  });

  it('keeps a self-closing slave when the interface declares no memoryMapRef', async () => {
    // Default fixture's slave has no memoryMapRef.
    expect(await gen({}, { memoryMaps: [map()] })).toContain('<spirit:slave />');
  });

  it('does not add a memoryMapRef to master interfaces', async () => {
    const ip = makeIp({
      busInterfaces: [
        {
          name: 'm_axi',
          type: 'ipcraft:busif:axi4_lite:1.0',
          mode: 'master',
          memoryMapRef: 'S_AXI',
          useOptionalPorts: [],
          portWidthOverrides: {},
        },
      ],
    });
    const xml = await generateComponentXml(ip, BUS_DEFS, { memoryMaps: [map()] });
    expect(xml).toContain('<spirit:master />');
    expect(xml).not.toContain('<spirit:memoryMapRef');
  });

  it('emits registers with offset, size, access and description', async () => {
    const xml = await gen({}, { memoryMaps: [map()] });
    expect(xml).toContain('<spirit:name>CTRL</spirit:name>');
    expect(xml).toContain('<spirit:description>Control register</spirit:description>');
    expect(xml).toContain('<spirit:addressOffset>0x0</spirit:addressOffset>');
    expect(xml).toContain('<spirit:addressOffset>0x4</spirit:addressOffset>');
    expect(xml).toContain('<spirit:size spirit:format="long">32</spirit:size>');
  });

  it('emits fields with bitOffset, bitWidth and access (no field-level reset)', async () => {
    const xml = await gen({}, { memoryMaps: [map()] });
    expect(xml).toContain('<spirit:name>ENABLE</spirit:name>');
    expect(xml).toContain('<spirit:bitOffset>0</spirit:bitOffset>');
    expect(xml).toContain('<spirit:bitOffset>1</spirit:bitOffset>');
    expect(xml).toContain('<spirit:bitWidth spirit:format="long">2</spirit:bitWidth>');
    // IP-XACT 1685-2009 has no field-level reset. A field-level reset would be
    // indented 12 spaces (a field child); the legal register-level reset is at
    // 10 spaces. Assert no reset appears at field indentation.
    expect(xml).not.toContain('            <spirit:reset>');
  });

  it('emits a register-level <spirit:reset> composed from field resets, after access and before fields', async () => {
    const xml = await gen({}, { memoryMaps: [map()] });
    // MASK register: field BITS resets to 0xFFFFFFFF at offset 0 -> register reset word.
    expect(xml).toContain(
      '<spirit:reset>\n            <spirit:value spirit:format="long">0xFFFFFFFF</spirit:value>\n          </spirit:reset>'
    );
    // CTRL register: all field resets are 0 -> no reset element emitted for it.
    expect(xml).not.toContain('0x0</spirit:value>');
    // Ordering inside the MASK register: access before reset before the first field.
    const mask = xml.slice(xml.indexOf('<spirit:name>MASK</spirit:name>'));
    const accessIdx = mask.indexOf('<spirit:access>');
    const resetIdx = mask.indexOf('<spirit:reset>');
    const fieldIdx = mask.indexOf('<spirit:field>');
    expect(accessIdx).toBeLessThan(resetIdx);
    expect(resetIdx).toBeLessThan(fieldIdx);
  });

  it('derives register access from fields when the register has no explicit access', async () => {
    const xml = await gen({}, { memoryMaps: [map()] });
    // CTRL mixes read-write + read-only fields -> read-write at register level.
    const ctrl = xml.slice(
      xml.indexOf('<spirit:name>CTRL</spirit:name>'),
      xml.indexOf('</spirit:register>', xml.indexOf('CTRL'))
    );
    expect(ctrl).toContain('<spirit:access>read-write</spirit:access>');
  });

  it('ignores an explicit register access that disagrees with its fields', async () => {
    const base = map();
    const block = base.addressBlocks[0];
    const statusA = {
      rowId: 'r9',
      name: 'STATUS_A',
      offset: 8,
      size: 32,
      resetValue: 0,
      description: '',
      access: 'read-write',
      fields: [
        {
          rowId: 'f9',
          name: 'BUSY',
          bits: '[0:0]',
          offset: 0,
          width: 1,
          access: 'read-only',
          resetValue: 0,
          description: '',
        },
      ],
    } as NormalizedMemoryMap['addressBlocks'][number]['registers'][number];
    const xml = await gen(
      {},
      { memoryMaps: [map({ addressBlocks: [{ ...block, registers: [statusA] }] })] }
    );
    const reg = xml.slice(
      xml.indexOf('<spirit:name>STATUS_A</spirit:name>'),
      xml.indexOf('</spirit:register>', xml.indexOf('STATUS_A'))
    );
    expect(reg).toContain('<spirit:access>read-only</spirit:access>');
    expect(reg).not.toContain('<spirit:access>read-write</spirit:access>');
  });

  it('omits the section entirely when there are no memory maps', async () => {
    expect(await gen()).not.toContain('<spirit:memoryMaps>');
    expect(await gen({}, { memoryMaps: [] })).not.toContain('<spirit:memoryMaps>');
    // A map with only empty blocks is also omitted.
    const empty = map({ addressBlocks: [] });
    expect(await gen({}, { memoryMaps: [empty] })).not.toContain('<spirit:memoryMaps>');
  });

  it('expands register arrays into individual flat registers', async () => {
    const arrayMap = map({
      addressBlocks: [
        {
          rowId: 'ab1',
          name: 'CHANNELS',
          baseAddress: 0,
          range: null,
          usage: 'register',
          description: '',
          defaultRegWidth: 32,
          registers: [
            {
              rowId: 'ra',
              name: 'CHANNEL',
              offset: 0,
              size: 32,
              resetValue: 0,
              description: '',
              fields: [],
              __kind: 'array',
              count: 2,
              stride: 8,
              registers: [
                {
                  rowId: 'rc',
                  name: 'CTRL',
                  offset: 0,
                  size: 32,
                  resetValue: 0,
                  description: '',
                  fields: [],
                },
              ],
            },
          ],
        },
      ],
    });
    const xml = await gen({}, { memoryMaps: [arrayMap] });
    expect(xml).toContain('<spirit:name>CHANNEL_0_CTRL</spirit:name>');
    expect(xml).toContain('<spirit:name>CHANNEL_1_CTRL</spirit:name>');
    // second instance sits at base + 1 * stride = 8 (0x8)
    expect(xml).toContain('<spirit:addressOffset>0x8</spirit:addressOffset>');
  });

  it('round-trips through ComponentXmlParser (generate -> parse -> .mm.yml)', async () => {
    const xml = await gen({}, { memoryMaps: [map()] });
    const parsed = parseComponentXmlText(xml);
    expect(parsed.mmYamlText).toBeTruthy();
    const mm = yaml.load(parsed.mmYamlText as string) as Array<Record<string, unknown>>;
    expect(Array.isArray(mm)).toBe(true);
    expect(mm[0].name).toBe('S_AXI');

    const blocks = mm[0].addressBlocks as Array<Record<string, unknown>>;
    expect(blocks[0].name).toBe('Reg');
    expect(blocks[0].baseAddress).toBe(0);

    const regs = blocks[0].registers as Array<Record<string, unknown>>;
    expect(regs.map((r) => r.name)).toEqual(['CTRL', 'MASK']);
    expect(regs[0].offset).toBe(0);
    expect(regs[1].offset).toBe(4);

    const ctrlFields = regs[0].fields as Array<Record<string, unknown>>;
    expect(ctrlFields.map((f) => f.name)).toEqual(['ENABLE', 'STATE']);
    expect(ctrlFields[0].bits).toBe('[0:0]');
    expect(ctrlFields[1].bits).toBe('[2:1]');

    const maskFields = regs[1].fields as Array<Record<string, unknown>>;
    expect(maskFields[0].resetValue).toBe(0xffffffff);
  });
});

// ── Test helpers ──────────────────────────────────────────────────────────────

function extractPort(xml: string, portName: string): string {
  const marker = `<spirit:name>${portName}</spirit:name>`;
  let searchFrom = 0;
  while (searchFrom < xml.length) {
    const idx = xml.indexOf(marker, searchFrom);
    if (idx === -1) {
      return '';
    }
    const portOpen = xml.lastIndexOf('<spirit:port>', idx);
    const portClose = xml.indexOf('</spirit:port>', idx);
    if (portOpen !== -1 && portClose !== -1) {
      const fragment = xml.slice(portOpen, portClose + 14);
      if (
        fragment.includes(`<spirit:name>${portName}</spirit:name>`) &&
        !fragment.includes('<spirit:physicalPort>')
      ) {
        return fragment;
      }
    }
    searchFrom = idx + 1;
  }
  return '';
}

// Vivado 2024.2 avalon_rtl declares READ/WRITE but no READ_N/WRITE_N
// ([IP_Flow 19-568] "Cannot find Logical port read_n").
describe('Avalon-MM polarity roles and the native Vivado bus', () => {
  const avalonSlave = (portPolarityOverrides?: Record<string, 'activeLow'>) =>
    makeIp({
      busInterfaces: [
        {
          name: 's0',
          type: 'ipcraft:busif:avalon_mm:1.0',
          mode: 'slave',
          physicalPrefix: 's0_',
          associatedClock: 'clk',
          associatedReset: 'rst_n',
          useOptionalPorts: ['read', 'write', 'readdata', 'writedata'],
          ...(portPolarityOverrides ? { portPolarityOverrides } : {}),
        },
      ],
    });

  it('keeps the native xilinx.com avalon bus for active-high roles', async () => {
    const xml = await generateComponentXml(avalonSlave(), BUS_DEFS);

    expect(xml).toContain(
      'spirit:vendor="xilinx.com" spirit:library="interface" spirit:name="avalon"'
    );
    expect(generateCustomBusDefs(avalonSlave(), BUS_DEFS)).not.toHaveProperty(
      'busdef/avalon_mm_rtl.xml'
    );
  });

  it('uses the bundled IPCraft bus, which declares read_n, for active-low roles', async () => {
    const ip = avalonSlave({ read: 'activeLow', write: 'activeLow' });
    const xml = await generateComponentXml(ip, BUS_DEFS);
    const files = generateCustomBusDefs(ip, BUS_DEFS);

    expect(xml).toContain('spirit:vendor="ipcraft" spirit:library="busif" spirit:name="avalon_mm"');
    expect(xml).toContain('<spirit:name>read_n</spirit:name>');
    expect(files['busdef/avalon_mm_rtl.xml']).toContain(
      '<spirit:logicalName>read_n</spirit:logicalName>'
    );
  });
});

describe('XGUI file name from the version', () => {
  it.each([
    ['1.2.0', '1_2_0'],
    ['2.0', '2_0'],
    ['1', '1'],
    ['rev A/1', 'rev_A_1'],
    ['1.0-beta+3', '1_0_beta_3'],
    ['v1_final', 'v1_final'],
  ])('maps version %s to %s', (version, suffix) => {
    expect(xguiVersionSuffix(version)).toBe(suffix);
  });

  it('keeps numeric version file names unchanged in component.xml', async () => {
    const xml = await gen({
      vlnv: { vendor: 'acme', library: 'ip', name: 'my_core', version: '1.2.0' },
    });
    expect(xml).toContain('<spirit:name>xgui/my_core_v1_2_0.tcl</spirit:name>');
  });

  it('sanitizes a free-text version in the default XGUI path', async () => {
    const xml = await gen({
      vlnv: { vendor: 'acme', library: 'ip', name: 'my_core', version: 'rev A/1' },
    });
    expect(xml).toContain('<spirit:name>xgui/my_core_vrev_A_1.tcl</spirit:name>');
  });
});

describe('component.xml memory map with resolved $version constants', () => {
  const resolved = (): NormalizedMemoryMap =>
    resolveVersionRefsInMap(
      parseMemoryMap(`
- name: CSR
  addressBlocks:
    - name: REGS
      baseAddress: 0
      registers:
        - name: IDENT
          offset: 0
          fields:
            - { name: REV, bits: "[31:24]", resetValue: $version.major, access: read-write }
            - { name: EN, bits: "[0]", resetValue: 1, access: read-write }
        - { name: VERSION, offset: 4, resetValue: $version, access: read-write }
`).map,
      'major.minor.patch',
      '1.4.2'
    );

  it('declares constant fields read-only and composes the resolved reset', async () => {
    const xml = await gen({}, { memoryMaps: [resolved()] });
    const ident = xml.slice(xml.indexOf('<spirit:name>IDENT</spirit:name>'));
    const rev = ident.slice(ident.indexOf('<spirit:name>REV</spirit:name>'));
    expect(rev.slice(0, rev.indexOf('</spirit:field>'))).toContain(
      '<spirit:access>read-only</spirit:access>'
    );
    const en = ident.slice(ident.indexOf('<spirit:name>EN</spirit:name>'));
    expect(en.slice(0, en.indexOf('</spirit:field>'))).toContain(
      '<spirit:access>read-write</spirit:access>'
    );
    expect(ident.slice(0, ident.indexOf('<spirit:field>'))).toContain(
      '<spirit:value spirit:format="long">0x1000001</spirit:value>'
    );
  });

  it('declares a register-level $version read-only with the packed reset', async () => {
    const xml = await gen({}, { memoryMaps: [resolved()] });
    const version = xml.slice(xml.indexOf('<spirit:name>VERSION</spirit:name>'));
    const register = version.slice(0, version.indexOf('</spirit:register>'));
    expect(register).toContain('<spirit:access>read-only</spirit:access>');
    expect(register).toContain('<spirit:value spirit:format="long">0x10402</spirit:value>');
  });
});
