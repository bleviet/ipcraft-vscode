/** @jest-environment node */
// Bugs found with the real cores of cvsoc-ipcraft. Each `describe` is one bug of
// docs/superpowers/specs/2026-12-29-generator-bugs-from-cvsoc.md.
// Tests marked "guard" pass before the fix, too: they protect what must not change.
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import * as vscode from 'vscode';
import { runCliGenerate, type CliGenerateResult } from '../../../cli/generate';
import { runCliVerify } from '../../../cli/verify';
import { IpCoreScaffolder } from '../../../generator/IpCoreScaffolder';
import { TemplateLoader } from '../../../generator/TemplateLoader';
import { BusLibraryService } from '../../../services/BusLibraryService';
import { devResourceRoots } from '../../../services/ResourceRoots';
import { Logger } from '../../../utils/Logger';
import { builtinBusLibrary } from '../../helpers/busLibrary';

jest.mock('../../../utils/Logger', () => ({ Logger: jest.fn() }));
jest.mock('../../../services/BusLibraryService', () => ({ BusLibraryService: jest.fn() }));

type Lang = 'vhdl' | 'systemverilog';
const LANGS: Lang[] = ['vhdl', 'systemverilog'];
const EXT = { vhdl: 'vhd', systemverilog: 'sv' } as const;
const roots = devResourceRoots(path.resolve(__dirname, '../../../..'));

let workspace: string;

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
  workspace = fs.mkdtempSync(path.join(os.tmpdir(), 'ipcraft-regressions-'));
});

afterEach(() => {
  fs.rmSync(workspace, { recursive: true, force: true });
});

interface CoreOptions {
  name?: string;
  clock?: string;
  ports?: string;
  parameters?: string;
  interfaces?: string;
  /** One read-write register with one field. Adds an Avalon-MM slave. */
  register?: { name: string; field: string; offset?: number };
  scaffoldPack?: string;
}

const SLAVE = `
  - name: csr
    type: ipcraft:busif:avalon_mm:1.0
    mode: slave
    physicalPrefix: avs_
    associatedClock: CLOCK
    associatedReset: rst
    memoryMapRef: CSR
    useOptionalPorts: [address, read, write, byteenable, writedata, readdata]`;

const MASTER = `
  - name: mem
    type: ipcraft:busif:avalon_mm:1.0
    mode: master
    physicalPrefix: avm_
    associatedClock: clk
    associatedReset: rst
    useOptionalPorts: [address, read, readdata, waitrequest]`;

/** Writes the YAML of a core to <workspace>/ip/<name>/ and returns the path of its .ip.yml. */
function writeCore(options: CoreOptions): string {
  const { name = 'dut', clock = 'clk', register } = options;
  const dir = path.join(workspace, 'ip', name);
  fs.mkdirSync(dir, { recursive: true });
  const interfaces = (options.interfaces ?? '') + (register ? SLAVE.replace('CLOCK', clock) : '');
  const lines = [
    'apiVersion: "1.4"',
    `vlnv: { vendor: acme, library: demo, name: ${name}, version: 1.0.0 }`,
    options.scaffoldPack ? `scaffold_pack: ${options.scaffoldPack}` : '',
    `clocks: [{ name: ${clock}, direction: in }]`,
    `resets: [{ name: rst, direction: in, polarity: activeHigh, associatedClock: ${clock} }]`,
    options.ports ? `ports: [${options.ports}]` : '',
    options.parameters ? `parameters: [${options.parameters}]` : '',
    interfaces ? `busInterfaces:${interfaces}` : '',
    register ? 'memoryMaps: { import: csr.mm.yml }' : '',
  ];
  if (register) {
    fs.writeFileSync(
      path.join(dir, 'csr.mm.yml'),
      `- name: CSR
  addressBlocks:
    - name: CSR
      baseAddress: 0
      usage: register
      access: read-write
      defaultRegWidth: 32
      registers:
        - name: ${register.name}
          offset: ${register.offset ?? 0}
          access: read-write
          fields:
            - { name: ${register.field}, bits: "[0:0]", access: read-write, resetValue: 0 }
`
    );
  }
  const file = path.join(dir, `${name}.ip.yml`);
  fs.writeFileSync(file, lines.filter(Boolean).join('\n') + '\n');
  return file;
}

