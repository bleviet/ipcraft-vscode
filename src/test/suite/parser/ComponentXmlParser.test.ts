import * as path from 'path';
import * as yaml from 'js-yaml';
import { YamlValidator } from '../../../services/YamlValidator';
import { generateComponentXml as generateComponentXmlImpl } from '../../../generator/VivadoComponentXmlGenerator';
import type { BusDefinitionFile } from '../../../domain/busDefinition.types';
import type { BusDefinitions, IpCoreData } from '../../../generator/types';
import { parseComponentXmlText as parseComponentXmlTextImpl } from '../../../parser/ComponentXmlParser';
import { normalizeBusLibrary } from '../../../shared/busContracts';
import { builtinBusLibrary } from '../../helpers/busLibrary';

const parseComponentXmlText = (text: string, options: { library?: string } = {}) =>
  parseComponentXmlTextImpl(text, { ...options, busLibrary: builtinBusLibrary() });
const generateComponentXml = (
  ipCore: IpCoreData,
  definitions: BusDefinitions,
  options: Record<string, unknown> = {}
) =>
  generateComponentXmlImpl(ipCore, definitions, {
    ...options,
    busLibrary: builtinBusLibrary(),
  });

function parseYaml(text: string) {
  return yaml.load(text) as Record<string, unknown>;
}

// ---------------------------------------------------------------------------
// Minimal component.xml fixture (no bus interfaces, no registers)
// ---------------------------------------------------------------------------
const MINIMAL_XML = `<?xml version="1.0" encoding="UTF-8"?>
<spirit:component xmlns:spirit="http://www.spiritconsortium.org/XMLSchema/SPIRIT/1685-2009">
  <spirit:vendor>acme.com</spirit:vendor>
  <spirit:library>ip</spirit:library>
  <spirit:name>my_ip</spirit:name>
  <spirit:version>2.0</spirit:version>
  <spirit:description>A minimal test IP</spirit:description>
</spirit:component>`;

// ---------------------------------------------------------------------------
// Component with one AXI4-Lite slave, a clock, and an active-low reset
// ---------------------------------------------------------------------------
const AXI4LITE_XML = `<?xml version="1.0" encoding="UTF-8"?>
<spirit:component xmlns:spirit="http://www.spiritconsortium.org/XMLSchema/SPIRIT/1685-2009"
                  xmlns:xilinx="http://www.xilinx.com">
  <spirit:vendor>xilinx.com</spirit:vendor>
  <spirit:library>ip</spirit:library>
  <spirit:name>axi_gpio</spirit:name>
  <spirit:version>2.0</spirit:version>

  <spirit:busInterfaces>
    <!-- AXI4-Lite slave (no ARLEN → Lite) -->
    <spirit:busInterface>
      <spirit:name>S_AXI</spirit:name>
      <spirit:busType spirit:vendor="xilinx.com" spirit:library="interface" spirit:name="aximm" spirit:version="1.0"/>
      <spirit:slave/>
      <spirit:portMaps>
        <spirit:portMap>
          <spirit:logicalPort><spirit:name>ARADDR</spirit:name></spirit:logicalPort>
          <spirit:physicalPort><spirit:name>s_axi_araddr</spirit:name></spirit:physicalPort>
        </spirit:portMap>
        <spirit:portMap>
          <spirit:logicalPort><spirit:name>ARREADY</spirit:name></spirit:logicalPort>
          <spirit:physicalPort><spirit:name>s_axi_arready</spirit:name></spirit:physicalPort>
        </spirit:portMap>
        <spirit:portMap>
          <spirit:logicalPort><spirit:name>AWADDR</spirit:name></spirit:logicalPort>
          <spirit:physicalPort><spirit:name>s_axi_awaddr</spirit:name></spirit:physicalPort>
        </spirit:portMap>
        <spirit:portMap>
          <spirit:logicalPort><spirit:name>WDATA</spirit:name></spirit:logicalPort>
          <spirit:physicalPort><spirit:name>s_axi_wdata</spirit:name></spirit:physicalPort>
        </spirit:portMap>
      </spirit:portMaps>
      <spirit:memoryMapRef spirit:memoryMapRef="S_AXI"/>
    </spirit:busInterface>

    <!-- Clock -->
    <spirit:busInterface>
      <spirit:name>S_AXI_ACLK</spirit:name>
      <spirit:busType spirit:vendor="xilinx.com" spirit:library="signal" spirit:name="clock" spirit:version="1.0"/>
      <spirit:slave/>
      <spirit:portMaps>
        <spirit:portMap>
          <spirit:logicalPort><spirit:name>CLK</spirit:name></spirit:logicalPort>
          <spirit:physicalPort><spirit:name>s_axi_aclk</spirit:name></spirit:physicalPort>
        </spirit:portMap>
      </spirit:portMaps>
      <spirit:parameters>
        <spirit:parameter>
          <spirit:name>ASSOCIATED_BUSIF</spirit:name>
          <spirit:value>S_AXI</spirit:value>
        </spirit:parameter>
      </spirit:parameters>
    </spirit:busInterface>

    <!-- Active-low reset -->
    <spirit:busInterface>
      <spirit:name>S_AXI_ARESETN</spirit:name>
      <spirit:busType spirit:vendor="xilinx.com" spirit:library="signal" spirit:name="reset" spirit:version="1.0"/>
      <spirit:slave/>
      <spirit:portMaps>
        <spirit:portMap>
          <spirit:logicalPort><spirit:name>RST</spirit:name></spirit:logicalPort>
          <spirit:physicalPort><spirit:name>s_axi_aresetn</spirit:name></spirit:physicalPort>
        </spirit:portMap>
      </spirit:portMaps>
      <spirit:parameters>
        <spirit:parameter>
          <spirit:name>POLARITY</spirit:name>
          <spirit:value>ACTIVE_LOW</spirit:value>
        </spirit:parameter>
      </spirit:parameters>
    </spirit:busInterface>
  </spirit:busInterfaces>

  <spirit:memoryMaps>
    <spirit:memoryMap>
      <spirit:name>S_AXI</spirit:name>
      <spirit:addressBlock>
        <spirit:name>Reg</spirit:name>
        <spirit:baseAddress>0x00000000</spirit:baseAddress>
        <spirit:range>4096</spirit:range>
        <spirit:width>32</spirit:width>
        <spirit:register>
          <spirit:name>GPIO_DATA</spirit:name>
          <spirit:description>GPIO Data Register</spirit:description>
          <spirit:addressOffset>0x0</spirit:addressOffset>
          <spirit:size spirit:format="long">32</spirit:size>
          <spirit:access>read-write</spirit:access>
          <spirit:fields>
            <spirit:field>
              <spirit:name>DATA</spirit:name>
              <spirit:bitOffset>0</spirit:bitOffset>
              <spirit:bitWidth>32</spirit:bitWidth>
              <spirit:access>read-write</spirit:access>
            </spirit:field>
          </spirit:fields>
        </spirit:register>
        <spirit:register>
          <spirit:name>GPIO_TRI</spirit:name>
          <spirit:description>GPIO Tri-state Register</spirit:description>
          <spirit:addressOffset>0x4</spirit:addressOffset>
          <spirit:size spirit:format="long">32</spirit:size>
          <spirit:access>read-write</spirit:access>
          <spirit:fields>
            <spirit:field>
              <spirit:name>TRI</spirit:name>
              <spirit:bitOffset>0</spirit:bitOffset>
              <spirit:bitWidth>32</spirit:bitWidth>
              <spirit:access>read-write</spirit:access>
              <spirit:reset>0xFFFFFFFF</spirit:reset>
            </spirit:field>
          </spirit:fields>
        </spirit:register>
      </spirit:addressBlock>
    </spirit:memoryMap>
  </spirit:memoryMaps>

  <spirit:parameters>
    <spirit:parameter>
      <spirit:name>Component_Name</spirit:name>
      <spirit:value>axi_gpio_0</spirit:value>
    </spirit:parameter>
    <spirit:parameter>
      <spirit:name>C_GPIO_WIDTH</spirit:name>
      <spirit:value spirit:format="long">32</spirit:value>
    </spirit:parameter>
    <spirit:parameter>
      <spirit:name>C_ALL_INPUTS</spirit:name>
      <spirit:value spirit:format="bool">false</spirit:value>
    </spirit:parameter>
  </spirit:parameters>
</spirit:component>`;

// ---------------------------------------------------------------------------
// Component with parameter range constraints and allowed-values (choiceRef)
// ---------------------------------------------------------------------------
const PARAM_CONSTRAINTS_XML = `<?xml version="1.0" encoding="UTF-8"?>
<spirit:component xmlns:spirit="http://www.spiritconsortium.org/XMLSchema/SPIRIT/1685-2009">
  <spirit:vendor>acme.com</spirit:vendor>
  <spirit:library>ip</spirit:library>
  <spirit:name>constrained_ip</spirit:name>
  <spirit:version>1.0</spirit:version>
  <spirit:choices>
    <spirit:choice>
      <spirit:name>choice_MODE</spirit:name>
      <spirit:enumerations>
        <spirit:enumeration spirit:text="FAST">FAST</spirit:enumeration>
        <spirit:enumeration spirit:text="SLOW">SLOW</spirit:enumeration>
      </spirit:enumerations>
    </spirit:choice>
  </spirit:choices>
  <spirit:parameters>
    <spirit:parameter>
      <spirit:name>DATA_WIDTH</spirit:name>
      <spirit:value spirit:format="long" spirit:minimum="8" spirit:maximum="512" spirit:rangeType="long">32</spirit:value>
    </spirit:parameter>
    <spirit:parameter>
      <spirit:name>MODE</spirit:name>
      <spirit:value spirit:choiceRef="choice_MODE">FAST</spirit:value>
    </spirit:parameter>
  </spirit:parameters>
</spirit:component>`;

