import type { WaveHierarchy } from '../../../../shared/messages/waveform';
import {
  nextHierarchy,
  NOT_IN_RUN,
  type RunHierarchy,
} from '../../../../webview/waveform/logic/nextRun';
import { createSignalSearch } from '../../../../webview/waveform/logic/signalSearch';
import {
  allVars,
  buildSignalTree,
  flattenTree,
  scopePath,
} from '../../../../webview/waveform/logic/signalTree';
import { file } from './runFiles';

const runs = (...files: WaveHierarchy[]): RunHierarchy => files.reduce(nextHierarchy);

const pathOf = (hierarchy: WaveHierarchy, index: number): string => {
  const { name, scope } = hierarchy.vars[index];
  return scope === -1 ? name : `${scopePath(hierarchy, scope)}.${name}`;
};
/** The variables by index: their path, and where in the file they are now. */
const shown = (hierarchy: WaveHierarchy): string[] =>
  hierarchy.vars.map(({ signalId }, index) =>
    signalId === NOT_IN_RUN
      ? `${pathOf(hierarchy, index)} -`
      : `${pathOf(hierarchy, index)} ${signalId}`
  );
/** The variables that the tree has, in its order. */
const inTree = (hierarchy: RunHierarchy): string[] =>
  allVars(buildSignalTree(hierarchy)).map((index) => pathOf(hierarchy, index));