function outDir(ipYamlPath: string): string {
  return path.join(path.dirname(ipYamlPath), 'out');
}

function generate(
  ipYamlPath: string,
  hdlLanguage: Lang,
  scaffoldPack: string | undefined = 'builtin-ipcraft'
): Promise<CliGenerateResult> {
  return runCliGenerate(
    { ipYamlPath, outDir: outDir(ipYamlPath), targets: ['quartus'], hdlLanguage, scaffoldPack },
    roots
  );
}

async function generated(options: CoreOptions, lang: Lang, file: string): Promise<string> {
  const ipYamlPath = writeCore(options);
  const result = await generate(ipYamlPath, lang);
  expect(result.error).toBeUndefined();
  return fs.readFileSync(path.join(outDir(ipYamlPath), file), 'utf8');
}

/** The names of the members of all records (VHDL) or structs (SystemVerilog) of a package. */
function memberNames(source: string, lang: Lang): string[] {
  const block =
    lang === 'vhdl'
      ? /\brecord\b([\s\S]*?)\bend record\b/gi
      : /\bstruct packed \{([\s\S]*?)\n\s*\}/g;
  const member = lang === 'vhdl' ? /^\s*(\w+)\s*:/gm : /^\s*\w+(?:\s*\[[^\]]*\])*\s+(\w+)\s*;/gm;
  return [...source.matchAll(block)].flatMap((b) =>
    [...b[1].matchAll(member)].map((m) => m[1].toLowerCase())
  );
}

describe('bug 1: reserved words as names of fields and registers', () => {
  // Words of one language and of both, as in image_enhance, cam_frame_writer and hdmi_preview.
  it.each<[Lang, string]>([
    ['systemverilog', 'INPUT'],
    ['systemverilog', 'INT'],
    ['systemverilog', 'OR'],
    ['vhdl', 'SIGNAL'],
    ['vhdl', 'OR'],
  ])('%s: a field named %s gets a valid name', async (lang, field) => {
    const register = { name: 'CTRL', field };
    const pkg = await generated({ register }, lang, `rtl/dut_pkg.${EXT[lang]}`);
    const names = memberNames(pkg, lang);
    expect(names).toContain('ctrl');
    expect(names).not.toContain(field.toLowerCase());
  });

  it.each<[Lang, string]>([
    ['vhdl', 'SELECT'],
    ['systemverilog', 'LOGIC'],
  ])('%s: a register named %s gets a valid name', async (lang, name) => {
    const register = { name, field: 'EN' };
    const pkg = await generated({ register }, lang, `rtl/dut_pkg.${EXT[lang]}`);
    const names = memberNames(pkg, lang);
    expect(names).toContain('en');
    expect(names).not.toContain(name.toLowerCase());
  });

  it.each<[Lang, string]>([
    ['vhdl', 'INPUT'],
    ['systemverilog', 'SIGNAL'],
  ])(
    'guard: %s keeps a field named %s, reserved only in the other language',
    async (lang, field) => {
      const register = { name: 'CTRL', field };
      const pkg = await generated({ register }, lang, `rtl/dut_pkg.${EXT[lang]}`);
      expect(memberNames(pkg, lang)).toContain(field.toLowerCase());
    }
  );
});

