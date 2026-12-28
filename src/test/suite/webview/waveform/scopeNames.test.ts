import type { WaveHierarchy } from '../../../../shared/messages/waveform';
import { uniqueScopeNames } from '../../../../webview/waveform/logic/scopeNames';

/** Scopes as [name, parent]; one variable for each number in `scopesOfVars`. */
const design = (scopes: [string, number][], scopesOfVars: number[]): WaveHierarchy => ({
  scopes: scopes.map(([name, parent]) => ({ name, parent })),
  vars: scopesOfVars.map((scope, signalId) => ({
    name: `v${signalId}`,
    scope,
    signalId,
    width: 1,
  })),
  enums: [],
});
const names = (hierarchy: WaveHierarchy) =>
  Object.fromEntries([...uniqueScopeNames(hierarchy)].sort(([a], [b]) => a - b));

describe('the names of scopes', () => {
  it('puts parents in front until the name is unique', () => {
    const hierarchy = design(
      [
        ['tb', -1],
        ['u_video', 0],
        ['u_axi4_stream', 1],
        ['u_audio', 0],
        ['u_axi4_stream', 3],
        ['u_fifo', 1],
      ],
      [0, 2, 4, 5]
    );
    expect(names(hierarchy)).toEqual({
      0: 'tb',
      2: 'u_video.u_axi4_stream',
      4: 'u_audio.u_axi4_stream',
      5: 'u_fifo',
    });
  });

  it('takes no more parents than each scope needs', () => {
    // a.x.f, b.x.f, b.y.f
    const hierarchy = design(
      [
        ['a', -1],
        ['x', 0],
        ['f', 1],
        ['b', -1],
        ['x', 3],
        ['f', 4],
        ['y', 3],
        ['f', 6],
      ],
      [2, 5, 7]
    );
    expect(names(hierarchy)).toEqual({ 2: 'a.x.f', 5: 'b.x.f', 7: 'y.f' });
  });

  it('ignores scopes without variables of their own', () => {
    const hierarchy = design(
      [
        ['f', -1],
        ['g', 0],
        ['f', 1],
      ],
      [2, -1]
    );
    expect(names(hierarchy)).toEqual({ 2: 'f' });
  });

  it('ends at the full path, also when two scopes share it', () => {
    const hierarchy = design(
      [
        ['f', -1],
        ['f', 0],
        ['g', -1],
        ['g', -1],
      ],
      [0, 1, 2, 3]
    );
    expect(names(hierarchy)).toEqual({ 0: 'f', 1: 'f.f', 2: 'g', 3: 'g' });
  });

  it('names 100 000 scopes with the same name', () => {
    const count = 100000;
    const scopes = Array.from({ length: count }, (_, i): [string, number][] => [
      [`u_${i}`, -1],
      ['u_bus', 2 * i],
    ]).flat();
    const vars = Array.from({ length: count }, (_, i) => 2 * i + 1);
    const unique = uniqueScopeNames(design(scopes, vars));
    expect(new Set(unique.values()).size).toBe(count);
    expect(unique.get(1)).toBe('u_0.u_bus');
  });
});
