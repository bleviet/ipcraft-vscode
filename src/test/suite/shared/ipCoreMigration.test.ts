import * as yaml from 'yaml';
import { IP_CORE_FORMAT_VERSION, migrateIpCoreYaml } from '../../../shared/ipCoreFormat';
import { BUS_VLNV } from '../../../shared/busVlnv';
import { builtinBusLibrary } from '../../helpers/busLibrary';

const library = builtinBusLibrary();

function legacyAvalon(): string {
  return `# Leading comment
apiVersion: '1.0'
vlnv:
  vendor: acme
  library: demo
  name: core
  version: 1.0.0
busInterfaces:
  - name: avalon # trailing comment
    type: ${BUS_VLNV.AVALON_MM}
    mode: master
    useOptionalPorts: [byteenable_n, readdatavalid_n, waitrequest_n, read_n, write_n]
    portWidthOverrides:
      read_n: 1
      address: 0x20
    portNameOverrides:
      write_n: my_write_n
`;
}

describe('migrateIpCoreYaml', () => {
  it('canonicalizes legacy Avalon-MM polarity names into portPolarityOverrides', () => {
    const result = migrateIpCoreYaml(legacyAvalon(), library);

    expect(result.changed).toBe(true);
    expect(result).toMatchObject({ fromVersion: '1.0', toVersion: '1.4' });
    expect(result.mutationCount).toBeGreaterThan(1);
    expect((yaml.parse(result.text) as { apiVersion: string }).apiVersion).toBe('1.4');
    const bus = (yaml.parse(result.text) as { busInterfaces: Array<Record<string, unknown>> })
      .busInterfaces[0];
    expect(bus.useOptionalPorts).toEqual([
      'byteenable',
      'readdatavalid',
      'waitrequest',
      'read',
      'write',
    ]);
    expect(bus.portPolarityOverrides).toMatchObject({
      byteenable: 'activeLow',
      readdatavalid: 'activeLow',
      waitrequest: 'activeLow',
      read: 'activeLow',
      write: 'activeLow',
    });
    expect(bus.portWidthOverrides).not.toHaveProperty('read_n');
    expect(bus.portNameOverrides).not.toHaveProperty('write_n');
    expect(bus.portNameOverrides).toHaveProperty('write', 'my_write_n');
  });

  it('preserves comments and hex literals', () => {
    const { text } = migrateIpCoreYaml(legacyAvalon(), library);
    expect(text).toContain('# Leading comment');
    expect(text).toContain('# trailing comment');
    expect(text).toContain('0x20');
  });

  it('is idempotent', () => {
    const first = migrateIpCoreYaml(legacyAvalon(), library);
    const second = migrateIpCoreYaml(first.text, library);
    expect(second).toEqual({
      text: first.text,
      changed: false,
      fromVersion: '1.4',
      toVersion: '1.4',
      mutationCount: 0,
    });
  });

  it('stamps apiVersion on a file that declares none, even without bus interfaces', () => {
    const source = '# nothing here\nclocks: []\n';
    const result = migrateIpCoreYaml(source, library);
    expect(result).toMatchObject({
      changed: true,
      fromVersion: '1.0',
      toVersion: '1.4',
      mutationCount: 1,
    });
    expect(yaml.parse(result.text)).toEqual({ clocks: [], apiVersion: '1.4' });
    expect(result.text).toContain('# nothing here');
  });

  it('leaves a latest-version file unchanged, even with legacy content (the editor handles that)', () => {
    const source = legacyAvalon().replace("apiVersion: '1.0'", "apiVersion: '1.4'");
    expect(migrateIpCoreYaml(source, library)).toEqual({
      text: source,
      changed: false,
      fromVersion: '1.4',
      toVersion: '1.4',
      mutationCount: 0,
    });
  });

  it('upgrades a 1.1 file to 1.4 changing only the apiVersion', () => {
    const source = legacyAvalon().replace("apiVersion: '1.0'", "apiVersion: '1.1'");
    const result = migrateIpCoreYaml(source, library);
    expect(result).toMatchObject({
      changed: true,
      fromVersion: '1.1',
      toVersion: '1.4',
      mutationCount: 1,
    });
    expect(result.text).toBe(source.replace("apiVersion: '1.1'", "apiVersion: '1.4'"));
  });

  it('upgrades a 1.3 file to 1.4 changing only the apiVersion', () => {
    const source = "apiVersion: '1.3'\nclocks: []\nmemoryMaps:\n  import: a.mm.yml\n";
    const result = migrateIpCoreYaml(source, library);
    expect(result).toMatchObject({
      changed: true,
      fromVersion: '1.3',
      toVersion: '1.4',
      mutationCount: 1,
    });
    expect(result.text).toBe(source.replace("apiVersion: '1.3'", "apiVersion: '1.4'"));
  });

  it('throws a clear error for a newer format version', () => {
    expect(() => migrateIpCoreYaml("apiVersion: '1.5'\nclocks: []\n", library)).toThrow(
      /apiVersion 1\.5.*up to 1\.4/
    );
  });

  it('throws on invalid YAML', () => {
    expect(() => migrateIpCoreYaml('a: [unclosed', library)).toThrow();
  });

  it('throws on a non-object document', () => {
    expect(() => migrateIpCoreYaml('- a\n- b\n', library)).toThrow('must be an object');
    expect(() => migrateIpCoreYaml('', library)).toThrow('must be an object');
  });
});