describe('bug 1: reserved words in the interface of the core', () => {
  it.each<[Lang, string, string, CoreOptions]>([
    ['vhdl', 'port', 'signal', { ports: '{ name: signal, direction: in, width: 1 }' }],
    ['systemverilog', 'port', 'input', { ports: '{ name: input, direction: in, width: 1 }' }],
    ['vhdl', 'clock', 'wait', { clock: 'wait' }],
    ['systemverilog', 'clock', 'wait', { clock: 'wait' }],
    [
      'vhdl',
      'parameter',
      'BUFFER',
      { parameters: '{ name: BUFFER, dataType: integer, value: 4 }' },
    ],
    ['vhdl', 'core', 'register', { name: 'register' }],
  ])('%s: a %s named %s is an error that names it', async (lang, _kind, word, options) => {
    const result = await generate(writeCore(options), lang);
    expect(result.success).toBe(false);
    expect(result.error).toMatch(new RegExp(`\\b${word}\\b`, 'i'));
    expect(result.error).toMatch(/reserved/i);
  });

  it('a port of a conduit without a prefix is an error, too', async () => {
    const interfaces = `
  - name: tx
    type: ipcraft:busif:conduit:1.0
    mode: conduit
    conduitPorts:
      - { name: signal, direction: out, width: 1 }`;
    const result = await generate(writeCore({ interfaces }), 'vhdl');
    expect(result.error).toMatch(/port 'signal' is a reserved word/);
  });

  it('guard: packaging without HDL files is not checked', async () => {
    const scaffolder = new IpCoreScaffolder(
      new Logger('test'),
      new TemplateLoader(new Logger('test'), roots.templatesDir),
      roots
    );
    const ipYamlPath = writeCore({ ports: '{ name: signal, direction: in, width: 1 }' });
    const options = { targets: ['quartus'], includeVhdl: false, dryRun: true };
    const result = await scaffolder.generateAll(ipYamlPath, outDir(ipYamlPath), options);
    expect(result.error).toBeUndefined();
    expect(Object.keys(result.generatedContents ?? {})).toContain('altera/dut_hw.tcl');
  });

  it('guard: a port reserved only in the other language is accepted', async () => {
    const ports = '{ name: input, direction: in, width: 1 }';
    const result = await generate(writeCore({ ports }), 'vhdl');
    expect(result.success).toBe(true);
  });
});

describe('bug 2: address units of Platform Designer', () => {
  it.each(LANGS)('%s: a master with byte addresses has SYMBOLS', async (lang) => {
    const tcl = await generated({ interfaces: MASTER }, lang, 'altera/dut_hw.tcl');
    expect(tcl).toContain('set_interface_property mem addressUnits SYMBOLS\n');
  });

  it('a slave with byte addresses has SYMBOLS', async () => {
    const register = { name: 'CTRL', field: 'EN' };
    const tcl = await generated({ register }, 'vhdl', 'altera/dut_hw.tcl');
    expect(tcl).toContain('set_interface_property csr addressUnits SYMBOLS\n');
  });

  it('a master with an address narrower than the register map has SYMBOLS', async () => {
    const register = { name: 'CTRL', field: 'EN', offset: 4092 };
    const interfaces = `${MASTER}\n    portWidthOverrides: { address: 10 }`;
    const tcl = await generated({ register, interfaces }, 'vhdl', 'altera/dut_hw.tcl');
    expect(tcl).toContain('set_interface_property mem addressUnits SYMBOLS\n');
  });
});

describe('bug 3: conduit signals named like a clock or reset', () => {
  const conduit = `
  - name: tx
    type: ipcraft:busif:conduit:1.0
    mode: conduit
    physicalPrefix: tx_
    conduitPorts:
      - { name: clk, direction: out, width: 1 }
      - { name: reset, direction: out, width: 1 }
      - { name: data, direction: out, width: 8 }`;

  it.each(LANGS)('%s: all signals are in the HDL and in _hw.tcl', async (lang) => {
    const top = await generated({ interfaces: conduit }, lang, `rtl/dut.${EXT[lang]}`);
    const tcl = await generated({ interfaces: conduit }, lang, 'altera/dut_hw.tcl');
    for (const signal of ['clk', 'reset', 'data']) {
      expect(top).toMatch(new RegExp(`\\btx_${signal}\\b`));
      expect(tcl).toMatch(new RegExp(`^add_interface_port tx tx_${signal} ${signal} Output`, 'm'));
    }
  });

  it('a signal with the name of the clock of the core is an error', async () => {
    const interfaces = conduit.replace('    physicalPrefix: tx_\n', '');
    const result = await generate(writeCore({ interfaces }), 'vhdl');
    expect(result.error).toContain("clock 'clk' and port 'clk' have the same name");
  });

  it('guard: names are not checked for a hand-written top level, which is never overwritten', async () => {
    // Like reset_generator of cvsoc-ipcraft, whose output has the name of the default reset.
    const ipYamlPath = writeCore({ ports: '{ name: rst, direction: out, width: 1 }' });
    expect((await generate(ipYamlPath, 'vhdl')).error).toContain("reset 'rst' and port 'rst'");

    const top = path.join(outDir(ipYamlPath), 'rtl', 'dut.vhd');
    fs.mkdirSync(path.dirname(top), { recursive: true });
    fs.writeFileSync(top, '-- hand-written\n');
    fs.appendFileSync(
      ipYamlPath,
      'fileSets: [{ name: RTL, files: [{ path: rtl/dut.vhd, type: vhdl, managed: false }] }]\n'
    );
    expect((await generate(ipYamlPath, 'vhdl')).error).toBeUndefined();
    expect(fs.readFileSync(top, 'utf8')).toBe('-- hand-written\n');
  });

  it('guard: the clock of a standard interface is not a port of the interface', async () => {
    const tcl = await generated({ interfaces: MASTER }, 'vhdl', 'altera/dut_hw.tcl');
    expect(tcl).not.toMatch(/^add_interface_port mem \S+ (clk|reset) /m);
  });
});

