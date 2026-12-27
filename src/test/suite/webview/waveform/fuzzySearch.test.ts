import type { WaveHierarchy } from '../../../../shared/messages/waveform';
import { createFuzzySearch } from '../../../../webview/waveform/logic/fuzzySearch';
import { searchPaths } from '../../../../webview/waveform/logic/signalTree';

const createSearch = (hierarchy: WaveHierarchy) =>
  createFuzzySearch(hierarchy, searchPaths(hierarchy));

/** The name of a path is what follows its last dot; the rest is one scope. */
const search = (query: string, paths: string[]): string[] => {
  const parts = paths.map((path) => [path.lastIndexOf('.'), path] as const);
  const scopes = parts.map(([dot, path]) => ({ name: path.slice(0, dot), parent: -1 }));
  const vars = parts.map(([dot, path], index) => ({
    name: path.slice(dot + 1),
    scope: index,
    signalId: index,
    width: 1,
  }));
  return createSearch({ scopes, vars, enums: [] })(query).map((index) => paths[index]);
};

describe('createFuzzySearch', () => {
  it('finds the letters in order, with gaps, in any case and without the spaces', () => {
    const paths = ['tb.m_axi_awvalid', 'tb.m_axi_awready', 'tb.vwa'];
    expect(search('axiawv', paths)).toEqual(['tb.m_axi_awvalid']);
    expect(search('AXI  aw V', paths)).toEqual(['tb.m_axi_awvalid']);
    expect(search('axiq', paths)).toEqual([]);
    expect(search('tbtb', paths)).toEqual([]);
  });

  it.each([
    ['letters in the name', 'cnt', ['c_n.t', 'a.xcxnxt']],
    ['letters at the start of a word', 'wv', ['a.lowave', 'a.lo_w_v']],
    ['a capital after a small letter', 'wv', ['a.xwxxv', 'a.xWxxV']],
    ['a letter after a digit', 'ab', ['a.xaxxb', 'a.3ax2b']],
    ['a letter after a bracket', 'ab', ['a.xaxxbx', 'a.xax[b]']],
    ['letters next to each other', 'abc', ['a.xaxbxc', 'a.xabxxc']],
    ['a shorter name', 'ac', ['a.abcde', 'a.abc']],
    ['a shorter name, not a shorter path', 'ac', ['a.abcde', 'long.scope.abc']],
  ])('prefers %s', (_, query, [worse, better]) => {
    expect(search(query, [worse, better])).toEqual([better, worse]);
    expect(search(query, [better, worse])).toEqual([better, worse]);
  });

  it('rates the best way to find the letters, neither the first nor the last one', () => {
    const paths = ['x.axb', 'x.xa_ab_xb'];
    expect(search('ab', paths)).toEqual(['x.xa_ab_xb', 'x.axb']);
  });

  it('goes on from scope to scope and finds variables outside any', () => {
    const variable = (name: string, scope: number) => ({ name, scope, signalId: 0, width: 1 });
    const find = createSearch({
      scopes: [
        { name: 'tb', parent: -1 },
        { name: 'u_fifo', parent: 0 },
        { name: 'u_core', parent: 0 },
      ],
      vars: [variable('en', 1), variable('en', 2), variable('tb_fifo_en', -1), variable('en', -1)],
      enums: [],
    });
    expect(find('tbfien')).toEqual([2, 0]);
    expect(find('b.u.e')).toEqual([0, 1]);
  });

  it('keeps the order of the paths among equally good ones', () => {
    expect(search('ac', ['b.abc', 'a.abc', 'c.axc'])).toEqual(['b.abc', 'a.abc', 'c.axc']);
  });

  it('copes with letters whose lowercase form is longer', () => {
    expect(search('ic', ['a.İbc'])).toEqual(['a.İbc']);
  });
});
