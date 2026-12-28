import * as yaml from 'js-yaml';
import { readLayout, writeLayout } from '../../../../services/waveform/layoutFile';
import type { LayoutRow, WaveLayout } from '../../../../shared/waveLayout';

const withRows = (rows: string) => `version: 1\nrows:\n${rows}`;

const full: WaveLayout = {
  timeUnit: 'ps',
  clockDomains: true,
  rows: [
    {
      group: 'u_video',
      origin: { module: 'tb.u_video', interface: 'axi_stream axis', channel: 'data' },
      collapsed: true,
      rows: [
        { signal: 'tb.u_video.clk' },
        {
          signal: 'tb.u_video.axis_tdata[63:0]',
          radix: 'binary',
          color: 'magenta',
          clock: 'tb.u_video.clk',
          collapsed: false,
          format: 'sample_block',
          rows: [
            { packet: 'sample_block', color: 'gray' },
            {
              group: 'mine',
              rows: [
                {
                  field: 'header.id',
                  radix: 'unsigned',
                  color: 'orange',
                  expanded: true,
                  rows: [{ field: 'header.id.low' }],
                },
              ],
            },
            { divider: '' },
          ],
        },
      ],
    },
    { divider: 'Output' },
    { group: 'empty', rows: [] },
  ],
  streams: [
    { scope: 'tb.u_video', prefix: 'axis', format: '../streams.pkt.yml#block', clock: 'tb.clk' },
    { scope: 'tb', prefix: '', format: 'none' },
  ],
};