/** A pack in the folder where VS Code finds the packs of the workspace `root`. */
function writeWorkspacePack(name: string, files: string, root = workspace): string {
  const dir = path.join(root, '.vscode', 'ipcraft', 'packs', name);
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(
    path.join(dir, 'scaffold.yml'),
    `name: "${name}"\napiVersion: "^1.0"\ndescription: test\nfullGeneration: true\nfiles:\n${files}`
  );
  return dir;
}

const VHDL_ONLY = `  - source: "top.vhdl.j2"
    target: "rtl/{{ name }}.vhd"
    condition: "not is_systemverilog"
`;

describe('bug 4: packs of the workspace on the command line', () => {
  it('generate and verify find the pack that the .ip.yml names', async () => {
    writeWorkspacePack('team', VHDL_ONLY);
    const ipYamlPath = writeCore({ scaffoldPack: 'team' });
    const args = { ipYamlPath, targets: ['quartus'], hdlLanguage: 'vhdl' as const };
    const out = outDir(ipYamlPath);

    const result = await runCliGenerate({ ...args, outDir: out }, roots);
    expect(result.error).toBeUndefined();
    expect(result.files).toContain('rtl/dut.vhd');

    const check = await runCliVerify({ ...args, generatedDir: out }, roots);
    expect(check.error).toBeUndefined();
    expect(check.staleFiles).toEqual([]);
  });

  it('--pack finds a pack of the workspace by name', async () => {
    writeWorkspacePack('team', VHDL_ONLY);
    const result = await generate(writeCore({}), 'vhdl', 'team');
    expect(result.error).toBeUndefined();
    expect(result.files).toContain('rtl/dut.vhd');
  });

  it('the nearest pack wins, and a pack only in a farther folder is found', async () => {
    writeWorkspacePack('team', VHDL_ONLY);
    writeWorkspacePack('far', VHDL_ONLY);
    const nearRoot = path.join(workspace, 'ip');
    writeWorkspacePack('team', VHDL_ONLY.replace('rtl/', 'near/'), nearRoot);
    const ipYamlPath = writeCore({});
    expect((await generate(ipYamlPath, 'vhdl', 'team')).files).toContain('near/dut.vhd');
    expect((await generate(ipYamlPath, 'vhdl', 'far')).files).toContain('rtl/dut.vhd');
  });

  it('the error for an unknown pack names the searched folders', async () => {
    writeWorkspacePack('team', VHDL_ONLY);
    const result = await generate(writeCore({}), 'vhdl', 'unknown');
    expect(result.error).toContain(path.join(workspace, '.vscode/ipcraft/packs/unknown'));
    expect(result.error).toContain(path.join(roots.builtinPacksDir, 'unknown'));
  });

  it('guard: with a VS Code workspace folder only its packs are used', async () => {
    writeWorkspacePack('team', VHDL_ONLY);
    const folder = path.join(workspace, 'ip');
    const mock = vscode.workspace as { workspaceFolders?: unknown };
    mock.workspaceFolders = [{ uri: { fsPath: folder } }];
    try {
      const result = await generate(writeCore({}), 'vhdl', 'team');
      expect(result.error).toContain("Scaffold pack 'team' not found");
      expect(result.error).toContain(path.join(folder, '.vscode/ipcraft/packs/team'));
    } finally {
      mock.workspaceFolders = undefined;
    }
  });

  it('guard: --pack with a path still works', async () => {
    const pack = writeWorkspacePack('team', VHDL_ONLY);
    const result = await generate(writeCore({}), 'vhdl', pack);
    expect(result.error).toBeUndefined();
    expect(result.files).toContain('rtl/dut.vhd');
  });
});