// ---------------------------------------------------------------------------
// Component with a full AXI4 master (has ARLEN)
// ---------------------------------------------------------------------------
const AXI4FULL_XML = `<?xml version="1.0" encoding="UTF-8"?>
<spirit:component xmlns:spirit="http://www.spiritconsortium.org/XMLSchema/SPIRIT/1685-2009">
  <spirit:vendor>xilinx.com</spirit:vendor>
  <spirit:library>ip</spirit:library>
  <spirit:name>axi_master</spirit:name>
  <spirit:version>1.0</spirit:version>
  <spirit:busInterfaces>
    <spirit:busInterface>
      <spirit:name>M_AXI</spirit:name>
      <spirit:busType spirit:vendor="xilinx.com" spirit:library="interface" spirit:name="aximm" spirit:version="1.0"/>
      <spirit:master/>
      <spirit:portMaps>
        <spirit:portMap>
          <spirit:logicalPort><spirit:name>ARADDR</spirit:name></spirit:logicalPort>
          <spirit:physicalPort><spirit:name>m_axi_araddr</spirit:name></spirit:physicalPort>
        </spirit:portMap>
        <spirit:portMap>
          <spirit:logicalPort><spirit:name>ARLEN</spirit:name></spirit:logicalPort>
          <spirit:physicalPort><spirit:name>m_axi_arlen</spirit:name></spirit:physicalPort>
        </spirit:portMap>
        <spirit:portMap>
          <spirit:logicalPort><spirit:name>ARBURST</spirit:name></spirit:logicalPort>
          <spirit:physicalPort><spirit:name>m_axi_arburst</spirit:name></spirit:physicalPort>
        </spirit:portMap>
      </spirit:portMaps>
    </spirit:busInterface>
  </spirit:busInterfaces>
</spirit:component>`;

// ---------------------------------------------------------------------------
// Component with an AXI-Stream interface
// ---------------------------------------------------------------------------
const AXIS_XML = `<?xml version="1.0" encoding="UTF-8"?>
<spirit:component xmlns:spirit="http://www.spiritconsortium.org/XMLSchema/SPIRIT/1685-2009">
  <spirit:vendor>xilinx.com</spirit:vendor>
  <spirit:library>ip</spirit:library>
  <spirit:name>axis_fifo</spirit:name>
  <spirit:version>1.0</spirit:version>
  <spirit:busInterfaces>
    <spirit:busInterface>
      <spirit:name>S_AXIS</spirit:name>
      <spirit:busType spirit:vendor="xilinx.com" spirit:library="interface" spirit:name="axis" spirit:version="1.0"/>
      <spirit:slave/>
      <spirit:portMaps>
        <spirit:portMap>
          <spirit:logicalPort><spirit:name>TDATA</spirit:name></spirit:logicalPort>
          <spirit:physicalPort><spirit:name>s_axis_tdata</spirit:name></spirit:physicalPort>
        </spirit:portMap>
        <spirit:portMap>
          <spirit:logicalPort><spirit:name>TVALID</spirit:name></spirit:logicalPort>
          <spirit:physicalPort><spirit:name>s_axis_tvalid</spirit:name></spirit:physicalPort>
        </spirit:portMap>
        <spirit:portMap>
          <spirit:logicalPort><spirit:name>TREADY</spirit:name></spirit:logicalPort>
          <spirit:physicalPort><spirit:name>s_axis_tready</spirit:name></spirit:physicalPort>
        </spirit:portMap>
      </spirit:portMaps>
    </spirit:busInterface>
    <spirit:busInterface>
      <spirit:name>M_AXIS</spirit:name>
      <spirit:busType spirit:vendor="xilinx.com" spirit:library="interface" spirit:name="axis" spirit:version="1.0"/>
      <spirit:master/>
      <spirit:portMaps>
        <spirit:portMap>
          <spirit:logicalPort><spirit:name>TDATA</spirit:name></spirit:logicalPort>
          <spirit:physicalPort><spirit:name>m_axis_tdata</spirit:name></spirit:physicalPort>
        </spirit:portMap>
        <spirit:portMap>
          <spirit:logicalPort><spirit:name>TVALID</spirit:name></spirit:logicalPort>
          <spirit:physicalPort><spirit:name>m_axis_tvalid</spirit:name></spirit:physicalPort>
        </spirit:portMap>
      </spirit:portMaps>
    </spirit:busInterface>
  </spirit:busInterfaces>
</spirit:component>`;

const PREFIXLESS_AXIS_XML = `<?xml version="1.0" encoding="UTF-8"?>
<spirit:component xmlns:spirit="http://www.spiritconsortium.org/XMLSchema/SPIRIT/1685-2009">
  <spirit:vendor>acme.com</spirit:vendor>
  <spirit:library>ip</spirit:library>
  <spirit:name>prefixless_axis</spirit:name>
  <spirit:version>1.0</spirit:version>
  <spirit:busInterfaces>
    <spirit:busInterface>
      <spirit:name>S_AXIS</spirit:name>
      <spirit:busType spirit:vendor="xilinx.com" spirit:library="interface" spirit:name="axis" spirit:version="1.0"/>
      <spirit:slave/>
      <spirit:portMaps>
        <spirit:portMap>
          <spirit:logicalPort><spirit:name>TDATA</spirit:name></spirit:logicalPort>
          <spirit:physicalPort><spirit:name>input_axis_data</spirit:name></spirit:physicalPort>
        </spirit:portMap>
        <spirit:portMap>
          <spirit:logicalPort><spirit:name>TVALID</spirit:name></spirit:logicalPort>
          <spirit:physicalPort><spirit:name>input_axis_valid</spirit:name></spirit:physicalPort>
        </spirit:portMap>
        <spirit:portMap>
          <spirit:logicalPort><spirit:name>TREADY</spirit:name></spirit:logicalPort>
          <spirit:physicalPort><spirit:name>output_axis_ready</spirit:name></spirit:physicalPort>
        </spirit:portMap>
      </spirit:portMaps>
    </spirit:busInterface>
  </spirit:busInterfaces>
</spirit:component>`;

const COMPONENT_XML_TEST_BUS_DEFS: BusDefinitions = {
  AXI_STREAM: {
    ports: [
      { name: 'TDATA', width: 32, direction: 'out', presence: 'required' },
      { name: 'TVALID', direction: 'out', presence: 'required' },
      { name: 'TREADY', direction: 'in', presence: 'required' },
    ],
  },
};

// ===========================================================================
// Tests
// ===========================================================================

