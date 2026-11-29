import React from 'react';
import { act, renderHook } from '@testing-library/react';
import { normalizeMemoryMap } from '../../../domain/parse';
import type { NormalizedMemoryMap } from '../../../domain/internal.types';
import type { VersionContext } from '../../../shared/versioning/versionContext';
import {
  computeVersionRefIssues,
  indexVersionRefIssues,
  useVersionRefIssues,
} from '../../../webview/hooks/useVersionRefIssues';
import {
  useMapVersionIssues,
  useRegisterVersionIssues,
  VersionRefIssuesProvider,
} from '../../../webview/hooks/useVersionRefIssuesContext';
import { VersionContextProvider } from '../../../webview/hooks/useVersionContext';

const resolved: VersionContext = {
  status: 'resolved',
  versionScheme: 'major.minor',
  version: '1.4',
};

const versionRegister = (offset: number) => ({
  name: 'VERSION',
  offset,
  fields: [
    { name: 'MAJOR', bits: '[15:8]', resetValue: '$version.major' },
    { name: 'MINOR', bits: '[7:0]', resetValue: '$version.minor' },
  ],
});

function mapOf(registers: unknown[], versionHistory?: unknown): NormalizedMemoryMap {
  return normalizeMemoryMap({
    name: 'm',
    addressBlocks: [{ name: 'B', baseAddress: 0, registers }],
    ...(versionHistory ? { versionHistory } : {}),
  });
}

describe('computeVersionRefIssues', () => {
  it('runs the scheme rules only when the scheme is resolved', () => {
    const map = mapOf([
      { name: 'V', fields: [{ name: 'PATCH', bits: '[7:0]', resetValue: '$version.patch' }] },
    ]);

    expect(computeVersionRefIssues(map, { status: 'none' })).toEqual([]);
    const issues = computeVersionRefIssues(map, resolved);
    expect(issues).toHaveLength(1);
    expect(issues[0].message).toContain('$version.patch is not available');
    expect(issues[0].path).toEqual(['addressBlocks', 0, 'registers', 0, 'fields', 0]);
  });

  it('reports history warnings using the domain normalizer for snapshots', () => {
    const history = {
      registerSets: {
        h1: { addressBlocks: [{ name: 'B', baseAddress: 0, registers: [versionRegister(0)] }] },
      },
      versions: [{ version: '1.0', registerSet: 'h1' }],
    };
    const map = mapOf([versionRegister(4)], history);

    const issues = computeVersionRefIssues(map, resolved);
    const warning = issues.find((issue) => issue.severity === 'warning');
    expect(warning?.message).toContain('moved');
    expect(warning?.path).toEqual(['addressBlocks', 0, 'registers', 0]);
  });

  it('reports a version register that is gone on the map root', () => {
    const history = {
      registerSets: {
        h1: { addressBlocks: [{ name: 'B', baseAddress: 0, registers: [versionRegister(0)] }] },
      },
      versions: [{ version: '1.0', registerSet: 'h1' }],
    };
    const map = mapOf([{ name: 'OTHER', offset: 0 }], history);

    const issues = computeVersionRefIssues(map, resolved);
    expect(issues).toHaveLength(1);
    expect(issues[0].path).toEqual([]);
    expect(issues[0].message).toContain('No version register');
  });

  it('reports a root error when a versioned map is owned by a pre-1.3 core (#342)', () => {
    const versioned = mapOf([versionRegister(0)]);
    const unversioned = mapOf([{ name: 'PLAIN', offset: 0 }]);
    const pre13: VersionContext = { ...resolved, ipCorePath: 'ip/uart.ip.yml', apiVersion: '1.2' };
    const current: VersionContext = {
      ...resolved,
      ipCorePath: 'ip/uart.ip.yml',
      apiVersion: '1.3',
    };

    const issues = computeVersionRefIssues(versioned, pre13);
    expect(issues).toEqual([
      expect.objectContaining({
        severity: 'error',
        code: 'versionRef.formatVersion',
        path: [],
        message: expect.stringContaining("ip/uart.ip.yml declares apiVersion '1.2'"),
      }),
    ]);
    expect(computeVersionRefIssues(unversioned, pre13)).toEqual([]);
    expect(computeVersionRefIssues(versioned, current)).toEqual([]);
  });
});

describe('indexVersionRefIssues', () => {
  it('matches register and field issues to the register object by identity', () => {
    const map = mapOf([
      {
        name: 'V',
        resetValue: '$version',
        fields: [{ name: 'PATCH', bits: '[7:0]', resetValue: '$version.patch' }],
      },
      { name: 'PLAIN', offset: 4 },
    ]);
    const issues = computeVersionRefIssues(map, resolved);
    const { root, registers } = indexVersionRefIssues(map, issues);

    const [versionReg, plain] = map.addressBlocks[0].registers;
    expect(root).toEqual([]);
    expect(registers.has(plain)).toBe(false);
    const entry = registers.get(versionReg);
    expect(entry?.register.map((issue) => issue.message)).toEqual([
      expect.stringContaining('Use $version.* on the fields'),
    ]);
    expect(entry?.fields.get(0)?.[0].message).toContain('$version.patch is not available');
  });

  it('finds the registers nested in a register array', () => {
    const map = mapOf([
      {
        name: 'ARR',
        count: 2,
        stride: 4,
        registers: [{ name: 'INNER', resetValue: '$version' }],
      },
    ]);
    const { registers } = indexVersionRefIssues(map, computeVersionRefIssues(map, resolved));
    const array = map.addressBlocks[0].registers[0];
    const inner = array.registers?.[0] as object;
    expect(registers.get(inner)?.register[0].message).toContain('register arrays');
  });
});