describe('bug 5: a pack without HDL for the selected language', () => {
  it('gives a warning that names the pack and the language', async () => {
    const pack = writeWorkspacePack('team', VHDL_ONLY);
    const result = await generate(writeCore({}), 'systemverilog', pack);
    expect(result.success).toBe(true);
    const warnings = (result.warnings ?? []).join('\n');
    expect(warnings).toMatch(/\bteam\b/);
    expect(warnings).toMatch(/systemverilog/i);
    expect(warnings).toContain('requirements.hdlLanguages');
  });

  it('guard: no such warning if the pack has HDL for the language', async () => {
    const pack = writeWorkspacePack('team', VHDL_ONLY);
    const result = await generate(writeCore({}), 'vhdl', pack);
    expect((result.warnings ?? []).join('\n')).not.toContain('requirements.hdlLanguages');
  });

  it('verify gives the warning, too', async () => {
    writeWorkspacePack('team', VHDL_ONLY);
    const ipYamlPath = writeCore({ scaffoldPack: 'team' });
    const generatedDir = path.dirname(ipYamlPath);
    const check = await runCliVerify(
      { ipYamlPath, generatedDir, targets: [], hdlLanguage: 'systemverilog' },
      roots
    );
    expect((check.warnings ?? []).join('\n')).toContain('requirements.hdlLanguages');
  });

  it('a testbench of the pack in the selected language is not HDL of the core', async () => {
    const testbench = VHDL_ONLY.replace('rtl/{{ name }}.vhd', 'tb/{{ name }}_tb.sv');
    const pack = writeWorkspacePack('team', VHDL_ONLY + testbench);
    const result = await generate(writeCore({}), 'systemverilog', pack);
    expect((result.warnings ?? []).join('\n')).toContain('requirements.hdlLanguages');
  });

  const rule = (target: string, condition = 'true') =>
    `  - source: "top.vhdl.j2"\n    target: "${target}"\n    condition: "${condition}"\n`;

  it.each([
    ['has no HDL at all', rule('docs/{{ name }}.md')],
    [
      'takes the extension from the language',
      rule("rtl/{{ name }}.{{ 'sv' if is_systemverilog else 'vhd' }}"),
    ],
    [
      'has HDL for the language that this core does not need',
      VHDL_ONLY + rule('rtl/{{ name }}_regs.sv', 'has_memory_mapped_slave'),
    ],
    [
      'has a target that cannot be rendered in a rule that is not used',
      VHDL_ONLY + rule('rtl/{{ name | unknown_filter }}.sv', 'has_memory_mapped_slave'),
    ],
  ])('guard: no warning if the pack %s', async (_case, files) => {
    const pack = writeWorkspacePack('team', files);
    const result = await generate(writeCore({}), 'systemverilog', pack);
    expect(result.error).toBeUndefined();
    expect(result.warnings).toEqual([]);
  });

  it('guard: no warning if the only HDL file belongs to the user (managed: false)', async () => {
    const pack = writeWorkspacePack('team', VHDL_ONLY);
    const ipYamlPath = writeCore({});
    fs.appendFileSync(
      ipYamlPath,
      'fileSets: [{ name: RTL, files: [{ path: rtl/dut.vhd, type: vhdl, managed: false }] }]\n'
    );
    const result = await generate(ipYamlPath, 'vhdl', pack);
    expect(result.files).not.toContain('rtl/dut.vhd');
    expect(result.warnings).toEqual([]);
  });

  it('guard: no warning if the run does not generate HDL', async () => {
    const pack = writeWorkspacePack('team', VHDL_ONLY);
    const logger = new Logger('test');
    const scaffolder = new IpCoreScaffolder(
      logger,
      new TemplateLoader(logger, roots.templatesDir),
      roots
    );
    const ipYamlPath = writeCore({});
    const result = await scaffolder.generateAll(ipYamlPath, outDir(ipYamlPath), {
      scaffoldPack: pack,
      hdlLanguage: 'systemverilog',
      includeVhdl: false,
      targets: ['quartus'],
    });
    expect(result.error).toBeUndefined();
    expect(result.warnings).toEqual([]);
  });

  it.each(
    fs
      .readdirSync(roots.builtinPacksDir)
      .flatMap((pack) =>
        LANGS.flatMap((lang) =>
          [true, false].map((slave): [string, Lang, boolean] => [pack, lang, slave])
        )
      )
  )('guard: no warning for %s, %s, with a slave: %s', async (pack, lang, slave) => {
    const register = slave ? { name: 'CTRL', field: 'ENABLE' } : undefined;
    const result = await generate(writeCore({ register }), lang, pack);
    expect(result.error).toBeUndefined();
    expect((result.warnings ?? []).join('\n')).not.toContain('requirements.hdlLanguages');
  });
});