describe('ComponentXmlParser', () => {
  describe('VLNV extraction', () => {
    it('extracts vendor, library, name, version', () => {
      const { ipYamlText } = parseComponentXmlText(MINIMAL_XML);
      const doc = parseYaml(ipYamlText) as { vlnv: Record<string, string> };
      expect(doc.vlnv.vendor).toBe('acme.com');
      expect(doc.vlnv.library).toBe('ip');
      expect(doc.vlnv.name).toBe('my_ip');
      expect(doc.vlnv.version).toBe('2.0');
    });

    it('uses options.library override', () => {
      const { ipYamlText } = parseComponentXmlText(MINIMAL_XML, { library: 'user' });
      const doc = parseYaml(ipYamlText) as { vlnv: Record<string, string> };
      expect(doc.vlnv.library).toBe('user');
    });

    it('includes description when present', () => {
      const { ipYamlText } = parseComponentXmlText(MINIMAL_XML);
      const doc = parseYaml(ipYamlText) as { description: string };
      expect(doc.description).toBe('A minimal test IP');
    });

    it('sets componentName from spirit:name', () => {
      const { componentName } = parseComponentXmlText(MINIMAL_XML);
      expect(componentName).toBe('my_ip');
    });

    it('always sets apiVersion to the latest format version', () => {
      const { ipYamlText } = parseComponentXmlText(MINIMAL_XML);
      const doc = parseYaml(ipYamlText) as { apiVersion: string };
      expect(doc.apiVersion).toBe('1.4');
    });
  });

  describe('clock and reset extraction', () => {
    it('extracts clock port from clock busInterface', () => {
      const { ipYamlText } = parseComponentXmlText(AXI4LITE_XML);
      const doc = parseYaml(ipYamlText) as { clocks: Array<{ name: string; direction: string }> };
      expect(doc.clocks).toBeDefined();
      expect(doc.clocks[0].name).toBe('s_axi_aclk');
      expect(doc.clocks[0].direction).toBe('in');
    });

    it('extracts active-low reset with correct polarity', () => {
      const { ipYamlText } = parseComponentXmlText(AXI4LITE_XML);
      const doc = parseYaml(ipYamlText) as {
        resets: Array<{ name: string; direction: string; polarity: string }>;
      };
      expect(doc.resets).toBeDefined();
      expect(doc.resets[0].name).toBe('s_axi_aresetn');
      expect(doc.resets[0].polarity).toBe('activeLow');
    });

    it('does not emit clocks or resets for minimal component', () => {
      const { ipYamlText } = parseComponentXmlText(MINIMAL_XML);
      const doc = parseYaml(ipYamlText);
      expect(doc.clocks).toBeUndefined();
      expect(doc.resets).toBeUndefined();
    });
  });

  describe('bus interface detection', () => {
    it('identifies AXI4-Lite slave (no ARLEN) with physicalPrefix', () => {
      const { ipYamlText } = parseComponentXmlText(AXI4LITE_XML);
      const doc = parseYaml(ipYamlText) as {
        busInterfaces: Array<{
          name: string;
          type: string;
          mode: string;
          physicalPrefix: string;
        }>;
      };
      const iface = doc.busInterfaces.find((b) => b.name === 'S_AXI');
      expect(iface).toBeDefined();
      expect(iface!.type).toBe('ipcraft:busif:axi4_lite:1.0');
      expect(iface!.mode).toBe('slave');
      expect(iface!.physicalPrefix).toBe('s_axi_');
    });

    it('identifies AXI4-Full master (has ARLEN)', () => {
      const { ipYamlText } = parseComponentXmlText(AXI4FULL_XML);
      const doc = parseYaml(ipYamlText) as {
        busInterfaces: Array<{ name: string; type: string; mode: string }>;
      };
      const iface = doc.busInterfaces.find((b) => b.name === 'M_AXI');
      expect(iface).toBeDefined();
      expect(iface!.type).toBe('ipcraft:busif:axi4_full:1.0');
      expect(iface!.mode).toBe('master');
    });

    it('identifies AXI-Stream slave and master', () => {
      const { ipYamlText } = parseComponentXmlText(AXIS_XML);
      const doc = parseYaml(ipYamlText) as {
        busInterfaces: Array<{ name: string; type: string; mode: string }>;
      };
      const slave = doc.busInterfaces.find((b) => b.name === 'S_AXIS');
      const master = doc.busInterfaces.find((b) => b.name === 'M_AXIS');
      expect(slave?.type).toBe('ipcraft:busif:axi_stream:1.0');
      expect(slave?.mode).toBe('slave');
      expect(master?.type).toBe('ipcraft:busif:axi_stream:1.0');
      expect(master?.mode).toBe('master');
    });

    it('preserves prefixless physical port names with portNameOverrides', async () => {
      const { ipYamlText } = parseComponentXmlText(PREFIXLESS_AXIS_XML);
      const doc = parseYaml(ipYamlText) as IpCoreData;
      const iface = doc.busInterfaces?.find((b) => b.name === 'S_AXIS');

      expect(iface?.physicalPrefix).toBe('');
      expect(iface?.portNameOverrides).toEqual({
        TDATA: 'input_axis_data',
        TVALID: 'input_axis_valid',
        TREADY: 'output_axis_ready',
      });

      const generatedXml = await generateComponentXml(doc, COMPONENT_XML_TEST_BUS_DEFS);
      expect(generatedXml).toContain('<spirit:name>input_axis_data</spirit:name>');
      expect(generatedXml).toContain('<spirit:name>input_axis_valid</spirit:name>');
      expect(generatedXml).toContain('<spirit:name>output_axis_ready</spirit:name>');
      expect(generatedXml).not.toContain('<spirit:name>tdata</spirit:name>');
      expect(generatedXml).not.toContain('<spirit:name>tvalid</spirit:name>');
      expect(generatedXml).not.toContain('<spirit:name>tready</spirit:name>');
    });

    it('preserves logical polarity and literal physical suffix independently', () => {
      const xml = `<?xml version="1.0" encoding="UTF-8"?>
<spirit:component xmlns:spirit="http://www.spiritconsortium.org/XMLSchema/SPIRIT/1685-2009">
  <spirit:vendor>xilinx.com</spirit:vendor>
  <spirit:library>ip</spirit:library>
  <spirit:name>avalon_polarity</spirit:name>
  <spirit:version>1.0</spirit:version>
  <spirit:busInterfaces>
    <spirit:busInterface>
      <spirit:name>AVS</spirit:name>
      <spirit:busType spirit:vendor="xilinx.com" spirit:library="interface" spirit:name="avalon" spirit:version="1.0"/>
      <spirit:slave/>
      <spirit:portMaps>
        <spirit:portMap>
          <spirit:logicalPort><spirit:name>byteenable</spirit:name></spirit:logicalPort>
          <spirit:physicalPort><spirit:name>avs_byteenable_n</spirit:name></spirit:physicalPort>
        </spirit:portMap>
        <spirit:portMap>
          <spirit:logicalPort><spirit:name>write</spirit:name></spirit:logicalPort>
          <spirit:physicalPort><spirit:name>avs_write</spirit:name></spirit:physicalPort>
        </spirit:portMap>
      </spirit:portMaps>
    </spirit:busInterface>
  </spirit:busInterfaces>
  <spirit:model><spirit:ports>
    <spirit:port>
      <spirit:name>avs_byteenable_n</spirit:name>
      <spirit:wire><spirit:direction>in</spirit:direction><spirit:vector><spirit:left>1</spirit:left><spirit:right>0</spirit:right></spirit:vector></spirit:wire>
    </spirit:port>
    <spirit:port>
      <spirit:name>avs_write</spirit:name>
      <spirit:wire><spirit:direction>in</spirit:direction></spirit:wire>
    </spirit:port>
  </spirit:ports></spirit:model>
</spirit:component>`;
      const doc = parseYaml(parseComponentXmlText(xml).ipYamlText) as {
        busInterfaces: Array<Record<string, unknown>>;
      };

      expect(doc.busInterfaces[0]).toMatchObject({
        physicalPrefix: 'avs_',
        useOptionalPorts: ['write', 'byteenable'],
        portWidthOverrides: { byteenable: 2 },
        portNameOverrides: { byteenable: 'byteenable_n' },
      });
      expect(doc.busInterfaces[0].portPolarityOverrides).toBeUndefined();
    });

    it('excludes clock/reset busInterfaces from busInterfaces list', () => {
      const { ipYamlText } = parseComponentXmlText(AXI4LITE_XML);
      const doc = parseYaml(ipYamlText) as {
        busInterfaces: Array<{ name: string }>;
      };
      const names = doc.busInterfaces.map((b) => b.name);
      expect(names).not.toContain('S_AXI_ACLK');
      expect(names).not.toContain('S_AXI_ARESETN');
    });

    it('sets associatedClock via ASSOCIATED_BUSIF parameter', () => {
      const { ipYamlText } = parseComponentXmlText(AXI4LITE_XML);
      const doc = parseYaml(ipYamlText) as {
        busInterfaces: Array<{ name: string; associatedClock?: string }>;
      };
      const iface = doc.busInterfaces.find((b) => b.name === 'S_AXI');
      expect(iface?.associatedClock).toBe('s_axi_aclk');
    });

    it('sets memoryMapRef when present', () => {
      const { ipYamlText } = parseComponentXmlText(AXI4LITE_XML);
      const doc = parseYaml(ipYamlText) as {
        busInterfaces: Array<{ name: string; memoryMapRef?: string }>;
      };
      const iface = doc.busInterfaces.find((b) => b.name === 'S_AXI');
      expect(iface?.memoryMapRef).toBe('S_AXI');
    });
  });

  describe('parameter extraction', () => {
    it('extracts integer parameters', () => {
      const { ipYamlText } = parseComponentXmlText(AXI4LITE_XML);
      const doc = parseYaml(ipYamlText) as {
        parameters: Array<{ name: string; value: unknown; dataType: string }>;
      };
      const param = doc.parameters.find((p) => p.name === 'C_GPIO_WIDTH');
      expect(param).toBeDefined();
      expect(param!.value).toBe(32);
      expect(param!.dataType).toBe('integer');
    });

    it('extracts boolean parameters', () => {
      const { ipYamlText } = parseComponentXmlText(AXI4LITE_XML);
      const doc = parseYaml(ipYamlText) as {
        parameters: Array<{ name: string; value: unknown; dataType: string }>;
      };
      const param = doc.parameters.find((p) => p.name === 'C_ALL_INPUTS');
      expect(param).toBeDefined();
      expect(param!.value).toBe(false);
      expect(param!.dataType).toBe('boolean');
    });

    it('omits parameters section for minimal component', () => {
      const { ipYamlText } = parseComponentXmlText(MINIMAL_XML);
      const doc = parseYaml(ipYamlText);
      expect(doc.parameters).toBeUndefined();
    });

    it('excludes Vivado-internal Component_Name parameter', () => {
      const { ipYamlText } = parseComponentXmlText(AXI4LITE_XML);
      const doc = parseYaml(ipYamlText) as {
        parameters: Array<{ name: string }>;
      };
      expect(doc.parameters.find((p) => p.name === 'Component_Name')).toBeUndefined();
    });

    it('extracts spirit:minimum and spirit:maximum as min/max', () => {
      const { ipYamlText } = parseComponentXmlText(PARAM_CONSTRAINTS_XML);
      const doc = parseYaml(ipYamlText) as {
        parameters: Array<{ name: string; min?: number; max?: number }>;
      };
      const param = doc.parameters.find((p) => p.name === 'DATA_WIDTH');
      expect(param).toBeDefined();
      expect(param!.min).toBe(8);
      expect(param!.max).toBe(512);
    });

    it('resolves spirit:choiceRef to allowedValues array', () => {
      const { ipYamlText } = parseComponentXmlText(PARAM_CONSTRAINTS_XML);
      const doc = parseYaml(ipYamlText) as {
        parameters: Array<{ name: string; allowedValues?: unknown[] }>;
      };
      const param = doc.parameters.find((p) => p.name === 'MODE');
      expect(param).toBeDefined();
      expect(param!.allowedValues).toEqual(['FAST', 'SLOW']);
    });

    it('leaves min/max/allowedValues absent when not in XML', () => {
      const { ipYamlText } = parseComponentXmlText(AXI4LITE_XML);
      const doc = parseYaml(ipYamlText) as {
        parameters: Array<{ name: string; min?: unknown; max?: unknown; allowedValues?: unknown }>;
      };
      const param = doc.parameters.find((p) => p.name === 'C_GPIO_WIDTH');
      expect(param).toBeDefined();
      expect(param!.min).toBeUndefined();
      expect(param!.max).toBeUndefined();
      expect(param!.allowedValues).toBeUndefined();
    });
  });

  describe('register map extraction (mm.yml)', () => {
    it('generates mm.yml when registers are present', () => {
      const { mmYamlText, mmFileName } = parseComponentXmlText(AXI4LITE_XML);
      expect(mmYamlText).toBeDefined();
      expect(mmFileName).toBe('axi_gpio.mm.yml');
    });

    it('does not generate mm.yml when there is no memory map', () => {
      const { mmYamlText } = parseComponentXmlText(MINIMAL_XML);
      expect(mmYamlText).toBeUndefined();
    });

    it('generates a resolvable mm.yml for a register-less memory map', () => {
      // Vivado often models the register space via address parameters, so the
      // address block carries baseAddress/range but no <spirit:register>. The
      // map must still be emitted, or the bus interface's memoryMapRef dangles.
      const xml = `<?xml version="1.0" encoding="UTF-8"?>
<spirit:component xmlns:spirit="http://www.spiritconsortium.org/XMLSchema/SPIRIT/1685-2009">
  <spirit:vendor>acme.com</spirit:vendor>
  <spirit:library>ip</spirit:library>
  <spirit:name>pwm</spirit:name>
  <spirit:version>2.0</spirit:version>
  <spirit:busInterfaces>
    <spirit:busInterface>
      <spirit:name>PWM_AXI</spirit:name>
      <spirit:busType spirit:vendor="xilinx.com" spirit:library="interface" spirit:name="aximm" spirit:version="1.0"/>
      <spirit:slave><spirit:memoryMapRef spirit:memoryMapRef="PWM_AXI"/></spirit:slave>
    </spirit:busInterface>
  </spirit:busInterfaces>
  <spirit:memoryMaps>
    <spirit:memoryMap>
      <spirit:name>PWM_AXI</spirit:name>
      <spirit:addressBlock>
        <spirit:name>PWM_AXI_reg</spirit:name>
        <spirit:baseAddress>0</spirit:baseAddress>
        <spirit:range>4096</spirit:range>
        <spirit:width>32</spirit:width>
        <spirit:usage>register</spirit:usage>
      </spirit:addressBlock>
    </spirit:memoryMap>
  </spirit:memoryMaps>
</spirit:component>`;
      const { mmYamlText, ipYamlText } = parseComponentXmlText(xml);
      expect(mmYamlText).toBeTruthy();
      const mm = parseYaml(mmYamlText!) as unknown as Array<{
        name: string;
        addressBlocks: Array<{
          name: string;
          baseAddress: number;
          range: number;
          registers: unknown[];
        }>;
      }>;
      expect(mm[0].name).toBe('PWM_AXI');
      expect(mm[0].addressBlocks[0]).toMatchObject({
        name: 'PWM_AXI_reg',
        baseAddress: 0,
        range: 4096,
      });
      expect(mm[0].addressBlocks[0].registers).toEqual([]);

      // The bus interface reference resolves to the emitted map.
      const ip = parseYaml(ipYamlText) as {
        busInterfaces?: Array<{ memoryMapRef?: string }>;
        memoryMaps?: { import?: string };
      };
      expect(ip.memoryMaps?.import).toBe('pwm.mm.yml');
      expect(ip.busInterfaces?.[0].memoryMapRef).toBe('PWM_AXI');
    });

    it('includes import reference in ip.yml when mm.yml generated', () => {
      const { ipYamlText } = parseComponentXmlText(AXI4LITE_XML);
      const doc = parseYaml(ipYamlText) as { memoryMaps?: { import: string } };
      expect(doc.memoryMaps?.import).toBe('axi_gpio.mm.yml');
    });

    // The .mm.yml is a top-level array of memory maps (MemoryMap[]). Each map's
    // `name` is what a bus interface's `memoryMapRef` resolves against.
    interface MmField {
      name: string;
      bits: string;
      access: string;
      resetValue?: number;
      description?: string;
    }
    interface MmRegister {
      name: string;
      offset: number;
      size: number;
      access: string;
      description?: string;
      fields?: MmField[];
    }
    interface MmBlock {
      name: string;
      baseAddress: number;
      range: number;
      registers: MmRegister[];
    }
    interface MmEntry {
      name: string;
      addressBlocks: MmBlock[];
    }
    const loadMm = (text: string) => parseYaml(text) as unknown as MmEntry[];

    it('preserves the original memory map name (not the IP core name)', () => {
      const { mmYamlText, ipYamlText } = parseComponentXmlText(AXI4LITE_XML);
      const mm = loadMm(mmYamlText!);
      expect(Array.isArray(mm)).toBe(true);
      // Component is "axi_gpio"; the memory map is "S_AXI" — keep the map name.
      expect(mm[0].name).toBe('S_AXI');

      // ...and the .ip.yml bus interface reference resolves to that map.
      const ip = parseYaml(ipYamlText) as {
        busInterfaces?: Array<{ memoryMapRef?: string }>;
      };
      const refs = (ip.busInterfaces ?? []).map((b) => b.memoryMapRef).filter(Boolean);
      const mapNames = mm.map((m) => m.name);
      expect(refs).toContain('S_AXI');
      expect(refs.every((r) => mapNames.includes(r!))).toBe(true);
    });

    it('extracts register names and integer offsets', () => {
      const mm = loadMm(parseComponentXmlText(AXI4LITE_XML).mmYamlText!);
      const regs = mm[0].addressBlocks[0].registers;
      expect(regs.find((r) => r.name === 'GPIO_DATA')).toBeDefined();
      expect(regs.find((r) => r.name === 'GPIO_TRI')).toBeDefined();
      expect(regs.find((r) => r.name === 'GPIO_DATA')!.offset).toBe(0);
      expect(regs.find((r) => r.name === 'GPIO_TRI')!.offset).toBe(4);
    });

    it('extracts field definitions as a bits range', () => {
      const mm = loadMm(parseComponentXmlText(AXI4LITE_XML).mmYamlText!);
      const gpioReg = mm[0].addressBlocks[0].registers.find((r) => r.name === 'GPIO_DATA')!;
      expect(gpioReg.fields![0].name).toBe('DATA');
      expect(gpioReg.fields![0].bits).toBe('[31:0]');
    });

    it('includes reset value when present', () => {
      const mm = loadMm(parseComponentXmlText(AXI4LITE_XML).mmYamlText!);
      const triReg = mm[0].addressBlocks[0].registers.find((r) => r.name === 'GPIO_TRI')!;
      expect(triReg.fields![0].resetValue).toBe(0xffffffff);
    });

    it('includes description in registers', () => {
      const mm = loadMm(parseComponentXmlText(AXI4LITE_XML).mmYamlText!);
      const gpioReg = mm[0].addressBlocks[0].registers.find((r) => r.name === 'GPIO_DATA')!;
      expect(gpioReg.description).toBe('GPIO Data Register');
    });

    it('extracts address block metadata', () => {
      const mm = loadMm(parseComponentXmlText(AXI4LITE_XML).mmYamlText!);
      const ab = mm[0].addressBlocks[0];
      expect(ab.name).toBe('Reg');
      expect(ab.baseAddress).toBe(0);
      expect(ab.range).toBe(4096);
    });
  });
});