describe('migrateIpCoreYaml apiVersion placement', () => {
  it('inserts a single-quoted apiVersion right after vlnv, keeping comments and hex', () => {
    const source = `# header
vlnv:
  vendor: acme
  library: demo
  name: core
  version: 1.0.0

# the clocks
clocks:
  - name: clk
parameters:
  - name: A
    value: 0x20
`;
    const { text } = migrateIpCoreYaml(source, library);
    expect(text).toBe(
      source.replace('  version: 1.0.0\n', "  version: 1.0.0\napiVersion: '1.4'\n")
    );
  });

  it('inserts at the top when there is no vlnv', () => {
    expect(migrateIpCoreYaml('clocks: []\n', library).text).toBe("apiVersion: '1.4'\nclocks: []\n");
  });

  it('edits an existing apiVersion in place', () => {
    const { text } = migrateIpCoreYaml("clocks: []\napiVersion: '1.0'\nports: []\n", library);
    expect(text).toBe("clocks: []\napiVersion: '1.4'\nports: []\n");
  });
});

describe('migrateIpCoreYaml formatting preservation', () => {
  const source = `vlnv:
  vendor: acme
  library: demo
  name: core
  version: 1.0.0
ports:
- name: x
  direction: in
  width: 0x0010
  reset: 0xFF
`;

  it('changes only the apiVersion line (hex spellings and flush sequences kept)', () => {
    const { text } = migrateIpCoreYaml(source, library);
    expect(text).toBe(
      source.replace('  version: 1.0.0\n', "  version: 1.0.0\napiVersion: '1.4'\n")
    );
  });

  it('keeps formatting when editing an existing apiVersion in place', () => {
    const { text } = migrateIpCoreYaml(`apiVersion: '1.0'\n${source}`, library);
    expect(text).toBe(`apiVersion: '1.4'\n${source}`);
  });
});

