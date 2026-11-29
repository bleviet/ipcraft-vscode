import { parseArgs, usageText } from '../../../cli/argv';
import { DEFAULT_QUARTUS_DEVICE, DEFAULT_VIVADO_PART } from '../../../cli/generate';

describe('ipcraft CLI argv parsing', () => {
  it('shows help with no args', () => {
    expect(parseArgs([])).toEqual({ kind: 'help' });
  });

  it('shows help with -h / --help', () => {
    expect(parseArgs(['-h'])).toEqual({ kind: 'help' });
    expect(parseArgs(['generate', '--help'])).toEqual({ kind: 'help' });
  });

  it('errors on an unknown command', () => {
    const result = parseArgs(['frobnicate']);
    expect(result.kind).toBe('error');
  });

  it('errors when the .ip.yml positional argument is missing', () => {
    const result = parseArgs(['generate', '--target', 'quartus']);
    expect(result.kind).toBe('error');
  });

  it('parses a full generate invocation matching the README example', () => {
    const result = parseArgs([
      'generate',
      'path/to.ip.yml',
      '--target',
      'quartus',
      '--lang',
      'systemverilog',
      '--out',
      'gen/',
    ]);
    expect(result).toEqual({
      kind: 'generate',
      args: {
        ipYamlPath: 'path/to.ip.yml',
        outDir: 'gen/',
        targets: ['quartus'],
        hdlLanguage: 'systemverilog',
        scaffoldPack: undefined,
        quartusDevice: undefined,
        targetPart: undefined,
      },
    });
  });

  it('defaults hdlLanguage to vhdl and targets to empty when omitted', () => {
    const result = parseArgs(['generate', 'a.ip.yml']);
    expect(result.kind).toBe('generate');
    if (result.kind === 'generate') {
      expect(result.args.hdlLanguage).toBe('vhdl');
      expect(result.args.targets).toEqual([]);
      expect(result.args.outDir).toBeUndefined();
    }
  });

  it('splits a comma-separated --target list', () => {
    const result = parseArgs(['generate', 'a.ip.yml', '--target', 'quartus,vivado']);
    expect(result.kind).toBe('generate');
    if (result.kind === 'generate') {
      expect(result.args.targets).toEqual(['quartus', 'vivado']);
    }
  });

  it('parses --pack, --quartus-device and --vivado-part', () => {
    const result = parseArgs([
      'generate',
      'a.ip.yml',
      '--pack',
      'builtin-minimal',
      '--quartus-device',
      '10M50DAF484C7G',
      '--vivado-part',
      'xc7a35tcpg236-1',
    ]);
    expect(result.kind).toBe('generate');
    if (result.kind === 'generate') {
      expect(result.args.scaffoldPack).toBe('builtin-minimal');
      expect(result.args.quartusDevice).toBe('10M50DAF484C7G');
      expect(result.args.targetPart).toBe('xc7a35tcpg236-1');
    }
  });

  it('rejects an invalid --lang value', () => {
    const result = parseArgs(['generate', 'a.ip.yml', '--lang', 'rust']);
    expect(result.kind).toBe('error');
  });

  it('parses --indent-style and --indent-size', () => {
    const result = parseArgs([
      'generate',
      'a.ip.yml',
      '--indent-style',
      'tab',
      '--indent-size',
      '4',
    ]);
    expect(result.kind).toBe('generate');
    if (result.kind === 'generate') {
      expect(result.args.indentStyle).toBe('tab');
      expect(result.args.indentSize).toBe(4);
    }
  });

  it('leaves indentStyle/indentSize undefined when omitted', () => {
    const result = parseArgs(['generate', 'a.ip.yml']);
    expect(result.kind).toBe('generate');
    if (result.kind === 'generate') {
      expect(result.args.indentStyle).toBeUndefined();
      expect(result.args.indentSize).toBeUndefined();
    }
  });

  it('parses --register-array-style', () => {
    for (const style of ['flat', 'indexed'] as const) {
      const result = parseArgs(['generate', 'a.ip.yml', '--register-array-style', style]);
      expect(result.kind).toBe('generate');
      if (result.kind === 'generate') {
        expect(result.args.registerArrayStyle).toBe(style);
      }
    }
  });

  it('leaves registerArrayStyle undefined when --register-array-style is omitted', () => {
    const result = parseArgs(['generate', 'a.ip.yml']);
    expect(result.kind).toBe('generate');
    if (result.kind === 'generate') {
      expect(result.args.registerArrayStyle).toBeUndefined();
    }
  });

  it('rejects an invalid --register-array-style value', () => {
    const result = parseArgs(['generate', 'a.ip.yml', '--register-array-style', 'nested']);
    expect(result).toEqual({
      kind: 'error',
      message: "Invalid --register-array-style 'nested': expected 'flat' or 'indexed'",
    });
  });

  it('rejects an invalid --indent-style value', () => {
    const result = parseArgs(['generate', 'a.ip.yml', '--indent-style', 'tabs']);
    expect(result.kind).toBe('error');
  });

  it('rejects a non-positive --indent-size value', () => {
    expect(parseArgs(['generate', 'a.ip.yml', '--indent-size', '0']).kind).toBe('error');
    expect(parseArgs(['generate', 'a.ip.yml', '--indent-size', 'nope']).kind).toBe('error');
  });

  it('parses --register-set-policy and leaves it undefined when omitted', () => {
    for (const policy of ['adopt', 'overwrite']) {
      const result = parseArgs(['generate', 'a.ip.yml', '--register-set-policy', policy]);
      expect(result.kind === 'generate' && result.args.registerSetPolicy).toBe(policy);
    }
    const omitted = parseArgs(['generate', 'a.ip.yml']);
    expect(omitted.kind === 'generate' && omitted.args.registerSetPolicy).toBeUndefined();
  });

  it('rejects an invalid or missing --register-set-policy value', () => {
    expect(parseArgs(['generate', 'a.ip.yml', '--register-set-policy', 'merge']).kind).toBe(
      'error'
    );
    expect(parseArgs(['generate', 'a.ip.yml', '--register-set-policy']).kind).toBe('error');
  });

  it('rejects --register-set-policy for verify, which never writes', () => {
    expect(parseArgs(['verify', 'a.ip.yml', 'gen', '--register-set-policy', 'adopt']).kind).toBe(
      'error'
    );
  });

  it('documents --register-array-style in the help text', () => {
    expect(usageText()).toContain('--register-array-style <flat|indexed>');
  });

  it('documents --register-set-policy in the help text', () => {
    expect(usageText()).toContain('--register-set-policy');
  });

  it('rejects an unknown option', () => {
    const result = parseArgs(['generate', 'a.ip.yml', '--bogus']);
    expect(result.kind).toBe('error');
  });

  it('exposes the documented defaults in the usage text', () => {
    expect(DEFAULT_QUARTUS_DEVICE).toBe('5CSEBA6U23I7');
    expect(DEFAULT_VIVADO_PART).toBe('xc7z020clg484-1');
  });

  describe('verify command', () => {
    it('parses a verify invocation with both positionals and shared options', () => {
      const result = parseArgs([
        'verify',
        'path/to.ip.yml',
        'gen/',
        '--target',
        'quartus',
        '--lang',
        'systemverilog',
      ]);
      expect(result).toEqual({
        kind: 'verify',
        args: {
          ipYamlPath: 'path/to.ip.yml',
          generatedDir: 'gen/',
          targets: ['quartus'],
          hdlLanguage: 'systemverilog',
          scaffoldPack: undefined,
          quartusDevice: undefined,
          targetPart: undefined,
          outDir: undefined,
        },
      });
    });

    it('errors when the <generated-dir> positional is missing', () => {
      const result = parseArgs(['verify', 'a.ip.yml']);
      expect(result.kind).toBe('error');
    });

    it('errors when both positionals are missing', () => {
      const result = parseArgs(['verify']);
      expect(result.kind).toBe('error');
    });
  });

  describe('migrate', () => {
    it('parses multiple paths and --check', () => {
      expect(parseArgs(['migrate', 'a.ip.yml', 'b.ip.yml'])).toEqual({
        kind: 'migrate',
        args: { paths: ['a.ip.yml', 'b.ip.yml'], check: false },
      });
      expect(parseArgs(['migrate', '--check', 'a.ip.yml'])).toEqual({
        kind: 'migrate',
        args: { paths: ['a.ip.yml'], check: true },
      });
    });

    it('errors when no path is given', () => {
      expect(parseArgs(['migrate', '--check']).kind).toBe('error');
    });

    it('rejects generate/verify options', () => {
      expect(parseArgs(['migrate', 'a.ip.yml', '--target', 'quartus']).kind).toBe('error');
      expect(parseArgs(['migrate', 'a.ip.yml', '--out', 'gen']).kind).toBe('error');
    });

    it('rejects --check for generate and verify', () => {
      expect(parseArgs(['generate', 'a.ip.yml', '--check']).kind).toBe('error');
      expect(parseArgs(['verify', 'a.ip.yml', 'gen', '--check']).kind).toBe('error');
    });
  });
  describe('render', () => {
    it('parses a minimal invocation with the defaults', () => {
      expect(parseArgs(['render', 'bd/system.tcl', '--out', 'img/system.svg'])).toEqual({
        kind: 'render',
        args: {
          inputPath: 'bd/system.tcl',
          out: 'img/system.svg',
          level: '/',
          expand: [],
          select: [],
          highlight: [],
          clocks: false,
          theme: 'light',
          grid: true,
          legend: true,
          background: 'editor',
          scale: 2,
          quality: 90,
        },
      });
    });

    it('accepts an .ip.yml with the options that apply to it', () => {
      expect(
        parseArgs(['render', 'core.ip.yml', '--out', 'core.svg', '--theme', 'dark', '--no-grid'])
      ).toEqual({
        kind: 'render',
        args: expect.objectContaining({ inputPath: 'core.ip.yml', theme: 'dark', grid: false }),
      });
    });

    it.each([['--level', '/dsp'], ['--expand', '/dsp'], ['--no-legend']])(
      'rejects %s for an .ip.yml',
      (...option) => {
        const parsed = parseArgs(['render', 'core.ip.yml', '--out', 'core.svg', ...option]);
        expect(parsed.kind).toBe('error');
        expect(parsed).toEqual({
          kind: 'error',
          message: `Option '${option[0]}' is only for system designs, not for an .ip.yml`,
        });
      }
    );

    it('parses every option, with repeatable or comma-separated --expand', () => {
      expect(
        parseArgs([
          'render',
          'a.qsys',
          '--out',
          'a.svg',
          '--level',
          '/dsp',
          '--expand',
          '/dsp/a,/dsp/b',
          '--expand',
          '/dsp/c',
          '--theme',
          'dark',
          '--no-grid',
          '--no-legend',
          '--background',
          'transparent',
        ])
      ).toEqual({
        kind: 'render',
        args: {
          inputPath: 'a.qsys',
          out: 'a.svg',
          level: '/dsp',
          expand: ['/dsp/a', '/dsp/b', '/dsp/c'],
          select: [],
          highlight: [],
          clocks: false,
          theme: 'dark',
          grid: false,
          legend: false,
          background: 'transparent',
          scale: 2,
          quality: 90,
        },
      });
    });

    it('picks PNG and JPG by extension and parses --scale and --quality', () => {
      expect(parseArgs(['render', 'a.tcl', '--out', 'a.PNG', '--scale', '3'])).toEqual({
        kind: 'render',
        args: expect.objectContaining({ out: 'a.PNG', scale: 3 }),
      });
      expect(parseArgs(['render', 'a.tcl', '--out', 'a.jpeg', '--quality', '75'])).toEqual({
        kind: 'render',
        args: expect.objectContaining({ out: 'a.jpeg', quality: 75 }),
      });
    });

    it.each([
      [['render', '--out', 'a.svg'], 'Missing required argument'],
      [['render', 'a.tcl'], "Missing required option: '--out"],
      [['render', 'a.tcl', 'b.tcl', '--out', 'a.svg'], 'Unexpected argument'],
      [['render', 'a.tcl', '--out', 'a.svg', '--scale', '2'], '--scale applies to PNG and JPG'],
      [['render', 'a.tcl', '--out', 'a.png', '--scale', '0'], 'Invalid --scale'],
      [['render', 'a.tcl', '--out', 'a.png', '--scale', '5'], 'Invalid --scale'],
      [['render', 'a.tcl', '--out', 'a.png', '--scale', '1.5'], 'Invalid --scale'],
      [['render', 'a.tcl', '--out', 'a.png', '--quality', '80'], '--quality applies to JPG'],
      [['render', 'a.tcl', '--out', 'a.svg', '--quality', '80'], '--quality applies to JPG'],
      [['render', 'a.tcl', '--out', 'a.jpg', '--quality', '101'], 'Invalid --quality'],
      [['render', 'a.tcl', '--out', 'a.jpg', '--quality'], 'Missing value for --quality'],
      [
        ['render', 'a.tcl', '--out', 'a.jpg', '--background', 'transparent'],
        'JPG cannot be transparent; use .png or --background editor',
      ],
      [['render', 'a.tcl', '--out', 'a.svg', '--theme', 'blue'], 'Invalid --theme'],
      [['render', 'a.tcl', '--out', 'a.svg', '--theme'], 'Missing value for --theme'],
      [
        ['render', 'a.tcl', '--out', 'a.svg', '--expand', '--no-grid'],
        'Missing value for --expand',
      ],
      [['render', 'a.tcl', '--level', '--out', 'a.svg'], 'Missing value for --level'],
      [['render', 'a.tcl', '--out'], 'Missing value for --out'],
      [['render', 'a.tcl', '--out', 'a.svg', '--background', 'red'], 'Invalid --background'],
      [['render', 'a.tcl', '--out', 'a.svg', '--level', 'dsp'], 'Invalid --level'],
      [['render', 'a.tcl', '--out', 'a.txt'], 'the extension must be .svg, .png, .jpg or .jpeg'],
    ])('rejects %j', (argv, message) => {
      const result = parseArgs(argv);
      expect(result.kind).toBe('error');
      expect((result as { message: string }).message).toContain(message);
    });
  });

  describe('vhdl-ls', () => {
    it('defaults the root to the current directory', () => {
      expect(parseArgs(['vhdl-ls'])).toEqual({
        kind: 'vhdl-ls',
        args: { root: process.cwd(), dryRun: false, force: false },
      });
    });

    it('parses --root, --dry-run and --force', () => {
      expect(parseArgs(['vhdl-ls', '--root', 'examples', '--dry-run', '--force'])).toEqual({
        kind: 'vhdl-ls',
        args: { root: 'examples', dryRun: true, force: true },
      });
    });

    it('rejects unknown options, positionals and a missing --root value', () => {
      expect(parseArgs(['vhdl-ls', '--out', 'x']).kind).toBe('error');
      expect(parseArgs(['vhdl-ls', 'examples']).kind).toBe('error');
      expect(parseArgs(['vhdl-ls', '--root']).kind).toBe('error');
      expect(parseArgs(['vhdl-ls', '--root', '--force']).kind).toBe('error');
    });

    it.each(['x.svg', 'x.PNG', 'out/x.jpg', 'x.jpeg'])('accepts --image %s', (image) => {
      expect(parseArgs(['diff', 'a.bd', 'b.bd', '--image', image])).toEqual({
        kind: 'diff',
        args: { files: ['a.bd', 'b.bd'], format: 'markdown', ignoreVersionOnly: false, image },
      });
    });

    it('rejects an --image file with an unsupported extension, and a missing value', () => {
      const bad = parseArgs(['diff', 'a.bd', 'b.bd', '--image', 'x.gif']);
      expect(bad.kind).toBe('error');
      expect((bad as { message: string }).message).toContain(
        "Unsupported image file 'x.gif': the extension must be .svg, .png, .jpg or .jpeg"
      );
      expect(parseArgs(['diff', 'a.bd', 'b.bd', '--image']).kind).toBe('error');
      expect(parseArgs(['diff', 'a.bd', 'b.bd', '--image', '--format', 'json']).kind).toBe('error');
    });

    it('is listed in the usage text and the unknown-command message', () => {
      expect(usageText()).toContain('ipcraft vhdl-ls');
      const result = parseArgs(['bogus']);
      expect((result as { message: string }).message).toContain("'vhdl-ls'");
    });
  });
  describe('diff', () => {
    it('parses one file with --base and the defaults', () => {
      expect(parseArgs(['diff', 'bd/system.bd', '--base', 'HEAD'])).toEqual({
        kind: 'diff',
        args: {
          files: ['bd/system.bd'],
          baseRef: 'HEAD',
          format: 'markdown',
          ignoreVersionOnly: false,
        },
      });
    });

    it('parses --head, --format, --out and --ignore-version-only', () => {
      expect(
        parseArgs([
          'diff',
          'system.bd',
          '--base',
          'main',
          '--head',
          'feature/fifo',
          '--format',
          'json',
          '--out',
          'diff.json',
          '--ignore-version-only',
        ])
      ).toEqual({
        kind: 'diff',
        args: {
          files: ['system.bd'],
          baseRef: 'main',
          headRef: 'feature/fifo',
          format: 'json',
          out: 'diff.json',
          ignoreVersionOnly: true,
        },
      });
    });

    it('parses --fail-on changes and new-findings', () => {
      for (const failOn of ['changes', 'new-findings']) {
        expect(parseArgs(['diff', 'a.bd', 'b.bd', '--fail-on', failOn])).toEqual({
          kind: 'diff',
          args: { files: ['a.bd', 'b.bd'], format: 'markdown', ignoreVersionOnly: false, failOn },
        });
      }
    });

    it('rejects a bad --fail-on value and a missing one', () => {
      const bad = parseArgs(['diff', 'a.bd', 'b.bd', '--fail-on', 'findings']);
      expect((bad as { message: string }).message).toBe(
        "Invalid --fail-on 'findings': expected 'changes' or 'new-findings'"
      );
      const missing = parseArgs(['diff', 'a.bd', 'b.bd', '--fail-on']);
      expect((missing as { message: string }).message).toBe('Missing value for --fail-on');
      expect(parseArgs(['diff', 'a.bd', 'b.bd', '--fail-on', '--format', 'json']).kind).toBe(
        'error'
      );
    });

    it('parses two files', () => {
      expect(parseArgs(['diff', 'old.qsys', 'new.qsys'])).toEqual({
        kind: 'diff',
        args: { files: ['old.qsys', 'new.qsys'], format: 'markdown', ignoreVersionOnly: false },
      });
    });

    it('requires --base for one file', () => {
      expect(parseArgs(['diff', 'system.bd']).kind).toBe('error');
      expect(parseArgs(['diff']).kind).toBe('error');
    });

    it('forbids --base and --head with two files', () => {
      expect(parseArgs(['diff', 'a.bd', 'b.bd', '--base', 'HEAD']).kind).toBe('error');
      expect(parseArgs(['diff', 'a.bd', 'b.bd', '--head', 'HEAD']).kind).toBe('error');
    });

    it('requires --base for --head', () => {
      const result = parseArgs(['diff', 'a.bd', 'b.bd', '--head', 'HEAD']);
      expect((result as { message: string }).message).toContain('--head needs --base');
      expect(parseArgs(['diff', 'a.bd', '--head', 'HEAD']).kind).toBe('error');
    });

    it('rejects a third file, unknown options, a bad --format and missing values', () => {
      expect(parseArgs(['diff', 'a.bd', 'b.bd', 'c.bd']).kind).toBe('error');
      expect(parseArgs(['diff', 'a.bd', '--base', 'HEAD', '--bogus', 'x.svg']).kind).toBe('error');
      const format = parseArgs(['diff', 'a.bd', '--base', 'HEAD', '--format', 'xml']);
      expect((format as { message: string }).message).toContain("Invalid --format 'xml'");
      expect(parseArgs(['diff', 'a.bd', '--base']).kind).toBe('error');
      expect(parseArgs(['diff', 'a.bd', '--base', '--format', 'json']).kind).toBe('error');
      expect(parseArgs(['diff', 'a.bd', '--base', 'HEAD', '--out']).kind).toBe('error');
    });

    it('is listed in the usage text and the unknown-command message', () => {
      expect(usageText()).toContain('ipcraft diff <design> --base');
      expect(usageText()).toContain('--ignore-version-only');
      expect(usageText()).toContain('--fail-on <changes|new-findings>');
      expect(usageText()).toContain('--image <file.svg|png|jpg>');
      const result = parseArgs(['bogus']);
      expect((result as { message: string }).message).toContain("'diff'");
    });
  });
});