// ---------------------------------------------------------------------------
// Component with subCoreRef in fileSets (new format, generated by IPCraft)
// ---------------------------------------------------------------------------
const SUBCORES_XML = `<?xml version="1.0" encoding="UTF-8"?>
<spirit:component
  xmlns:spirit="http://www.spiritconsortium.org/XMLSchema/SPIRIT/1685-2009"
  xmlns:xilinx="http://www.xilinx.com">
  <spirit:vendor>acme.com</spirit:vendor>
  <spirit:library>ip</spirit:library>
  <spirit:name>top_ip</spirit:name>
  <spirit:version>1.0</spirit:version>
  <spirit:fileSets>
    <spirit:fileSet>
      <spirit:name>xilinx_vhdlsynthesis_xilinx_com_ip_fifo_generator_13_2__ref_view_fileset</spirit:name>
      <spirit:vendorExtensions>
        <xilinx:subCoreRef>
          <xilinx:componentRef xilinx:vendor="xilinx.com" xilinx:library="ip" xilinx:name="fifo_generator" xilinx:version="13.2">
            <xilinx:mode xilinx:name="create_mode"/>
          </xilinx:componentRef>
        </xilinx:subCoreRef>
      </spirit:vendorExtensions>
    </spirit:fileSet>
    <spirit:fileSet>
      <spirit:name>xilinx_vhdlbehavioralsimulation_xilinx_com_ip_fifo_generator_13_2__ref_view_fileset</spirit:name>
      <spirit:vendorExtensions>
        <xilinx:subCoreRef>
          <xilinx:componentRef xilinx:vendor="xilinx.com" xilinx:library="ip" xilinx:name="fifo_generator" xilinx:version="13.2">
            <xilinx:mode xilinx:name="create_mode"/>
          </xilinx:componentRef>
        </xilinx:subCoreRef>
      </spirit:vendorExtensions>
    </spirit:fileSet>
    <spirit:fileSet>
      <spirit:name>xilinx_vhdlsynthesis_acme_com_user_my_block_2_0__ref_view_fileset</spirit:name>
      <spirit:vendorExtensions>
        <xilinx:subCoreRef>
          <xilinx:componentRef xilinx:vendor="acme.com" xilinx:library="user" xilinx:name="my_block" xilinx:version="2.0">
            <xilinx:mode xilinx:name="create_mode"/>
          </xilinx:componentRef>
        </xilinx:subCoreRef>
      </spirit:vendorExtensions>
    </spirit:fileSet>
    <spirit:fileSet>
      <spirit:name>xilinx_vhdlbehavioralsimulation_acme_com_user_my_block_2_0__ref_view_fileset</spirit:name>
      <spirit:vendorExtensions>
        <xilinx:subCoreRef>
          <xilinx:componentRef xilinx:vendor="acme.com" xilinx:library="user" xilinx:name="my_block" xilinx:version="2.0">
            <xilinx:mode xilinx:name="create_mode"/>
          </xilinx:componentRef>
        </xilinx:subCoreRef>
      </spirit:vendorExtensions>
    </spirit:fileSet>
  </spirit:fileSets>
</spirit:component>`;