describe('useVersionRefIssues and the issues context', () => {
  const map = mapOf([
    { name: 'V', resetValue: '$version', fields: [{ name: 'F', bits: '[7:0]' }] },
  ]);

  it('is empty without a map', () => {
    const { result } = renderHook(() => useVersionRefIssues(null, resolved));
    expect(result.current.root).toEqual([]);
    expect(result.current.registers.size).toBe(0);
  });

  it('recomputes the scheme rules when the version context arrives', () => {
    const patchMap = mapOf([
      { name: 'V', fields: [{ name: 'PATCH', bits: '[7:0]', resetValue: '$version.patch' }] },
    ]);
    const wrapper = ({ children }: { children: React.ReactNode }) => (
      <VersionContextProvider>
        <VersionRefIssuesProvider memoryMap={patchMap}>{children}</VersionRefIssuesProvider>
      </VersionContextProvider>
    );
    const { result } = renderHook(
      () => useRegisterVersionIssues(patchMap.addressBlocks[0].registers[0]),
      { wrapper }
    );
    expect(result.current.fields.size).toBe(0);

    act(() => {
      window.dispatchEvent(
        new MessageEvent('message', { data: { type: 'versionContext', context: resolved } })
      );
    });
    expect(result.current.fields.get(0)?.[0].message).toContain('$version.patch is not available');
  });

  it('gives nothing outside a provider or for a foreign object', () => {
    const outside = renderHook(() => useRegisterVersionIssues(map.addressBlocks[0].registers[0]));
    expect(outside.result.current.register).toEqual([]);
    expect(outside.result.current.fields.size).toBe(0);

    const wrapper = ({ children }: { children: React.ReactNode }) => (
      <VersionRefIssuesProvider memoryMap={map}>{children}</VersionRefIssuesProvider>
    );
    const copy = renderHook(
      () => useRegisterVersionIssues({ ...map.addressBlocks[0].registers[0] }),
      { wrapper }
    );
    expect(copy.result.current.register).toEqual([]);
  });

  it('exposes the root issues through useMapVersionIssues', () => {
    const history = {
      registerSets: {
        h1: { addressBlocks: [{ name: 'B', baseAddress: 0, registers: [versionRegister(0)] }] },
      },
      versions: [{ version: '1.0', registerSet: 'h1' }],
    };
    const gone = mapOf([{ name: 'OTHER', offset: 0 }], history);
    const wrapper = ({ children }: { children: React.ReactNode }) => (
      <VersionRefIssuesProvider memoryMap={gone}>{children}</VersionRefIssuesProvider>
    );
    const { result } = renderHook(() => useMapVersionIssues(), { wrapper });
    expect(result.current).toHaveLength(1);
    expect(result.current[0].message).toContain('No version register');
  });
});

describe('register array selector diagnostics', () => {
  const banked = (selector: string) =>
    mapOf([
      {
        name: 'SEL',
        offset: 0,
        fields: [{ name: 'INDEX', bits: '[3:0]', access: 'read-write' }],
      },
      {
        name: 'CH',
        offset: 0x10,
        count: 4,
        stride: 16,
        selector,
        registers: [{ name: 'GAIN', offset: 0 }],
      },
    ]);

  it('adds the selector issues to the version issues, whatever the version context', () => {
    const map = banked('GONE.INDEX');
    for (const context of [{ status: 'none' } as VersionContext, resolved]) {
      const issues = computeVersionRefIssues(map, context);
      expect(issues).toHaveLength(1);
      expect(issues[0].code).toBe('selector.register');
      expect(issues[0].path).toEqual(['addressBlocks', 0, 'registers', 1]);
    }
  });

  it('reports nothing for a valid selector', () => {
    expect(computeVersionRefIssues(banked('SEL.INDEX'), { status: 'none' })).toEqual([]);
  });

  it('indexes the selector issue on the array register', () => {
    const map = banked('SEL.FIELD_THAT_IS_MISSING');
    const indexed = indexVersionRefIssues(map, computeVersionRefIssues(map, { status: 'none' }));
    const array = map.addressBlocks[0].registers[1];
    expect(indexed.registers.get(array)?.register.map((issue) => issue.code)).toEqual([
      'selector.field',
    ]);
    expect(indexed.registers.has(map.addressBlocks[0].registers[0])).toBe(false);
  });
});