describe('audit of bugs 1 and 3: only names that the generated HDL declares are checked', () => {
  const conduit = (signal: string) => `
  - name: tx
    type: ipcraft:busif:conduit:1.0
    mode: conduit
    physicalPrefix: ""
    conduitPorts:
      - { name: ${signal}, direction: out, width: 1 }
      - { name: data, direction: out, width: 8 }`;
  const register = { name: 'CTRL', field: 'EN' };

  it.each(LANGS.flatMap((lang) => ['clk', 'rst'].map((name): [Lang, string] => [lang, name])))(
    '%s: a signal named %s, which the generated core uses itself, is an error',
    async (lang, name) => {
      const ipYamlPath = writeCore({ clock: 'sys_clk', register, interfaces: conduit(name) });
      const yaml = fs.readFileSync(ipYamlPath, 'utf8');
      fs.writeFileSync(
        ipYamlPath,
        yaml
          .replace('{ name: rst,', '{ name: sys_rst,')
          .replace('associatedReset: rst', 'associatedReset: sys_rst')
      );
      const result = await generate(ipYamlPath, lang);
      expect(result.error).toContain(`port '${name}' is declared twice`);
      expect(result.error).toContain(`rtl/dut_core.${EXT[lang]}`);
      expect(result.error).toContain('prefix or another name');
      expect(result.error).not.toContain('have the same name');
    }
  );

  it('a template of the pack that changes the names of the ports is accepted', async () => {
    const pack = writeWorkspacePack(
      'house',
      '  - { source: top.j2, target: "rtl/{{ name }}.vhd" }\n'
    );
    fs.writeFileSync(
      path.join(pack, 'top.j2'),
      'entity {{ name }} is port (\n{% for p in user_ports %}\n' +
        '  i_{{ p.name }} : in std_logic{{ ";" if not loop.last }}\n{% endfor %}\n);\nend;\n'
    );
    const ports = '{ name: signal, direction: in, width: 1 }';
    const result = await generate(writeCore({ ports }), 'vhdl', pack);
    expect(result.error).toBeUndefined();
    expect(result.files).toContain('rtl/dut.vhd');
  });

  it.each(LANGS)('%s: only the names of files that are generated count', async (lang) => {
    const ext = EXT[lang];
    const ipYamlPath = writeCore({ register, ports: '{ name: rst, direction: out, width: 1 }' });
    const yaml = fs.readFileSync(ipYamlPath, 'utf8');
    const files = ['dut', 'dut_core'].map(
      (unit) => `{ path: rtl/${unit}.${ext}, type: ${lang}, managed: false }`
    );
    fs.writeFileSync(
      ipYamlPath,
      yaml.replace(/^resets:.*\n/m, '').replace(/^ *associatedReset:.*\n/m, '') +
        `fileSets: [{ name: RTL, files: [${files.join(', ')}] }]\n`
    );
    for (const unit of ['dut', 'dut_core']) {
      const file = path.join(outDir(ipYamlPath), 'rtl', `${unit}.${ext}`);
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.writeFileSync(file, 'hand-written\n');
    }
    const result = await generate(ipYamlPath, lang);
    expect(result.error).toBeUndefined();
    expect(result.files).toContain(`rtl/dut_regs.${ext}`);
  });

  it('a port with the name of the reset that a core without a reset gets is an error', async () => {
    const ipYamlPath = writeCore({ ports: '{ name: rst, direction: out, width: 1 }' });
    const yaml = fs.readFileSync(ipYamlPath, 'utf8');
    fs.writeFileSync(ipYamlPath, yaml.replace(/^resets:.*\n/m, ''));
    const result = await generate(ipYamlPath, 'vhdl');
    expect(result.error).toContain("port 'rst' is declared twice");
    expect(result.error).not.toContain("reset 'rst'");
  });

  // The struct of a register has all its fields, whatever their access is.
  it.each(['read-write', 'read-only'])(
    'fields INPUT and INPUT_REG (%s) in one register are an error, in two registers they are not',
    async (access) => {
      const second = `{ name: INPUT_REG, bits: "[1:1]", access: ${access}, resetValue: 0 }`;
      const generateWith = (yaml: string) => {
        const ipYamlPath = writeCore({ register: { name: 'CTRL', field: 'INPUT' } });
        fs.appendFileSync(path.join(path.dirname(ipYamlPath), 'csr.mm.yml'), yaml);
        return generate(ipYamlPath, 'systemverilog');
      };
      const { error } = await generateWith(`            - ${second}\n`);
      expect(error).toContain("struct 'ctrl_t' has the member 'input_reg' twice");
      expect(error).toContain('suffix _reg');
      const other = await generateWith(
        `        - { name: OTHER, offset: 4, fields: [${second}] }\n`
      );
      expect(other.error).toBeUndefined();
    }
  );
});