// Component with legacy subCoreRef in coreExtensions (vlnv format, for backward compat)
const SUBCORES_LEGACY_XML = `<?xml version="1.0" encoding="UTF-8"?>
<spirit:component
  xmlns:spirit="http://www.spiritconsortium.org/XMLSchema/SPIRIT/1685-2009"
  xmlns:xilinx="http://www.xilinx.com">
  <spirit:vendor>acme.com</spirit:vendor>
  <spirit:library>ip</spirit:library>
  <spirit:name>top_ip</spirit:name>
  <spirit:version>1.0</spirit:version>
  <spirit:vendorExtensions>
    <xilinx:coreExtensions>
      <xilinx:subCoreRef>
        <xilinx:vlnv xilinx:vendor="xilinx.com" xilinx:library="ip" xilinx:name="fifo_generator" xilinx:version="13.2"/>
      </xilinx:subCoreRef>
      <xilinx:subCoreRef>
        <xilinx:vlnv xilinx:vendor="acme.com" xilinx:library="user" xilinx:name="my_block" xilinx:version="2.0"/>
      </xilinx:subCoreRef>
    </xilinx:coreExtensions>
  </spirit:vendorExtensions>
</spirit:component>`;

// ---------------------------------------------------------------------------
// Component with spirit:fileSets containing actual source files
// ---------------------------------------------------------------------------
const FILESETS_XML = `<?xml version="1.0" encoding="UTF-8"?>
<spirit:component xmlns:spirit="http://www.spiritconsortium.org/XMLSchema/SPIRIT/1685-2009">
  <spirit:vendor>acme.com</spirit:vendor>
  <spirit:library>ip</spirit:library>
  <spirit:name>my_core</spirit:name>
  <spirit:version>1.0</spirit:version>
  <spirit:fileSets>
    <spirit:fileSet>
      <spirit:name>xilinx_vhdlsynthesis_view_fileset</spirit:name>
      <spirit:file>
        <spirit:name>hdl/my_core.vhd</spirit:name>
        <spirit:fileType>vhdlSource</spirit:fileType>
        <spirit:logicalName>work</spirit:logicalName>
      </spirit:file>
      <spirit:file>
        <spirit:name>constraints/my_core.xdc</spirit:name>
        <spirit:fileType>xdcSource</spirit:fileType>
      </spirit:file>
    </spirit:fileSet>
    <spirit:fileSet>
      <spirit:name>xilinx_verilogsynthesis_view_fileset</spirit:name>
      <spirit:file>
        <spirit:name>hdl/my_core.vhd</spirit:name>
        <spirit:fileType>vhdlSource</spirit:fileType>
      </spirit:file>
      <spirit:file>
        <spirit:name>hdl/my_core_extra.v</spirit:name>
        <spirit:fileType>verilogSource</spirit:fileType>
      </spirit:file>
    </spirit:fileSet>
    <spirit:fileSet>
      <spirit:name>xilinx_vhdlbehavioralsimulation_view_fileset</spirit:name>
      <spirit:file>
        <spirit:name>sim/my_core_tb.vhd</spirit:name>
        <spirit:fileType>vhdlSource</spirit:fileType>
        <spirit:isIncludeFile>true</spirit:isIncludeFile>
      </spirit:file>
    </spirit:fileSet>
    <spirit:fileSet>
      <spirit:name>xilinx_xpgui_view_fileset</spirit:name>
      <spirit:file>
        <spirit:name>xgui/my_core_v1_0.tcl</spirit:name>
        <spirit:fileType>tclSource</spirit:fileType>
      </spirit:file>
    </spirit:fileSet>
    <spirit:fileSet>
      <spirit:name>xilinx_productguide_view_fileset</spirit:name>
      <spirit:file>
        <spirit:name>http://www.xilinx.com/docs/pg001.pdf</spirit:name>
      </spirit:file>
    </spirit:fileSet>
    <spirit:fileSet>
      <spirit:name>xilinx_vhdlsynthesis_xilinx_com_ip_sub_core_1_0__ref_view_fileset</spirit:name>
      <spirit:file>
        <spirit:name>hdl/sub_core.vhd</spirit:name>
        <spirit:fileType>vhdlSource</spirit:fileType>
      </spirit:file>
    </spirit:fileSet>
    <spirit:fileSet>
      <spirit:name>empty_fileset</spirit:name>
    </spirit:fileSet>
    <spirit:fileSet>
      <spirit:name>custom_fileset</spirit:name>
      <spirit:file>
        <spirit:name>doc/readme.md</spirit:name>
        <spirit:fileType>markdown</spirit:fileType>
      </spirit:file>
    </spirit:fileSet>
  </spirit:fileSets>
</spirit:component>`;

// ---------------------------------------------------------------------------
// Component with per-file VHDL version markers, in the forms real Vivado and
// hand-authored component.xml files use.
// ---------------------------------------------------------------------------
const FILESETS_VHDL_VERSION_XML = `<?xml version="1.0" encoding="UTF-8"?>
<spirit:component xmlns:spirit="http://www.spiritconsortium.org/XMLSchema/SPIRIT/1685-2009">
  <spirit:vendor>acme.com</spirit:vendor>
  <spirit:library>ip</spirit:library>
  <spirit:name>my_core</spirit:name>
  <spirit:version>1.0</spirit:version>
  <spirit:fileSets>
    <spirit:fileSet>
      <spirit:name>xilinx_vhdlsynthesis_view_fileset</spirit:name>
      <spirit:file>
        <spirit:name>hdl/vivado_2008.vhd</spirit:name>
        <spirit:userFileType>vhdlSource-2008</spirit:userFileType>
        <spirit:userFileType>CHECKSUM_06f4c67a</spirit:userFileType>
      </spirit:file>
      <spirit:file>
        <spirit:name>hdl/versioned_filetype_93.vhd</spirit:name>
        <spirit:fileType>vhdlSource-93</spirit:fileType>
      </spirit:file>
      <spirit:file>
        <spirit:name>hdl/legacy_2008.vhd</spirit:name>
        <spirit:fileType>vhdlSource</spirit:fileType>
        <spirit:userFileType>VHDL 2008</spirit:userFileType>
      </spirit:file>
      <spirit:file>
        <spirit:name>hdl/plain_93.vhd</spirit:name>
        <spirit:fileType>vhdlSource</spirit:fileType>
      </spirit:file>
    </spirit:fileSet>
  </spirit:fileSets>
</spirit:component>`;

describe('fileSets extraction', () => {
  it('maps xilinx_vhdlsynthesis_view_fileset to RTL_Sources', () => {
    const { ipYamlText } = parseComponentXmlText(FILESETS_XML);
    const doc = parseYaml(ipYamlText) as { fileSets: Array<{ name: string }> };
    expect(doc.fileSets.find((f) => f.name === 'RTL_Sources')).toBeDefined();
  });

  it('maps xilinx_vhdlbehavioralsimulation_view_fileset to Simulation_Resources', () => {
    const { ipYamlText } = parseComponentXmlText(FILESETS_XML);
    const doc = parseYaml(ipYamlText) as { fileSets: Array<{ name: string }> };
    expect(doc.fileSets.find((f) => f.name === 'Simulation_Resources')).toBeDefined();
  });

  it('maps xilinx_xpgui_view_fileset to Integration', () => {
    const { ipYamlText } = parseComponentXmlText(FILESETS_XML);
    const doc = parseYaml(ipYamlText) as { fileSets: Array<{ name: string }> };
    expect(doc.fileSets.find((f) => f.name === 'Integration')).toBeDefined();
  });

  it('merges multiple synthesis filesets into one RTL_Sources and deduplicates', () => {
    const { ipYamlText } = parseComponentXmlText(FILESETS_XML);
    const doc = parseYaml(ipYamlText) as {
      fileSets: Array<{ name: string; files: Array<{ path: string }> }>;
    };
    const rtl = doc.fileSets.find((f) => f.name === 'RTL_Sources')!;
    // hdl/my_core.vhd appears in both synthesis filesets — only once in output
    const vhdlFiles = rtl.files.filter((f) => f.path === 'hdl/my_core.vhd');
    expect(vhdlFiles.length).toBe(1);
    // hdl/my_core_extra.v from the second synthesis fileset is included
    expect(rtl.files.find((f) => f.path === 'hdl/my_core_extra.v')).toBeDefined();
  });

  it('adds description to canonical filesets', () => {
    const { ipYamlText } = parseComponentXmlText(FILESETS_XML);
    const doc = parseYaml(ipYamlText) as {
      fileSets: Array<{ name: string; description?: string }>;
    };
    expect(doc.fileSets.find((f) => f.name === 'RTL_Sources')?.description).toBe('RTL Sources');
    expect(doc.fileSets.find((f) => f.name === 'Simulation_Resources')?.description).toBe(
      'Simulation Files'
    );
    expect(doc.fileSets.find((f) => f.name === 'Integration')?.description).toBe(
      'Integration Files'
    );
  });

  it('maps spirit fileType values to ip.yml types', () => {
    const { ipYamlText } = parseComponentXmlText(FILESETS_XML);
    const doc = parseYaml(ipYamlText) as {
      fileSets: Array<{ name: string; files: Array<{ path: string; type: string }> }>;
    };
    const rtl = doc.fileSets.find((f) => f.name === 'RTL_Sources')!;
    expect(rtl.files.find((f) => f.path === 'hdl/my_core.vhd')?.type).toBe('vhdl');
    expect(rtl.files.find((f) => f.path === 'constraints/my_core.xdc')?.type).toBe('xdc');
    expect(rtl.files.find((f) => f.path === 'hdl/my_core_extra.v')?.type).toBe('verilog');
  });

  it('preserves logicalName when present', () => {
    const { ipYamlText } = parseComponentXmlText(FILESETS_XML);
    const doc = parseYaml(ipYamlText) as {
      fileSets: Array<{ name: string; files: Array<{ path: string; logicalName?: string }> }>;
    };
    const rtl = doc.fileSets.find((f) => f.name === 'RTL_Sources')!;
    expect(rtl.files.find((f) => f.path === 'hdl/my_core.vhd')?.logicalName).toBe('work');
  });

  it('marks isIncludeFile when true', () => {
    const { ipYamlText } = parseComponentXmlText(FILESETS_XML);
    const doc = parseYaml(ipYamlText) as {
      fileSets: Array<{ name: string; files: Array<{ path: string; isIncludeFile?: boolean }> }>;
    };
    const sim = doc.fileSets.find((f) => f.name === 'Simulation_Resources')!;
    expect(sim.files[0].isIncludeFile).toBe(true);
  });

  it('skips _ref_view_fileset (subcore-owned files)', () => {
    const { ipYamlText } = parseComponentXmlText(FILESETS_XML);
    const doc = parseYaml(ipYamlText) as { fileSets: Array<{ name: string }> };
    const names = doc.fileSets.map((f) => f.name);
    expect(names.every((n) => !n.endsWith('_ref_view_fileset'))).toBe(true);
  });

  it('skips xilinx_productguide (skipped category)', () => {
    const { ipYamlText } = parseComponentXmlText(FILESETS_XML);
    const doc = parseYaml(ipYamlText) as { fileSets: Array<{ name: string }> };
    expect(doc.fileSets.find((f) => f.name.includes('productguide'))).toBeUndefined();
  });

  it('passes through non-Vivado fileset names unchanged', () => {
    const { ipYamlText } = parseComponentXmlText(FILESETS_XML);
    const doc = parseYaml(ipYamlText) as { fileSets: Array<{ name: string }> };
    expect(doc.fileSets.find((f) => f.name === 'custom_fileset')).toBeDefined();
  });

  it('skips empty fileSets', () => {
    const { ipYamlText } = parseComponentXmlText(FILESETS_XML);
    const doc = parseYaml(ipYamlText) as { fileSets: Array<{ name: string }> };
    expect(doc.fileSets.find((f) => f.name === 'empty_fileset')).toBeUndefined();
  });

  it('omits fileSets section when no filesets have files', () => {
    const { ipYamlText } = parseComponentXmlText(MINIMAL_XML);
    const doc = parseYaml(ipYamlText) as { fileSets?: unknown };
    expect(doc.fileSets).toBeUndefined();
  });
});