describe('migrateIpCoreYaml legacy snake_case keys', () => {
  const legacyKeys = `apiVersion: '1.4'
vlnv:
  vendor: acme
  library: demo
  name: core
  version: 1.0.0
file_sets:
  - name: rtl # keep
busInterfaces:
  - name: s_axi
    type: ${BUS_VLNV.AXI4_LITE}
    mode: slave
    physical_prefix: s_axi_ # prefix
    associated_clock: clk
`;

  it('renames legacy keys in a file already at the latest apiVersion', () => {
    const result = migrateIpCoreYaml(legacyKeys, library);
    expect(result).toMatchObject({
      changed: true,
      fromVersion: '1.4',
      toVersion: '1.4',
      mutationCount: 3,
    });
    expect(result.text).toContain('fileSets:');
    expect(result.text).toContain('physicalPrefix: s_axi_ # prefix');
    expect(result.text).toContain('associatedClock: clk');
    expect(result.text).not.toMatch(/file_sets|physical_prefix|associated_clock/);
  });

  it('renames before running the version steps and counts the renames', () => {
    const result = migrateIpCoreYaml(legacyKeys.replace("'1.4'", "'1.0'"), library);
    expect(result).toMatchObject({ changed: true, fromVersion: '1.0', toVersion: '1.4' });
    expect(result.mutationCount).toBeGreaterThanOrEqual(4);
    expect(result.text).toContain("apiVersion: '1.4'");
    expect(result.text).not.toMatch(/file_sets|physical_prefix|associated_clock/);
  });

  describe('dotted bus type VLNVs', () => {
    const dottedCore = (
      types: [string, string],
      apiVersion = '1.0'
    ): string => `apiVersion: '${apiVersion}'
vlnv:
  vendor: acme
  library: demo
  name: core
  version: 1.0.0
busInterfaces:
  - name: S_AXI
    type: ${types[0]} # bus type
    mode: slave
    memoryMapRef: MY_MAP
  - name: s_axis_in
    type: ${types[1]}
    mode: slave
`;

    it('rewrites dotted types to the canonical colon form and stays idempotent', () => {
      const result = migrateIpCoreYaml(
        dottedCore(['ipcraft.busif.axi4_lite.1.0', 'ipcraft.busif.axi_stream.1.0']),
        library
      );
      const buses = (yaml.parse(result.text) as { busInterfaces: Array<{ type: string }> })
        .busInterfaces;
      expect(buses.map((b) => b.type)).toEqual([BUS_VLNV.AXI4_LITE, BUS_VLNV.AXI_STREAM]);
      expect(result.mutationCount).toBe(3);
      expect(result.text).toContain('# bus type');

      const again = migrateIpCoreYaml(result.text, library);
      expect(again.changed).toBe(false);
      expect(again.text).toBe(result.text);
    });

    it('rewrites dotted types in a file already at the latest version', () => {
      const result = migrateIpCoreYaml(
        dottedCore(['ipcraft.busif.axi4_lite.1.0', 'ipcraft.busif.axi_stream.1.0'], '1.4'),
        library
      );
      const buses = (yaml.parse(result.text) as { busInterfaces: Array<{ type: string }> })
        .busInterfaces;
      expect(buses.map((b) => b.type)).toEqual([BUS_VLNV.AXI4_LITE, BUS_VLNV.AXI_STREAM]);
      expect(result).toMatchObject({
        changed: true,
        fromVersion: '1.4',
        toVersion: '1.4',
        mutationCount: 2,
      });
      expect(result.text).toContain('# bus type');

      const again = migrateIpCoreYaml(result.text, library);
      expect(again.changed).toBe(false);
      expect(again.text).toBe(result.text);
    });

    it('leaves a dotted type unchanged when its colon form does not resolve', () => {
      const result = migrateIpCoreYaml(
        dottedCore(['acme.busif.unknown.1.0', 'ipcraft.busif.axi_stream.1.0']),
        library
      );
      expect(result.text).toContain('type: acme.busif.unknown.1.0');
      expect(result.text).toContain(`type: ${BUS_VLNV.AXI_STREAM}`);
    });
  });
});