describe('bug 6: SystemVerilog fields named like a method, which Quartus rejects', () => {
  /** A core like image_enhance: registers METER_X and METER_Y with the fields FIRST and LAST. */
  const meterCore = (secondField = 'LAST') => {
    const ipYamlPath = writeCore({ register: { name: 'METER_X', field: 'FIRST' } });
    const field = (name: string, bits: string) =>
      `{ name: ${name}, bits: "${bits}", access: read-write, resetValue: 0 }`;
    fs.appendFileSync(
      path.join(path.dirname(ipYamlPath), 'csr.mm.yml'),
      `            - ${field(secondField, '[16:16]')}
        - { name: METER_Y, offset: 4, fields: [${field('FIRST', '[11:0]')}, ${field('LAST', '[27:16]')}] }
        - { name: NEXT, offset: 8, fields: [${field('EN', '[0:0]')}] }
`
    );
    return ipYamlPath;
  };

  it('all files use the name with the suffix, and a register keeps its name', async () => {
    const ipYamlPath = meterCore();
    expect((await generate(ipYamlPath, 'systemverilog')).error).toBeUndefined();
    const rtl = path.join(outDir(ipYamlPath), 'rtl');
    const pkg = fs.readFileSync(path.join(rtl, 'dut_pkg.sv'), 'utf8');
    const names = memberNames(pkg, 'systemverilog');
    expect(names.filter((name) => name === 'first_reg')).toHaveLength(2);
    expect(names.filter((name) => name === 'last_reg')).toHaveLength(2);
    expect(names).toContain('next');
    for (const file of fs.readdirSync(rtl)) {
      expect(fs.readFileSync(path.join(rtl, file), 'utf8')).not.toMatch(/\.(first|last)\b/);
    }
  });

  it('guard: VHDL keeps the names', async () => {
    const ipYamlPath = meterCore();
    expect((await generate(ipYamlPath, 'vhdl')).error).toBeUndefined();
    const pkg = fs.readFileSync(path.join(outDir(ipYamlPath), 'rtl', 'dut_pkg.vhd'), 'utf8');
    expect(memberNames(pkg, 'vhdl')).toEqual(expect.arrayContaining(['first', 'last']));
    expect(pkg).not.toMatch(/\b(first|last)_reg\b/i);
  });

  it('a field that already has the name with the suffix is an error in SystemVerilog only', async () => {
    const { error } = await generate(meterCore('FIRST_REG'), 'systemverilog');
    expect(error).toContain("struct 'meter_x_t' has the member 'first_reg' twice");
    expect(error).not.toContain('reserved');
    expect((await generate(meterCore('FIRST_REG'), 'vhdl')).error).toBeUndefined();
  });
});