describe('fileSets VHDL version extraction', () => {
  function rtlFiles() {
    const { ipYamlText } = parseComponentXmlText(FILESETS_VHDL_VERSION_XML);
    const doc = parseYaml(ipYamlText) as {
      fileSets: Array<{
        name: string;
        files: Array<{ path: string; type: string; version?: string }>;
      }>;
    };
    return doc.fileSets.find((f) => f.name === 'RTL_Sources')!.files;
  }

  it('reads a Vivado-native userFileType-only vhdlSource-2008 marker (with CHECKSUM sibling)', () => {
    const file = rtlFiles().find((f) => f.path === 'hdl/vivado_2008.vhd');
    expect(file?.type).toBe('vhdl');
    expect(file?.version).toBe('2008');
  });

  it('reads a versioned fileType value (vhdlSource-93)', () => {
    const file = rtlFiles().find((f) => f.path === 'hdl/versioned_filetype_93.vhd');
    expect(file?.type).toBe('vhdl');
    expect(file?.version).toBe('93');
  });

  it('reads the legacy fileType vhdlSource + userFileType "VHDL 2008" spelling', () => {
    const file = rtlFiles().find((f) => f.path === 'hdl/legacy_2008.vhd');
    expect(file?.type).toBe('vhdl');
    expect(file?.version).toBe('2008');
  });

  it('leaves version unset for a plain vhdlSource file with no version marker', () => {
    const file = rtlFiles().find((f) => f.path === 'hdl/plain_93.vhd');
    expect(file?.type).toBe('vhdl');
    expect(file?.version).toBeUndefined();
  });
});

describe('subCoreRef parsing', () => {
  it('extracts subcores from fileSets using componentRef format', () => {
    const { ipYamlText } = parseComponentXmlText(SUBCORES_XML);
    const ip = parseYaml(ipYamlText) as { subcores?: string[] };
    expect(ip.subcores).toBeDefined();
    expect(ip.subcores).toHaveLength(2);
    expect(ip.subcores![0]).toBe('xilinx.com:ip:fifo_generator:13.2');
    expect(ip.subcores![1]).toBe('acme.com:user:my_block:2.0');
  });

  it('deduplicates subcores (synthesis + simulation filesets for same dep)', () => {
    const { ipYamlText } = parseComponentXmlText(SUBCORES_XML);
    const ip = parseYaml(ipYamlText) as { subcores?: string[] };
    expect(ip.subcores).toHaveLength(2); // not 4
  });

  it('extracts subcores from legacy coreExtensions vlnv format', () => {
    const { ipYamlText } = parseComponentXmlText(SUBCORES_LEGACY_XML);
    const ip = parseYaml(ipYamlText) as { subcores?: string[] };
    expect(ip.subcores).toBeDefined();
    expect(ip.subcores).toHaveLength(2);
    expect(ip.subcores![0]).toBe('xilinx.com:ip:fifo_generator:13.2');
    expect(ip.subcores![1]).toBe('acme.com:user:my_block:2.0');
  });

  it('returns no subcores for component without vendorExtensions', () => {
    const { ipYamlText } = parseComponentXmlText(MINIMAL_XML);
    const ip = parseYaml(ipYamlText) as { subcores?: unknown };
    expect(
      ip.subcores === null ||
        ip.subcores === undefined ||
        (Array.isArray(ip.subcores) && ip.subcores.length === 0)
    ).toBe(true);
  });
});

// ---------------------------------------------------------------------------
// Unknown bus type (Avalon Streaming) — VLNV round-trip
// ---------------------------------------------------------------------------
const AVALON_STREAMING_XML = `<?xml version="1.0" encoding="UTF-8"?>
<spirit:component xmlns:spirit="http://www.spiritconsortium.org/XMLSchema/SPIRIT/1685-2009">
  <spirit:vendor>altera.com</spirit:vendor>
  <spirit:library>ip</spirit:library>
  <spirit:name>my_st_core</spirit:name>
  <spirit:version>1.0</spirit:version>
  <spirit:busInterfaces>
    <spirit:busInterface>
      <spirit:name>st_source</spirit:name>
      <spirit:busType spirit:vendor="altera.com" spirit:library="interface" spirit:name="avalon_streaming" spirit:version="19.1"/>
      <spirit:master/>
      <spirit:portMaps>
        <spirit:portMap>
          <spirit:logicalPort><spirit:name>DATA</spirit:name></spirit:logicalPort>
          <spirit:physicalPort><spirit:name>st_data</spirit:name></spirit:physicalPort>
        </spirit:portMap>
      </spirit:portMaps>
    </spirit:busInterface>
  </spirit:busInterfaces>
  <spirit:model>
    <spirit:ports>
      <spirit:port>
        <spirit:name>st_data</spirit:name>
        <spirit:wire>
          <spirit:direction>out</spirit:direction>
          <spirit:vector>
            <spirit:left>7</spirit:left>
            <spirit:right>0</spirit:right>
          </spirit:vector>
        </spirit:wire>
      </spirit:port>
    </spirit:ports>
  </spirit:model>
</spirit:component>`;

describe('canonical Avalon Streaming alias import', () => {
  type BusIf = { name: string; type: string; busTypeVlnv?: Record<string, string> };

  it('does not retain redundant raw VLNV state', () => {
    const { ipYamlText } = parseComponentXmlText(AVALON_STREAMING_XML);
    const ip = parseYaml(ipYamlText) as { busInterfaces?: BusIf[] };
    const iface = ip.busInterfaces?.find((b) => b.name === 'st_source');
    expect(iface?.busTypeVlnv).toBeUndefined();
  });

  it('stores the canonical contract VLNV', () => {
    const { ipYamlText } = parseComponentXmlText(AVALON_STREAMING_XML);
    const ip = parseYaml(ipYamlText) as { busInterfaces?: BusIf[] };
    const iface = ip.busInterfaces?.find((b) => b.name === 'st_source');
    expect(iface?.type).toBe('ipcraft:busif:avalon_st:1.0');
  });

  it('uses the canonical port contract instead of raw port maps', () => {
    const { ipYamlText } = parseComponentXmlText(AVALON_STREAMING_XML);
    const ip = parseYaml(ipYamlText) as {
      busInterfaces?: Array<{
        name: string;
        rawPortMaps?: Array<{ logical: string; physical: string }>;
      }>;
    };
    const iface = ip.busInterfaces?.find((b) => b.name === 'st_source');
    expect(iface?.rawPortMaps).toBeUndefined();
  });
});