describe('layoutFile', () => {
  describe('the text', () => {
    it('is the example of the design', () => {
      const text = writeLayout({
        rows: [
          {
            group: 'u_video',
            origin: { module: 'bus_protocols.u_video' },
            rows: [
              { signal: 'bus_protocols.u_video.clk' },
              { signal: 'bus_protocols.u_video.level[7:0]', radix: 'unsigned' },
            ],
          },
          { divider: 'Output' },
        ],
        streams: [
          {
            scope: 'bus_protocols.u_video.u_axi4_stream',
            prefix: 'axis',
            format: 'streams.pkt.yml#sample_block',
          },
        ],
      });
      expect(text).toBe(`version: 1
rows:
  - group: u_video
    origin:
      module: bus_protocols.u_video
    rows:
      - signal: bus_protocols.u_video.clk
      - signal: bus_protocols.u_video.level[7:0]
        radix: unsigned
  - divider: Output
streams:
  - scope: bus_protocols.u_video.u_axi4_stream
    prefix: axis
    format: streams.pkt.yml#sample_block
`);
    });

    it('has the keys in the order of the design, whatever order they come in', () => {
      const text = writeLayout({
        streams: [{ prefix: 'p', scope: 's' }],
        rows: [{ rows: [], collapsed: true, group: 'g' }],
        clockDomains: true,
        timeUnit: 'us',
      });
      expect(text.match(/\w+(?=:)/g)).toEqual([
        'version',
        'timeUnit',
        'clockDomains',
        'rows',
        'group',
        'collapsed',
        'rows',
        'streams',
        'scope',
        'prefix',
      ]);
    });

    it('has the clock domains only when they are shown, and reads what was typed', () => {
      expect(writeLayout({ clockDomains: false, rows: [] })).toBe('version: 1\nrows: []\n');
      expect(readLayout('version: 1\nclockDomains: false\nrows: []').clockDomains).toBe(false);
      expect(readLayout('version: 1\nrows: []')).toEqual({ rows: [] });
    });

    it('leaves out what is absent or undefined', () => {
      const text = writeLayout({
        rows: [{ signal: 'a', radix: undefined, rows: undefined }],
        streams: undefined,
        timeUnit: undefined,
      });
      expect(text).toBe('version: 1\nrows:\n  - signal: a\n');
    });

    it('has no wrapped lines and no anchors', () => {
      const row: LayoutRow = { signal: 'a long name '.repeat(50) };
      const text = writeLayout({ rows: [row, row] });
      expect(text.split('\n')).toHaveLength(5);
      expect(text).not.toMatch(/[&*]/);
    });
  });

  describe('a round trip', () => {
    it('keeps everything', () => {
      expect(readLayout(writeLayout(full))).toEqual(full);
    });

    it.each([
      'g_channel(2).u_x',
      '[7:0]',
      'tb.level[7:0]',
      'yes',
      'true',
      'null',
      '~',
      '1e3',
      '42',
      '0x1f',
      '2024-01-01',
      '.nan',
      '',
      ' ',
      ' both ends ',
      '#',
      'a #b',
      ': ',
      'a: b',
      '- a',
      '*a',
      '&a',
      '!tag',
      '%dir',
      '@at',
      '`tick',
      '<<',
      '=',
      '---',
      '...',
      '?',
      '|',
      '>',
      '{a: b}',
      "it's",
      '"quoted"',
      '\\bus[3] .x',
      'tb.\\a.b .c',
      'two\nlines\n',
      'tab\there',
      '\u0007\u0085\u2028',
      'Größe_信号_😀',
      '__proto__',
      'constructor',
    ])('keeps the name %j', (name) => {
      const layout: WaveLayout = {
        rows: [
          { signal: name, format: name, rows: [{ packet: name }, { field: name }] },
          { group: name, origin: { module: name, interface: name, channel: name }, rows: [] },
          { divider: name },
        ],
        streams: [{ scope: name, prefix: name, format: `${name}x.yml#${name}y`, clock: name }],
      };
      expect(readLayout(writeLayout(layout))).toEqual(layout);
    });
  });

  describe('reading', () => {
    it('ignores unknown keys', () => {
      const layout = readLayout(
        `${withRows('  - { signal: a, shape: 5, expanded: 7 }\n  - { divider: x, color: red }')}
zoom: 3
streams: [{ scope: tb, prefix: p, later: { a: 1 } }]`
      );
      expect(layout).toEqual({
        rows: [{ signal: 'a' }, { divider: 'x' }],
        streams: [{ scope: 'tb', prefix: 'p' }],
      });
    });

    it('takes keys without a value as an empty list or an empty name', () => {
      expect(
        readLayout('version: 1\nrows:\nstreams:\n  - scope: tb\n    prefix:\n').streams
      ).toEqual([{ scope: 'tb', prefix: '' }]);
      expect(readLayout(withRows('  - divider:\n  - group: g\n    rows:\n')).rows).toEqual([
        { divider: '' },
        { group: 'g', rows: [] },
      ]);
    });

    it('takes aliases', () => {
      const text = withRows('  - &a { signal: a, radix: signed }\n  - *a\n');
      expect(readLayout(text).rows).toEqual([
        { signal: 'a', radix: 'signed' },
        { signal: 'a', radix: 'signed' },
      ]);
    });

    it.each([
      ['', 'this is no signal layout: it has no "version: 1"'],
      ['just text', 'this is no signal layout: it has no "version: 1"'],
      ['- a', 'this is no signal layout: it has no "version: 1"'],
      ['rows: []', 'this is no signal layout: it has no "version: 1"'],
      ['version: 2\nrows: nonsense', 'version 2 needs a newer version of IPCraft'],
      ['version: 0\nrows: []', 'version: must be 1'],
      ['version: "1"\nrows: []', 'version: must be 1'],
      ['version: 1\ntimeUnit: s\nrows: []', 'timeUnit: must be one of fs, ps, ns, us, ms'],
      ['version: 1\ntimeUnit: 1\nrows: []', 'timeUnit: must be one of'],
      ['version: 1\nclockDomains: 1\nrows: []', 'clockDomains: must be true or false'],
      ['version: 1\nrows: [{ signal: a, clock: 7 }]', 'rows[0].clock: must be text'],
      ['version: 1', 'rows: is missing'],
      ['version: 1\nrows: a', 'rows: must be a list'],
      ['version: 1\nrows: []\nstreams: {}', 'streams: must be a list'],
      ['version: 1\nrows: [\n  a: }', 'line 3: '],
      ['version: 1\nversion: 1\nrows: []', 'line 2: duplicated mapping key'],
      [withRows('  - a'), 'rows[0]: must have keys with values'],
      [withRows('  -'), 'rows[0]: must have keys with values'],
      [
        withRows('  - { radix: hex }'),
        'rows[0]: needs exactly one of signal, group, divider, packet, field',
      ],
      [
        withRows('  - { signal: a, divider: b }'),
        'rows[0]: needs exactly one of signal, group, divider, packet, field',
      ],
      [withRows('  - signal: 12'), 'rows[0].signal: must be text, if need be in quotes'],
      [withRows('  - signal:'), 'rows[0].signal: must be text, if need be in quotes'],
      [withRows('  - divider: true'), 'rows[0].divider: must be text, if need be in quotes'],
      [
        withRows('  - signal: a\n  - signal: b\n  - signal: c\n  - { signal: d, radix: octal }'),
        'rows[3].radix: must be one of hex, binary, unsigned, signed, ascii',
      ],
      [
        withRows('  - { signal: a, rows: [{ packet: f, color: "url(//x)" }] }'),
        'rows[0].rows[0].color: must be one of orange, green, cyan, blue, magenta, gray',
      ],
      [withRows('  - { signal: a, collapsed: 1 }'), 'rows[0].collapsed: must be true or false'],
      [withRows('  - { signal: a, format: 1 }'), 'rows[0].format: must be text'],
      [withRows('  - { signal: a, rows: 1 }'), 'rows[0].rows: must be a list'],
      [withRows('  - group: g'), 'rows[0].rows: is missing'],
      [withRows('  - { group: 1, rows: [] }'), 'rows[0].group: must be text'],
      [
        withRows('  - { group: g, origin: tb, rows: [] }'),
        'rows[0].origin: must have keys with values',
      ],
      [withRows('  - { group: g, origin: {}, rows: [] }'), 'rows[0].origin.module: is missing'],
      [
        withRows('  - { group: g, origin: { module: m, channel: 1 }, rows: [] }'),
        'rows[0].origin.channel: must be text',
      ],
      [
        withRows('  - { group: g, rows: [{ signal: a }, { packet: p }] }'),
        'rows[0].rows[1]: a packet can only be below a signal',
      ],
      [
        withRows('  - { signal: a, rows: [{ field: f }, { signal: b }] }'),
        'rows[0].rows[1]: a signal cannot be below a signal',
      ],
      [
        withRows('  - { signal: a, rows: [{ group: g, rows: [{ signal: b }] }] }'),
        'rows[0].rows[0].rows[0]: a signal cannot be below a signal',
      ],
      [
        withRows('  - { signal: a, rows: [{ field: f, rows: [{ signal: b }] }] }'),
        'rows[0].rows[0].rows[0]: a signal cannot be below a signal',
      ],
      [withRows('  - field: f'), 'rows[0]: a field can only be below a signal'],
      [
        withRows('  - { signal: a, rows: [{ field: f, expanded: maybe }] }'),
        'rows[0].rows[0].expanded: must be true or false',
      ],
      ['version: 1\nrows: []\nstreams: [{ prefix: p }]', 'streams[0].scope: is missing'],
      ['version: 1\nrows: []\nstreams: [{ scope: s }]', 'streams[0].prefix: is missing'],
      [
        'version: 1\nrows: []\nstreams: [{ scope: s, prefix: p, format: block }]',
        'streams[0].format: must be "none" or "<file>#<format>"',
      ],
      [
        'version: 1\nrows: []\nstreams: [{ scope: s, prefix: p, clock: 1 }]',
        'streams[0].clock: must be text',
      ],
    ])('refuses %j', (text, message) => {
      expect(() => readLayout(text)).toThrow(message);
    });
  });

  describe('a hostile file', () => {
    const nested = (levels: number) =>
      `version: 1\nrows: ${'[{ group: g, rows: '.repeat(levels)}[]${' }]'.repeat(levels)}`;

    it('may nest rows deeply, but not without end', () => {
      expect(readLayout(nested(150)).rows).toHaveLength(1);
      expect(() => readLayout(nested(205))).toThrow('more than 200 levels of rows');
      expect(() => readLayout(nested(20_000))).toThrow(/^line 2: /);
    });

    it.each([
      ['rows[0].signal', (name: string) => withRows(`  - signal: ${name}`)],
      [
        'rows[0].origin.module',
        (name: string) => withRows(`  - { group: g, origin: { module: ${name} }, rows: [] }`),
      ],
      [
        'rows[0].rows[0].field',
        (name: string) => withRows(`  - { signal: a, rows: [{ field: ${name} }] }`),
      ],
      [
        'streams[0].scope',
        (name: string) => `version: 1\nrows: []\nstreams: [{ scope: ${name}, prefix: p }]`,
      ],
      [
        'streams[0].clock',
        (name: string) =>
          `version: 1\nrows: []\nstreams: [{ scope: s, prefix: p, clock: ${name} }]`,
      ],
    ])('has no endless path at %s', (place, textWith) => {
      const levels = (count: number) => Array.from({ length: count }, () => 'a').join('.');
      expect(() => readLayout(textWith(levels(1000)))).not.toThrow();
      expect(() => readLayout(textWith(levels(1001)))).toThrow(
        `${place}: has more than 1000 levels`
      );
      expect(() => readLayout(textWith('a'.repeat(100_001)))).toThrow(
        `${place}: is longer than 100000 characters`
      );
    });

    it('does not fill the memory with aliases', () => {
      const lines = ['a0: &a0 [{ signal: a }]'];
      for (let i = 1; i < 30; i++) {
        const row = `{ group: g, rows: *a${i - 1} }`;
        lines.push(`a${i}: &a${i} [${row}, ${row}]`);
      }
      expect(() => readLayout(`version: 1\n${lines.join('\n')}\nrows: *a29`)).toThrow(
        'the file repeats too much with aliases'
      );
    });

    it('does not follow an alias to itself without end', () => {
      expect(() => readLayout('version: 1\nrows: &a [{ group: g, rows: *a }]')).toThrow(/rows/);
    });

    it('has no way to the prototype', () => {
      const text = withRows('  - { signal: a, __proto__: { radix: hex, polluted: 1 } }');
      const { rows } = readLayout(`${text}\n__proto__: { polluted: 1 }`);
      expect(rows).toEqual([{ signal: 'a' }]);
      expect(Object.getPrototypeOf(rows[0])).toBe(Object.prototype);
      expect(({} as Record<string, unknown>).polluted).toBeUndefined();
      expect(() => readLayout(withRows('  - __proto__: { signal: a }'))).toThrow('rows[0]: needs');
    });

    it('has no tags that make other things than data', () => {
      expect(() => readLayout(withRows('  - signal: !!js/function "x"'))).toThrow(/^line 3: /);
    });
  });

  it('writes nothing that it would not read', () => {
    const rows = [{ signal: 'a', radix: 'octal' }] as unknown as LayoutRow[];
    expect(() => writeLayout({ rows })).toThrow('rows[0].radix: must be one of');
    expect(yaml.load(writeLayout({ rows: [] }))).toEqual({ version: 1, rows: [] });
  });
});