describe('AXI signals that a master must have and a slave can omit', () => {
  const axi = (protocol: string, mode: string, extra = '') => `
  - name: axi
    type: ipcraft:busif:${protocol}:1.0
    mode: ${mode}
    physicalPrefix: axi_
    associatedClock: clk
    associatedReset: rst${extra}`;
  /** The declarations of these signals in the top level, without the separator at the end. */
  const declarations = (hdl: string) =>
    [...hdl.matchAll(/^\s*((?:axi_|(?:in|out)put\b.*\baxi_)(?:awprot|arprot|wlast)\b.*?)[;,]?$/gm)]
      .map(([, line]) => line.replace(/\s+/g, ' ').trim())
      .filter((line) => / : |put /.test(line));
  const generateAxi = async (interfaces: string, lang: Lang) => {
    const ipYamlPath = writeCore({ interfaces });
    const result = await generate(ipYamlPath, lang);
    expect(result.error).toBeUndefined();
    const read = (file: string) => fs.readFileSync(path.join(outDir(ipYamlPath), file), 'utf8');
    return {
      ports: declarations(read(`rtl/dut.${EXT[lang]}`)),
      hwTcl: read('altera/dut_hw.tcl'),
      warnings: result.warnings ?? [],
    };
  };
  const PROT = {
    vhdl: [
      'axi_awprot : out std_logic_vector(2 downto 0)',
      'axi_arprot : out std_logic_vector(2 downto 0)',
    ],
    systemverilog: ['output logic [2:0] axi_awprot', 'output logic [2:0] axi_arprot'],
  };
  const WLAST = { vhdl: 'axi_wlast : out std_logic', systemverilog: 'output logic axi_wlast' };

  it.each(LANGS)('are outputs of an AXI4-Lite master in %s', async (lang) => {
    const { ports, hwTcl, warnings } = await generateAxi(axi('axi4_lite', 'master'), lang);
    expect(ports).toEqual(PROT[lang]);
    expect(hwTcl).toMatch(/axi_awprot awprot Output 3/);
    expect(warnings).toEqual([]);
  });

  it.each(LANGS)('are outputs of an AXI4 master in %s, with WLAST', async (lang) => {
    const { ports, hwTcl, warnings } = await generateAxi(axi('axi4_full', 'master'), lang);
    expect(ports).toEqual([PROT[lang][0], WLAST[lang], PROT[lang][1]]);
    expect(hwTcl).toMatch(/axi_wlast wlast Output 1/);
    expect(warnings).toEqual([]);
  });

  it.each(LANGS)('are not ports of an AXI4-Lite slave in %s (guard)', async (lang) => {
    const { ports, hwTcl } = await generateAxi(axi('axi4_lite', 'slave'), lang);
    expect(ports).toEqual([]);
    expect(hwTcl).not.toMatch(/prot/);
  });

  it('are left out of a master that lists them in absentPorts, without a warning', async () => {
    const { ports, warnings } = await generateAxi(
      axi('axi4_full', 'master', '\n    absentPorts: [AWPROT, WLAST, ARPROT]'),
      'vhdl'
    );
    expect(ports).toEqual([]);
    expect(warnings).toEqual([]);
  });

  it('do not change when a master already lists them in useOptionalPorts', async () => {
    const listed = '\n    useOptionalPorts: [AWPROT, WLAST, ARPROT]';
    expect(await generateAxi(axi('axi4_full', 'master', listed), 'vhdl')).toEqual(
      await generateAxi(axi('axi4_full', 'master'), 'vhdl')
    );
  });
});

describe('AXI4-Lite in older versions of Platform Designer, which need AWPROT and ARPROT', () => {
  const axi = (optionalPorts = '') => `
  - name: s_axi
    type: ipcraft:busif:axi4_lite:1.0
    mode: slave
    physicalPrefix: s_axi_
    associatedClock: clk
    associatedReset: rst${optionalPorts}`;
  const withPorts = axi('\n    useOptionalPorts: [AWPROT, ARPROT]');
  const warningsFor = async (interfaces: string, targets: string[]) => {
    const ipYamlPath = writeCore({ interfaces });
    const result = await runCliGenerate(
      {
        ipYamlPath,
        outDir: outDir(ipYamlPath),
        targets,
        hdlLanguage: 'vhdl',
        scaffoldPack: 'builtin-ipcraft',
      },
      roots
    );
    expect(result.error).toBeUndefined();
    return result.warnings ?? [];
  };

  it('warns with the line to add, and is silent when the line is there', async () => {
    expect(await warningsFor(axi(), ['quartus'])).toEqual([
      expect.stringContaining('s_axi: useOptionalPorts: [AWPROT, ARPROT]'),
    ]);
    expect(await warningsFor(withPorts, ['quartus'])).toEqual([]);
  });

  it('is silent without the Quartus target', async () => {
    expect(await warningsFor(axi(), ['vivado'])).toEqual([]);
  });
});