describe('Avalon-ST contract metadata', () => {
  const ip: IpCoreData = {
    vlnv: { vendor: 'acme', library: 'ip', name: 'stream_ip', version: '1.0' },
    busInterfaces: [
      {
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
      },
    ],
  };

  it('round-trips canonical identity, mode, widths, properties, and endianness', async () => {
    const xml = await generateComponentXml(ip, {});
    const parsed = parseYaml(parseComponentXmlText(xml).ipYamlText) as {
      busInterfaces: Array<Record<string, unknown>>;
    };

    expect(parsed.busInterfaces[0]).toEqual(
      expect.objectContaining({
        type: 'ipcraft:busif:avalon_st:1.0',
        mode: 'source',
        endianness: 'big',
        portWidthOverrides: { data: 5 },
        interfaceProperties: expect.objectContaining({
          dataBitsPerSymbol: 1,
          symbolsPerBeat: 5,
          readyLatency: 0,
        }),
      })
    );
  });

  it('rejects disagreement between standard and mirrored properties', async () => {
    const xml = (await generateComponentXml(ip, {})).replace(
      '<ipcraft:property name="symbolsPerBeat" value="5" />',
      '<ipcraft:property name="symbolsPerBeat" value="4" />'
    );

    expect(() => parseComponentXmlText(xml)).toThrow(
      /component\.xml busInterfaces\.stream\.symbolsPerBeat: standard value '5' conflicts/
    );
  });
});

describe('component.xml contract metadata versions', () => {
  const componentXml = (
    busType: { vendor: string; library: string; name: string; version: string },
    metadata: string
  ) => `<?xml version="1.0" encoding="UTF-8"?>
<spirit:component xmlns:spirit="http://www.spiritconsortium.org/XMLSchema/SPIRIT/1685-2009"
                  xmlns:ipcraft="urn:ipcraft:interface-contract:1">
  <spirit:vendor>acme</spirit:vendor>
  <spirit:library>ip</spirit:library>
  <spirit:name>metadata_import</spirit:name>
  <spirit:version>1.0</spirit:version>
  <spirit:busInterfaces>
    <spirit:busInterface>
      <spirit:name>stream</spirit:name>
      <spirit:busType spirit:vendor="${busType.vendor}" spirit:library="${busType.library}" spirit:name="${busType.name}" spirit:version="${busType.version}"/>
      <spirit:master/>
      ${metadata}
    </spirit:busInterface>
  </spirit:busInterfaces>
</spirit:component>`;

  it('keeps legacy contract-less metadata opaque during import', () => {
    const definitions: BusDefinitionFile = {
      LEGACY: {
        busType: { vendor: 'acme', library: 'busif', name: 'legacy', version: '1.0' },
        ports: [{ name: 'payload', width: 8, direction: 'out' }],
      },
    };
    const busLibrary = normalizeBusLibrary([
      { sourceFile: '/workspace/legacy.yml', sourceKind: 'workspace', definitions },
    ]);
    const xml = componentXml(
      definitions.LEGACY.busType,
      `<spirit:parameters>
        <spirit:parameter><spirit:name>firstSymbolInHighOrderBits</spirit:name><spirit:value>true</spirit:value></spirit:parameter>
      </spirit:parameters>
      <spirit:vendorExtensions>
        <ipcraft:interfaceContract version="1">
          <ipcraft:property name="endianness" value="big" />
        </ipcraft:interfaceContract>
      </spirit:vendorExtensions>`
    );
    const parsed = parseYaml(parseComponentXmlTextImpl(xml, { busLibrary }).ipYamlText) as {
      busInterfaces: Array<Record<string, unknown>>;
    };

    expect(busLibrary.definitions.LEGACY.version).toBeNull();
    expect(parsed.busInterfaces[0].endianness).toBeUndefined();
    expect(parsed.busInterfaces[0].interfaceProperties).toBeUndefined();
  });

  it('ignores an IPCraft mirror with an unsupported version', () => {
    const xml = componentXml(
      { vendor: 'altera.com', library: 'interface', name: 'avalon_streaming', version: '19.1' },
      `<spirit:vendorExtensions>
        <ipcraft:interfaceContract version="2">
          <ipcraft:property name="endianness" value="big" />
          <ipcraft:property name="symbolsPerBeat" value="4" />
        </ipcraft:interfaceContract>
      </spirit:vendorExtensions>`
    );
    const parsed = parseYaml(parseComponentXmlText(xml).ipYamlText) as {
      busInterfaces: Array<Record<string, unknown>>;
    };

    expect(parsed.busInterfaces[0].endianness).toBeUndefined();
    expect(parsed.busInterfaces[0].interfaceProperties).toBeUndefined();
  });

  it.each([
    [
      'standard parameter',
      `<spirit:parameters>
        <spirit:parameter><spirit:name>symbolsPerBeat</spirit:name><spirit:value>9007199254740993</spirit:value></spirit:parameter>
      </spirit:parameters>`,
      'parameters.symbolsPerBeat',
    ],
    [
      'IPCraft mirror',
      `<spirit:vendorExtensions>
        <ipcraft:interfaceContract version="1">
          <ipcraft:property name="symbolsPerBeat" value="9007199254740993" />
        </ipcraft:interfaceContract>
      </spirit:vendorExtensions>`,
      'mirror.symbolsPerBeat',
    ],
  ])('rejects an unsafe integer in a %s', (_source, metadata, location) => {
    const xml = componentXml(
      { vendor: 'altera.com', library: 'interface', name: 'avalon_streaming', version: '19.1' },
      metadata
    );

    expect(() => parseComponentXmlText(xml)).toThrow(
      `component.xml busInterfaces.stream.${location} has invalid integer value '9007199254740993'`
    );
  });
});

// ---------------------------------------------------------------------------
// portWidthOverrides extraction — round-trip fidelity
//
// When a canonical component.xml has port widths that differ from the bus
// definition defaults (e.g. AWADDR=16 instead of 32, TDATA=64 instead of 32),
// the parser must capture them as portWidthOverrides so the generator can
// reproduce those sizes faithfully on re-export.
// ---------------------------------------------------------------------------

const NARROW_ADDR_AXI_XML = `<?xml version="1.0" encoding="UTF-8"?>
<spirit:component xmlns:spirit="http://www.spiritconsortium.org/XMLSchema/SPIRIT/1685-2009">
  <spirit:vendor>user</spirit:vendor>
  <spirit:library>ip</spirit:library>
  <spirit:name>narrow_axi_ip</spirit:name>
  <spirit:version>1.0</spirit:version>
  <spirit:busInterfaces>
    <spirit:busInterface>
      <spirit:name>S_AXI</spirit:name>
      <spirit:busType spirit:vendor="xilinx.com" spirit:library="interface" spirit:name="aximm" spirit:version="1.0"/>
      <spirit:slave/>
      <spirit:portMaps>
        <spirit:portMap>
          <spirit:logicalPort><spirit:name>AWADDR</spirit:name></spirit:logicalPort>
          <spirit:physicalPort><spirit:name>s_axi_awaddr</spirit:name></spirit:physicalPort>
        </spirit:portMap>
        <spirit:portMap>
          <spirit:logicalPort><spirit:name>ARADDR</spirit:name></spirit:logicalPort>
          <spirit:physicalPort><spirit:name>s_axi_araddr</spirit:name></spirit:physicalPort>
        </spirit:portMap>
        <spirit:portMap>
          <spirit:logicalPort><spirit:name>WDATA</spirit:name></spirit:logicalPort>
          <spirit:physicalPort><spirit:name>s_axi_wdata</spirit:name></spirit:physicalPort>
        </spirit:portMap>
        <spirit:portMap>
          <spirit:logicalPort><spirit:name>RDATA</spirit:name></spirit:logicalPort>
          <spirit:physicalPort><spirit:name>s_axi_rdata</spirit:name></spirit:physicalPort>
        </spirit:portMap>
      </spirit:portMaps>
    </spirit:busInterface>
  </spirit:busInterfaces>
  <spirit:model>
    <spirit:ports>
      <spirit:port>
        <spirit:name>s_axi_awaddr</spirit:name>
        <spirit:wire>
          <spirit:direction>in</spirit:direction>
          <spirit:vector><spirit:left>15</spirit:left><spirit:right>0</spirit:right></spirit:vector>
        </spirit:wire>
      </spirit:port>
      <spirit:port>
        <spirit:name>s_axi_araddr</spirit:name>
        <spirit:wire>
          <spirit:direction>in</spirit:direction>
          <spirit:vector><spirit:left>15</spirit:left><spirit:right>0</spirit:right></spirit:vector>
        </spirit:wire>
      </spirit:port>
      <spirit:port>
        <spirit:name>s_axi_wdata</spirit:name>
        <spirit:wire>
          <spirit:direction>in</spirit:direction>
          <spirit:vector><spirit:left>31</spirit:left><spirit:right>0</spirit:right></spirit:vector>
        </spirit:wire>
      </spirit:port>
      <spirit:port>
        <spirit:name>s_axi_rdata</spirit:name>
        <spirit:wire>
          <spirit:direction>out</spirit:direction>
          <spirit:vector><spirit:left>31</spirit:left><spirit:right>0</spirit:right></spirit:vector>
        </spirit:wire>
      </spirit:port>
    </spirit:ports>
  </spirit:model>
</spirit:component>`;