describe('migrateIpCoreYaml dangling memoryMapRef', () => {
  const bus = (name: string, ref: string, type: string = BUS_VLNV.AXI4_LITE): string =>
    `  - name: ${name}\n    type: ${type}\n    mode: slave\n    memoryMapRef: ${ref}\n`;
  const core = (...buses: string[]): string =>
    `apiVersion: '1.4'\nbusInterfaces:\n${buses.join('')}`;
  const refs = (text: string): string[] =>
    (yaml.parse(text) as { busInterfaces: Array<{ memoryMapRef: string }> }).busInterfaces.map(
      (b) => b.memoryMapRef
    );

  it('repoints the only dangling ref at the only map, at the latest version, idempotently', () => {
    const result = migrateIpCoreYaml(core(bus('S_AXI', 'FOO')), library, ['CSR']);
    expect(refs(result.text)).toEqual(['CSR']);
    expect(result).toMatchObject({ changed: true, fromVersion: '1.4', mutationCount: 1 });

    const again = migrateIpCoreYaml(result.text, library, ['CSR']);
    expect(again.changed).toBe(false);
    expect(again.text).toBe(result.text);
  });

  it('leaves ambiguous or unchecked refs alone', () => {
    const single = core(bus('S_AXI', 'FOO'));
    expect(migrateIpCoreYaml(single, library, ['A', 'B'])).toMatchObject({
      text: single,
      changed: false,
    });
    expect(migrateIpCoreYaml(single, library)).toMatchObject({ text: single, changed: false });
    const two = core(bus('S_A', 'FOO'), bus('S_B', 'BAR'));
    expect(migrateIpCoreYaml(two, library, ['CSR']).text).toBe(two);
  });

  it('does not repair a ref on a non memory-mapped interface', () => {
    const text = core(bus('s_axis', 'FOO', BUS_VLNV.AXI_STREAM));
    expect(migrateIpCoreYaml(text, library, ['CSR']).text).toBe(text);
  });
});

describe('migrateIpCoreYaml untouched-node formatting (#231)', () => {
  const body = `vlnv: { vendor: example.com, library: ip, name: my_ip, version: '1.0' }
description: >-
  First line of a long description
  continued on a second line.
busInterfaces:
  - name: s_axis_in
    type: ipcraft:busif:axi_stream:1.0
    mode: slave
    useOptionalPorts: [TLAST]
`;

  it('changes only the apiVersion line', () => {
    const input = `apiVersion: '1.0'\n${body}`;
    const result = migrateIpCoreYaml(input, library);
    expect(result.text).toBe(input.replace("'1.0'", `'${IP_CORE_FORMAT_VERSION}'`));
  });

  it('keeps the rest byte-identical when apiVersion is inserted', () => {
    const result = migrateIpCoreYaml(body, library);
    const [vlnvLine, ...rest] = body.split('\n');
    expect(result.text).toBe(
      [vlnvLine, `apiVersion: '${IP_CORE_FORMAT_VERSION}'`, ...rest].join('\n')
    );
  });
});

describe('migrateIpCoreYaml 1.2 (vlnv.versionScheme)', () => {
  const withScheme = (apiVersion: string, version: string): string => `apiVersion: '${apiVersion}'
vlnv:
  vendor: acme
  library: demo
  name: core
  version: ${version}
  versionScheme: major.minor.patch # numeric
clocks: []
`;

  it.each(['1.0', '1.1'])(
    'stamps apiVersion 1.4 on a %s file with versionScheme and changes nothing else',
    (from) => {
      const source = withScheme(from, '1.4.2');
      const result = migrateIpCoreYaml(source, library);
      expect(result).toMatchObject({ changed: true, fromVersion: from, toVersion: '1.4' });
      expect(result.text).toBe(source.replace(`'${from}'`, "'1.4'"));
    }
  );

  it('never rewrites vlnv.version, whatever its spelling', () => {
    for (const version of ['1.4.2', '2.0', "'1.0'", 'v3-beta']) {
      const result = migrateIpCoreYaml(withScheme('1.1', version), library);
      expect(result.text).toContain(`  version: ${version}\n`);
      expect((yaml.parse(result.text) as { vlnv: { version: unknown } }).vlnv.version).toEqual(
        (yaml.parse(withScheme('1.1', version)) as { vlnv: { version: unknown } }).vlnv.version
      );
    }
  });

  it('is idempotent once at 1.4', () => {
    const first = migrateIpCoreYaml(withScheme('1.1', '1.4.2'), library);
    expect(migrateIpCoreYaml(first.text, library)).toMatchObject({
      text: first.text,
      changed: false,
      fromVersion: '1.4',
      toVersion: '1.4',
      mutationCount: 0,
    });
  });
});
