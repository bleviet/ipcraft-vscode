/** @jest-environment node */
/**
 * `interfaceProperties` of an Avalon-MM interface set the number of reads and writes on the way in
 * `_hw.tcl`. Without them the file is as before: 1 read with `readdatavalid`, 0 without, and no line
 * for writes. Bug F of docs/superpowers/specs/2026-12-29-systemverilog-hardware-results.md.
 */
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import * as yaml from 'js-yaml';
import { runCliGenerate } from '../../../cli/generate';
import { parseHwTclContent } from '../../../parser/HwTclParser';
import { BusLibraryService } from '../../../services/BusLibraryService';
import { devResourceRoots } from '../../../services/ResourceRoots';
import { Logger } from '../../../utils/Logger';
import { builtinBusLibrary } from '../../helpers/busLibrary';

jest.mock('../../../utils/Logger', () => ({ Logger: jest.fn() }));
jest.mock('../../../services/BusLibraryService', () => ({ BusLibraryService: jest.fn() }));

const roots = devResourceRoots(path.resolve(__dirname, '../../../..'));

let dir: string;
beforeEach(() => {
  const emptySources = { sources: [], diagnostics: [] };
  (Logger as unknown as jest.Mock).mockImplementation(() => ({
    info: jest.fn(),
    error: jest.fn(),
    warn: jest.fn(),
    debug: jest.fn(),
  }));
  (BusLibraryService as jest.Mock).mockImplementation(() => ({
    loadDefaultSources: jest.fn().mockResolvedValue(emptySources),
    loadFromDirectories: jest.fn().mockResolvedValue(emptySources),
    normalizeSources: jest.fn(() => builtinBusLibrary()),
    clearCache: jest.fn(),
  }));
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ipcraft-avalon-pending-'));
});
afterEach(() => {
  fs.rmSync(dir, { recursive: true, force: true });
});

interface Interface {
  mode?: 'master' | 'slave';
  readdatavalid?: boolean;
  /** The YAML of `interfaceProperties` */
  properties?: string;
}

function coreYaml({ mode = 'master', readdatavalid = true, properties }: Interface): string {
  const ports = ['address', 'read', 'readdata', 'write', 'writedata', 'waitrequest'];
  return `apiVersion: "1.4"
vlnv: { vendor: ipcraft, library: test, name: dut, version: 1.0.0 }
clocks: [{ name: clk, direction: in }]
resets: [{ name: rst, direction: in, polarity: activeHigh, associatedClock: clk }]
parameters: [{ name: DEPTH, value: 16, dataType: integer }]
busInterfaces:
  - name: mem
    type: ipcraft:busif:avalon_mm:1.0
    mode: ${mode}
    physicalPrefix: mem_
    associatedClock: clk
    associatedReset: rst
    useOptionalPorts: [${[...ports, ...(readdatavalid ? ['readdatavalid'] : [])].join(', ')}]
${properties === undefined ? '' : `    interfaceProperties: ${properties}\n`}`;
}

function generate(ipYaml: string) {
  const ipYamlPath = path.join(dir, 'dut.ip.yml');
  fs.writeFileSync(ipYamlPath, ipYaml);
  return runCliGenerate(
    { ipYamlPath, targets: ['quartus'], hdlLanguage: 'vhdl', scaffoldPack: 'builtin-ipcraft' },
    roots
  );
}

async function hwTcl(ipYaml: string): Promise<string> {
  const result = await generate(ipYaml);
  expect(result.error).toBeUndefined();
  return fs.readFileSync(path.join(dir, 'altera', 'dut_hw.tcl'), 'utf8');
}

/** Name and value of each line that sets a number of transactions, in and out of `elaborate`. */
const pendingLines = (tcl: string) =>
  [...tcl.matchAll(/^( *)set_interface_property mem maximumPending(\w+)Transactions (.*)$/gm)].map(
    ([, indent, kind, value]) => `${indent ? 'elaborate: ' : ''}${kind} ${value}`
  );

describe('Avalon-MM: reads and writes on the way', () => {
  it.each<[string, Interface, string[]]>([
    ['master', {}, ['Read 1']],
    ['master without readdatavalid', { readdatavalid: false }, ['Read 0']],
    ['slave', { mode: 'slave' }, ['Read 1']],
    ['slave without readdatavalid', { mode: 'slave', readdatavalid: false }, ['Read 0']],
  ])('guard: a %s without the properties stays as it is', async (_name, iface, expected) => {
    const tcl = await hwTcl(coreYaml(iface));
    expect(pendingLines(tcl)).toEqual(expected);
    expect(tcl).toMatch(/maximumPendingReadTransactions \d\n# Ports\n/);
  });

  it.each<[string, Interface, string[]]>([
    ['reads of a master', { properties: '{ maximumPendingReadTransactions: 32 }' }, ['Read 32']],
    [
      'reads of a slave',
      { mode: 'slave', properties: '{ maximumPendingReadTransactions: 4 }' },
      ['Read 4'],
    ],
    [
      'only writes: the reads keep their default',
      { properties: '{ maximumPendingWriteTransactions: 8 }' },
      ['Write 8', 'Read 1'],
    ],
    [
      'zero, which is not the same as unset',
      { properties: '{ maximumPendingReadTransactions: 0, maximumPendingWriteTransactions: 0 }' },
      ['Write 0', 'Read 0'],
    ],
    [
      'parameters: the default value, and the parameter in elaborate',
      {
        properties:
          '{ maximumPendingReadTransactions: DEPTH, maximumPendingWriteTransactions: DEPTH * 2 }',
      },
      [
        'Write 32',
        'Read 16',
        'elaborate: Read [get_parameter_value DEPTH]',
        'elaborate: Write [expr [get_parameter_value DEPTH]*2]',
      ],
    ],
  ])('writes %s', async (_name, iface, expected) => {
    const tcl = await hwTcl(coreYaml(iface));
    expect(pendingLines(tcl)).toEqual(expected);
    expect(tcl.includes('set_module_property ELABORATION_CALLBACK elaborate')).toBe(
      expected.some((line) => line.startsWith('elaborate'))
    );
  });

  it.each([
    ['a negative value', 'maximumPendingReadTransactions: -1', /greater than or equal to 0/],
    ['an unknown property', 'maximumPendingReads: 4', /Unknown interface property.*Valid.*Pending/],
  ])('rejects %s', async (_name, property, message) => {
    const result = await generate(coreYaml({ properties: `{ ${property} }` }));
    expect(result.success).toBe(false);
    expect(result.error).toMatch(message);
  });

  it('keeps the values from _hw.tcl to .ip.yml and back', async () => {
    const properties = '{ maximumPendingReadTransactions: 32, maximumPendingWriteTransactions: 8 }';
    const tcl = await hwTcl(coreYaml({ properties }));
    const imported = parseHwTclContent(tcl, path.join(dir, 'altera', 'dut_hw.tcl'), {
      busLibrary: builtinBusLibrary(),
    });
    expect(imported.warnings).toEqual([]);
    const ipCore = yaml.load(imported.yamlText) as {
      busInterfaces: Array<Record<string, unknown>>;
    };
    expect(ipCore.busInterfaces[0].interfaceProperties).toEqual(yaml.load(properties));
    expect(pendingLines(await hwTcl(imported.yamlText))).toEqual(['Write 8', 'Read 32']);
  });
});