describe('the hierarchy of the next run', () => {
  it('has the same indices when nothing changed', () => {
    const first = file('top', 'tb.clk', 'tb.u_a.x', 'tb.u_b.x');
    const again = file('top', 'tb.clk', 'tb.u_a.x', 'tb.u_b.x');
    expect(runs(first, again)).toEqual(again);
  });

  it('keeps the indices in another order, with the signals of the new file', () => {
    const next = runs(
      file('tb.u_a.x', 'tb.u_a.y', 'tb.u_b.x'),
      file('tb.u_b.x', 'tb.u_a.y', 'tb.u_a.x')
    );
    expect(shown(next)).toEqual(['tb.u_a.x 2', 'tb.u_a.y 1', 'tb.u_b.x 0']);
    expect(inTree(next)).toEqual(['tb.u_b.x', 'tb.u_a.y', 'tb.u_a.x']);
  });

  it('puts new ones behind the others, but in the tree where the file has them', () => {
    const next = runs(file('b', 'tb.u_b.x'), file('a', 'b', 'tb.u_a.x', 'tb.u_a.u.x', 'tb.u_b.x'));
    expect(shown(next)).toEqual(['b 1', 'tb.u_b.x 4', 'a 0', 'tb.u_a.x 2', 'tb.u_a.u.x 3']);
    // As always scopes come before variables.
    expect(inTree(next)).toEqual(['tb.u_a.u.x', 'tb.u_a.x', 'tb.u_b.x', 'a', 'b']);
  });

  it('keeps those that are gone out of the tree and the search', () => {
    const next = runs(file('tb.clk', 'tb.u_a.x', 'tb.u_b.x'), file('tb.u_b.x'));
    expect(shown(next)).toEqual(['tb.clk -', 'tb.u_a.x -', 'tb.u_b.x 0']);
    expect(inTree(next)).toEqual(['tb.u_b.x']);
    const tree = buildSignalTree(next);
    const nodes = flattenTree(tree, new Set(next.scopes.keys()));
    expect(nodes.filter(({ kind }) => kind === 'scope')).toHaveLength(2);
    const search = createSignalSearch(next);
    expect(search('x').nodes.map(({ index }) => index)).toEqual([2]);
    expect(search('tb.u_a').nodes).toEqual([]);
    expect(search('tbx')).toMatchObject({ nodes: [{ index: 2 }], isFuzzy: true });
  });

  it('gives those that come back their index again, also after several runs', () => {
    const next = runs(
      file('tb.a', 'tb.u.b', 'tb.c'),
      file('tb.c'),
      file('tb.d', 'tb.c'),
      file('tb.u.b', 'tb.d', 'tb.a')
    );
    expect(shown(next)).toEqual(['tb.a 2', 'tb.u.b 0', 'tb.c -', 'tb.d 1']);
    expect(next.scopes).toHaveLength(2);
  });

  it('takes a scope with another name for another one', () => {
    const next = runs(file('tb.u_a.x', 'tb.clk'), file('tb.u_b.x', 'tb.clk'));
    expect(shown(next)).toEqual(['tb.u_a.x -', 'tb.clk 1', 'tb.u_b.x 0']);
  });

  it('keeps a variable with another width or type', () => {
    const after = file('tb.data[15:0]');
    expect(runs(file('tb.data[7:0]'), after).vars).toEqual(after.vars);
  });

  it('tells variables of one name apart by their order', () => {
    expect(shown(runs(file('a', 'a', 'b'), file('b', 'a', 'a', 'a')))).toEqual([
      ...['a 1', 'a 2', 'b 0', 'a 3'],
    ]);
    expect(shown(runs(file('a', 'a'), file('a'), file('a', 'a')))).toEqual(['a 0', 'a 1']);
  });

  it('tells the bits of a split vector apart by their range', () => {
    const next = runs(file('d[1]', 'd[0]'), file('d[3]', 'd[2]', 'd[1]', 'd[0]'));
    expect(shown(next)).toEqual(['d 2', 'd 3', 'd 0', 'd 1']);
    expect(shown(runs(file('d[1:0]', 'd[7:4]'), file('d[7:4]', 'd[3:0]')))).toEqual(['d 1', 'd 0']);
  });

  it('knows a bit of a vector also as a name without a range', () => {
    const before = file('mem[1]', 'mem[2]');
    const after: WaveHierarchy = {
      ...{ scopes: [], enums: [] },
      vars: ['mem[2]', 'mem[1]'].map((name, signalId) => ({ name, scope: -1, signalId, width: 1 })),
    };
    expect(shown(nextHierarchy(before, after))).toEqual(['mem[1] 1', 'mem[2] 0']);
  });

  it('tells modules of one name apart by their order', () => {
    const next = runs(file('tb.u.a', 'tb.#u.a'), file('tb.u.b', 'tb.u.a', 'tb.#u.a', 'tb.##u.a'));
    expect(shown(next)).toEqual(['tb.u.a 1', 'tb.u.a 2', 'tb.u.b 0', 'tb.u.a 3']);
  });

  it('names the same path by every index, whatever the runs have', () => {
    let seed = 7;
    const random = (limit: number): number => {
      seed = (seed * 1103515245 + 12345) % 2147483648;
      return Math.floor((seed / 2147483648) * limit);
    };
    /** Some files have modules of one name. */
    let hasTwins = false;
    const twin = (): string => '#'.repeat(random(hasTwins ? 2 : 1));
    const randomPath = (): string =>
      Array.from({ length: random(3) }, () => `${twin()}u${random(3)}`)
        .concat(`v${random(4)}${['', '[0]', '[1:0]'][random(3)]}`)
        .join('.');
    for (let round = 0; round < 300; round++) {
      hasTwins = round % 2 === 1;
      let hierarchy: RunHierarchy = file(...Array.from({ length: random(20) }, randomPath));
      for (let run = 0; run < 4; run++) {
        const next = file(...Array.from({ length: random(20) }, randomPath));
        const before = hierarchy.vars.map((_, index) => pathOf(hierarchy, index));
        hierarchy = nextHierarchy(hierarchy, next);
        const paths = hierarchy.vars.map((_, index) => pathOf(hierarchy, index));
        expect(paths.slice(0, before.length)).toEqual(before);
        // Every variable of the file has one index, which names its path.
        const present = hierarchy.vars.filter(({ signalId }) => signalId !== NOT_IN_RUN);
        expect(present.map(({ signalId }) => signalId).sort((a, b) => a - b)).toEqual([
          ...next.vars.keys(),
        ]);
        hierarchy.vars.forEach(({ signalId }, index) => {
          if (signalId !== NOT_IN_RUN) {
            expect(paths[index]).toBe(pathOf(next, signalId));
          }
        });
        if (!hasTwins) {
          const nextPaths = next.vars.map((_, index) => pathOf(next, index));
          new Set(paths).forEach((path) => {
            // One gets a new index only when all of its path are in use.
            const count = (all: string[]): number => all.filter((each) => each === path).length;
            expect(count(paths)).toBe(Math.max(count(before), count(nextPaths)));
          });
        }
        hierarchy.scopes.forEach(({ parent }, index) => expect(parent).toBeLessThan(index));
        expect(inTree(hierarchy).length).toBe(next.vars.length);
      }
    }
  });
});
