import type { WaveHierarchy } from '../../../../shared/messages/waveform';
import { createSignalSearch } from '../../../../webview/waveform/logic/signalSearch';

const hierarchy: WaveHierarchy = {
  scopes: [{ name: 'tb', parent: -1 }],
  vars: ['m_axi_awvalid_long', 'm_axi_awvalid', 'awv', 'clk'].map((name, signalId) => ({
    name,
    scope: 0,
    signalId,
    width: 1,
  })),
  enums: [],
};

describe('createSignalSearch', () => {
  const search = (query: string): [number[], boolean] => {
    const { nodes, isFuzzy } = createSignalSearch(hierarchy)(query);
    return [nodes.map(({ index }) => index), isFuzzy];
  };

  it('keeps exactly the exact matches when there are any', () => {
    expect(search('awv')).toEqual([[0, 1, 2], false]);
    expect(search('tb clk')).toEqual([[3], false]);
  });

  it('falls back to similar paths, the best first', () => {
    expect(search('axiawv')).toEqual([[1, 0], true]);
    expect(search('axi vld')).toEqual([[1, 0], true]);
  });

  it('finds a name that was pasted with its range', () => {
    expect(search('tb.m_axi_awvalid[31:0]')).toEqual([[0, 1], false]);
    expect(search('clk[0]')).toEqual([[3], false]);
  });

  it('is not fuzzy when nothing is similar either', () => {
    expect(search('xyz')).toEqual([[], false]);
  });
});