const WIDE_TDATA_AXIS_XML = `<?xml version="1.0" encoding="UTF-8"?>
<spirit:component xmlns:spirit="http://www.spiritconsortium.org/XMLSchema/SPIRIT/1685-2009">
  <spirit:vendor>user</spirit:vendor>
  <spirit:library>ip</spirit:library>
  <spirit:name>wide_axis_ip</spirit:name>
  <spirit:version>1.0</spirit:version>
  <spirit:busInterfaces>
    <spirit:busInterface>
      <spirit:name>S_AXIS</spirit:name>
      <spirit:busType spirit:vendor="xilinx.com" spirit:library="interface" spirit:name="axis" spirit:version="1.0"/>
      <spirit:slave/>
      <spirit:portMaps>
        <spirit:portMap>
          <spirit:logicalPort><spirit:name>TDATA</spirit:name></spirit:logicalPort>
          <spirit:physicalPort><spirit:name>s_axis_tdata</spirit:name></spirit:physicalPort>
        </spirit:portMap>
        <spirit:portMap>
          <spirit:logicalPort><spirit:name>TVALID</spirit:name></spirit:logicalPort>
          <spirit:physicalPort><spirit:name>s_axis_tvalid</spirit:name></spirit:physicalPort>
        </spirit:portMap>
        <spirit:portMap>
          <spirit:logicalPort><spirit:name>TREADY</spirit:name></spirit:logicalPort>
          <spirit:physicalPort><spirit:name>s_axis_tready</spirit:name></spirit:physicalPort>
        </spirit:portMap>
        <spirit:portMap>
          <spirit:logicalPort><spirit:name>TLAST</spirit:name></spirit:logicalPort>
          <spirit:physicalPort><spirit:name>s_axis_tlast</spirit:name></spirit:physicalPort>
        </spirit:portMap>
      </spirit:portMaps>
    </spirit:busInterface>
  </spirit:busInterfaces>
  <spirit:model>
    <spirit:ports>
      <spirit:port>
        <spirit:name>s_axis_tdata</spirit:name>
        <spirit:wire>
          <spirit:direction>in</spirit:direction>
          <spirit:vector><spirit:left>63</spirit:left><spirit:right>0</spirit:right></spirit:vector>
        </spirit:wire>
      </spirit:port>
      <spirit:port>
        <spirit:name>s_axis_tvalid</spirit:name>
        <spirit:wire><spirit:direction>in</spirit:direction></spirit:wire>
      </spirit:port>
      <spirit:port>
        <spirit:name>s_axis_tready</spirit:name>
        <spirit:wire><spirit:direction>out</spirit:direction></spirit:wire>
      </spirit:port>
      <spirit:port>
        <spirit:name>s_axis_tlast</spirit:name>
        <spirit:wire><spirit:direction>in</spirit:direction></spirit:wire>
      </spirit:port>
    </spirit:ports>
  </spirit:model>
</spirit:component>`;

describe('portWidthOverrides extraction', () => {
  type BusIf = {
    name: string;
    portWidthOverrides?: Record<string, number>;
    useOptionalPorts?: string[];
  };

  it('emits portWidthOverrides for AXI address ports narrower than the bus-definition default', () => {
    const { ipYamlText } = parseComponentXmlText(NARROW_ADDR_AXI_XML);
    const ip = parseYaml(ipYamlText) as { busInterfaces?: BusIf[] };
    const iface = ip.busInterfaces?.find((b) => b.name === 'S_AXI');
    expect(iface).toBeDefined();
    expect(iface!.portWidthOverrides).toBeDefined();
    expect(iface!.portWidthOverrides!['AWADDR']).toBe(16);
    expect(iface!.portWidthOverrides!['ARADDR']).toBe(16);
  });

  it('omits portWidthOverrides for ports that match bus-definition defaults', () => {
    const { ipYamlText } = parseComponentXmlText(NARROW_ADDR_AXI_XML);
    const ip = parseYaml(ipYamlText) as { busInterfaces?: BusIf[] };
    const iface = ip.busInterfaces?.find((b) => b.name === 'S_AXI');
    expect(iface!.portWidthOverrides!['WDATA']).toBeUndefined();
    expect(iface!.portWidthOverrides!['RDATA']).toBeUndefined();
  });

  it('emits portWidthOverrides for AXI-Stream TDATA wider than bus-definition default', () => {
    const { ipYamlText } = parseComponentXmlText(WIDE_TDATA_AXIS_XML);
    const ip = parseYaml(ipYamlText) as { busInterfaces?: BusIf[] };
    const iface = ip.busInterfaces?.find((b) => b.name === 'S_AXIS');
    expect(iface).toBeDefined();
    expect(iface!.portWidthOverrides).toBeDefined();
    expect(iface!.portWidthOverrides!['TDATA']).toBe(64);
  });

  it('emits useOptionalPorts with bus-definition case (uppercase) for TLAST', () => {
    const { ipYamlText } = parseComponentXmlText(WIDE_TDATA_AXIS_XML);
    const ip = parseYaml(ipYamlText) as { busInterfaces?: BusIf[] };
    const iface = ip.busInterfaces?.find((b) => b.name === 'S_AXIS');
    expect(iface?.useOptionalPorts).toContain('TLAST');
    expect(iface?.useOptionalPorts).not.toContain('tlast');
  });

  it.each([
    ['slave', ['AWPROT']],
    ['master', undefined],
  ])('lists AWPROT of an AXI4-Lite %s as %p in useOptionalPorts', (mode, expected) => {
    const xml = NARROW_ADDR_AXI_XML.replace('<spirit:slave/>', `<spirit:${mode}/>`).replace(
      '<spirit:portMaps>',
      `<spirit:portMaps>
        <spirit:portMap>
          <spirit:logicalPort><spirit:name>AWPROT</spirit:name></spirit:logicalPort>
          <spirit:physicalPort><spirit:name>s_axi_awprot</spirit:name></spirit:physicalPort>
        </spirit:portMap>`
    );
    const ip = parseYaml(parseComponentXmlText(xml).ipYamlText) as {
      busInterfaces?: Array<BusIf & { mode: string }>;
    };
    expect(ip.busInterfaces?.[0].mode).toBe(mode);
    expect(ip.busInterfaces?.[0].useOptionalPorts).toEqual(expected);
  });

  it('omits portWidthOverrides entirely when all widths match bus-definition defaults', () => {
    const { ipYamlText } = parseComponentXmlText(AXIS_XML);
    const ip = parseYaml(ipYamlText) as { busInterfaces?: BusIf[] };
    const iface = ip.busInterfaces?.find((b) => b.name === 'S_AXIS');
    expect(iface?.portWidthOverrides).toBeUndefined();
  });
});

describe('XML prolog normalization', () => {
  const BODY = `<spirit:component xmlns:spirit="http://www.spiritconsortium.org/XMLSchema/SPIRIT/1685-2009">
  <spirit:vendor>xilinx.com</spirit:vendor>
  <spirit:library>ip</spirit:library>
  <spirit:name>axi_prolog</spirit:name>
  <spirit:version>1.0</spirit:version>
</spirit:component>`;

  it('parses a declaration preceded by a license comment (Vivado/AMD style)', () => {
    const xml = `<!--\n  Copyright (C) 2023, AMD. SPDX-License-Identifier: MIT\n-->\n<?xml version="1.0" encoding="UTF-8"?>\n${BODY}`;
    const result = parseComponentXmlText(xml);
    expect(result.componentName).toBe('axi_prolog');
  });

  it('parses a declaration preceded by leading whitespace', () => {
    const xml = `\n  <?xml version="1.0" encoding="UTF-8"?>\n${BODY}`;
    const result = parseComponentXmlText(xml);
    expect(result.componentName).toBe('axi_prolog');
  });

  it('parses a document carrying a UTF-8 byte-order mark', () => {
    const xml = `﻿<?xml version="1.0" encoding="UTF-8"?>\n${BODY}`;
    const result = parseComponentXmlText(xml);
    expect(result.componentName).toBe('axi_prolog');
  });

  it('still parses a normal declaration at offset 0', () => {
    const xml = `<?xml version="1.0" encoding="UTF-8"?>\n${BODY}`;
    const result = parseComponentXmlText(xml);
    expect(result.componentName).toBe('axi_prolog');
  });
});

describe('unknown bus type import validates against the ip core schema', () => {
  const UNKNOWN_BUS_XML = `<?xml version="1.0" encoding="UTF-8"?>
<spirit:component xmlns:spirit="http://www.spiritconsortium.org/XMLSchema/SPIRIT/1685-2009">
  <spirit:vendor>acme.com</spirit:vendor>
  <spirit:library>ip</spirit:library>
  <spirit:name>custom_bus_ip</spirit:name>
  <spirit:version>1.0</spirit:version>
  <spirit:busInterfaces>
    <spirit:busInterface>
      <spirit:name>CUSTOM</spirit:name>
      <spirit:busType spirit:vendor="acme.com" spirit:library="interface" spirit:name="widget" spirit:version="2.1"/>
      <spirit:slave/>
      <spirit:portMaps>
        <spirit:portMap>
          <spirit:logicalPort><spirit:name>data</spirit:name></spirit:logicalPort>
          <spirit:physicalPort><spirit:name>custom_data</spirit:name></spirit:physicalPort>
        </spirit:portMap>
      </spirit:portMaps>
    </spirit:busInterface>
  </spirit:busInterfaces>
  <spirit:model><spirit:ports>
    <spirit:port>
      <spirit:name>custom_data</spirit:name>
      <spirit:wire><spirit:direction>in</spirit:direction><spirit:vector><spirit:left>7</spirit:left><spirit:right>0</spirit:right></spirit:vector></spirit:wire>
    </spirit:port>
  </spirit:ports></spirit:model>
</spirit:component>`;

  it('emits busTypeVlnv and rawPortMaps that pass the strict schema', () => {
    const { ipYamlText } = parseComponentXmlText(UNKNOWN_BUS_XML);
    const doc = parseYaml(ipYamlText) as { busInterfaces: Array<Record<string, unknown>> };
    expect(doc.busInterfaces[0].busTypeVlnv).toEqual({
      vendor: 'acme.com',
      library: 'interface',
      name: 'widget',
      version: '2.1',
    });
    expect(doc.busInterfaces[0].rawPortMaps).toBeDefined();

    const schemaPath = path.resolve(
      __dirname,
      '../../../../ipcraft-spec/schemas/ip_core.schema.json'
    );
    const result = new YamlValidator().validateAgainstSchema(doc, schemaPath);
    expect(result).toEqual({ valid: true });
  });
});
