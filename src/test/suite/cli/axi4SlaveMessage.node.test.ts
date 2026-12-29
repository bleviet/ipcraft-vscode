/**
 * IPCraft has no register wrapper for AXI4 (only for AXI4-Lite and Avalon-MM). It must say so, and
 * not `template not found: bus_axi4.sv.j2`. Bug B of
 * docs/superpowers/specs/2026-12-29-systemverilog-hardware-results.md. If IPCraft gets such a
 * wrapper, this test can go.
 */
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { runCliGenerate } from '../../../cli/generate';
import { BusLibraryService } from '../../../services/BusLibraryService';
import type { HdlLanguage } from '../../../generator/types';
import { devResourceRoots } from '../../../services/ResourceRoots';
import { Logger } from '../../../utils/Logger';
import { builtinBusLibrary } from '../../helpers/busLibrary';

jest.mock('../../../utils/Logger', () => ({ Logger: jest.fn() }));
jest.mock('../../../services/BusLibraryService', () => ({ BusLibraryService: jest.fn() }));

const roots = devResourceRoots(path.resolve(__dirname, '../../../..'));

describe('a register interface with AXI4', () => {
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
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ipcraft-axi4-slave-'));
  });
  afterEach(() => {
    fs.rmSync(dir, { recursive: true, force: true });
  });

  function writeCore(): string {
    fs.writeFileSync(
      path.join(dir, 'csr.mm.yml'),
      `- name: CSR
  addressBlocks:
    - name: CSR
      baseAddress: 0
      usage: register
      defaultRegWidth: 32
      registers:
        - { name: R0, offset: 0, access: read-write, fields: [{ name: V, bits: "[31:0]", access: read-write }] }
`
    );
    const ipYamlPath = path.join(dir, 'axi4_slave.ip.yml');
    fs.writeFileSync(
      ipYamlPath,
      `apiVersion: "1.4"
vlnv: { vendor: ipcraft, library: test, name: axi4_slave, version: 1.0.0 }
clocks: [{ name: clk, direction: in }]
resets: [{ name: rst_n, direction: in, polarity: activeLow, associatedClock: clk }]
busInterfaces:
  - name: csr
    type: ipcraft:busif:axi4_full:1.0
    mode: slave
    physicalPrefix: s_axi_
    associatedClock: clk
    associatedReset: rst_n
    memoryMapRef: CSR
memoryMaps: { import: csr.mm.yml }
`
    );
    return ipYamlPath;
  }

  /** A pack in the workspace with these files next to its manifest. */
  function writePack(rules: string, templates: Record<string, string> = {}): void {
    const packDir = path.join(dir, '.vscode', 'ipcraft', 'packs', 'team');
    fs.mkdirSync(packDir, { recursive: true });
    fs.writeFileSync(
      path.join(packDir, 'scaffold.yml'),
      `name: team\nfullGeneration: true\nfiles:\n${rules}`
    );
    for (const [name, content] of Object.entries(templates)) {
      fs.writeFileSync(path.join(packDir, name), content);
    }
  }

  const generate = (ipYamlPath: string, language: HdlLanguage, scaffoldPack: string) =>
    runCliGenerate({ ipYamlPath, targets: [], hdlLanguage: language, scaffoldPack }, roots);

  it.each([
    ['vhdl', 'bus_axi4.vhdl.j2'],
    ['systemverilog', 'bus_axi4.sv.j2'],
  ] as const)('names the bus that %s lacks', async (language, template) => {
    const result = await generate(writeCore(), language, 'builtin-ipcraft');
    expect(result.success).toBe(false);
    expect(result.error).not.toMatch(/template not found/);
    expect(result.error).toMatch(/csr/);
    expect(result.error).toMatch(/AXI4/i);
    expect(result.error).toMatch(/AXI4-Lite/i);
    // The other way out: a pack with this template.
    expect(result.error).toContain(template);
    expect(fs.existsSync(path.join(dir, 'rtl'))).toBe(false);
  });

  const BUS_RULE = `  - source: "bus_{{ bus_type }}.sv.j2"
    target: "rtl/{{ name }}_{{ bus_type }}.sv"
`;

  it('guard: a pack with its own AXI4 wrapper works', async () => {
    writePack(BUS_RULE, {
      'bus_axi4.sv.j2': 'module {{ entity_name }}_axi4 (input logic clk);\nendmodule\n',
    });
    const result = await generate(writeCore(), 'systemverilog', 'team');
    expect(result.error).toBeUndefined();
    expect(fs.readFileSync(path.join(dir, 'rtl', 'axi4_slave_axi4.sv'), 'utf8')).toContain(
      'module axi4_slave_axi4 (input logic clk);'
    );
  });

  it('guard: another missing template keeps its error', async () => {
    writePack('  - { source: "notes.md.j2", target: "notes.md" }\n');
    const result = await generate(writeCore(), 'systemverilog', 'team');
    expect(result.success).toBe(false);
    expect(result.error).toBe('template not found: notes.md.j2');
  });
});
