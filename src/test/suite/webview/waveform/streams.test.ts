import type { WaveHierarchy } from '../../../../shared/messages/waveform';
import { findScopeInterfaces } from '../../../../webview/waveform/logic/groupPlan';
import type { WaveEntry, WaveSignal } from '../../../../webview/waveform/logic/rowEntries';
import { buildSignalTree } from '../../../../webview/waveform/logic/signalTree';
import {
  findClock,
  findStreams,
  streamFinder,
  streamsLike,
  streamSignals,
} from '../../../../webview/waveform/logic/streams';

/** Modules below `tb`, each with its variables; `name:8` has 8 bits. Signal ids start at 100. */
function setup(modules: Record<string, string>) {
  const hierarchy: WaveHierarchy = {
    scopes: [{ name: 'tb', parent: -1 }],
    vars: [],
    enums: [],
  };
  for (const [name, vars] of Object.entries(modules)) {
    const scope = hierarchy.scopes.push({ name, parent: 0 }) - 1;
    for (const each of vars.split(' ')) {
      const [varName, width = '1'] = each.split(':');
      const signalId = 100 + hierarchy.vars.length;
      hierarchy.vars.push({ name: varName, scope, signalId, width: Number(width) });
    }
  }
  const tree = buildSignalTree(hierarchy);
  const streams = findStreams(tree, findScopeInterfaces(tree));
  const idOf = (name: string): number =>
    hierarchy.vars.find((each) => each.name === name)!.signalId;
  return { tree, streams, idOf };
}

const AXIS = 'm_axis_tdata:64 m_axis_tvalid m_axis_tready m_axis_tlast m_axis_tuser:2';

describe('the streams of a file', () => {
  it('are named by module, prefix, bus and width', () => {
    const { streams } = setup({
      u_a: `aclk ${AXIS}`,
      u_b: 'clk valid ready data:32 startofpacket endofpacket',
      u_c: 'awaddr:32 awvalid awready wdata:32 wvalid wready bvalid bready',
    });
    expect(streams.map(({ message }) => message)).toEqual([
      { scope: 'tb.u_a', prefix: 'm_axis', bus: 'axi_stream', dataWidth: 64 },
      { scope: 'tb.u_b', prefix: '', bus: 'avalon_st', dataWidth: 32 },
    ]);
    expect(streams.map(({ index }) => index)).toEqual([0, 1]);
  });

  it('are alike with the same prefix, bus and width', () => {
    const { streams } = setup({
      u_a: AXIS,
      u_b: AXIS,
      u_c: AXIS.replace(/m_axis/g, 's_axis'),
      u_d: AXIS.replace(':64', ':32'),
      u_e: AXIS,
    });
    expect(streamsLike(streams, streams[1])).toEqual([0, 4]);
    expect(streamsLike(streams, streams[2])).toEqual([]);
  });
});

describe('the clock of a stream', () => {
  const clockOf = (vars: string, picked?: string) => {
    const { tree, streams, idOf } = setup({ u_a: vars });
    const { signalId, candidates } = findClock(tree, streams[0], picked);
    return { signalId, candidates: [...candidates.keys()], idOf };
  };

  it.each([
    ...['aclk', 'clk', 'ACLK', 'm_axis_aclk', 'm_axis_clk', 'clk_i'],
    ...['clock', 'Clock_in', 'M_AXIS_CLOCK'],
  ])('is found as %s', (name) => {
    const { signalId, candidates, idOf } = clockOf(`busy ${name} ${AXIS}`);
    expect(signalId).toBe(idOf(name));
    expect(candidates).toEqual([]);
  });

  it('is picked by the user among several', () => {
    const vars = `aclk m_axis_aclk s_axis_aclk ${AXIS}`;
    const { signalId, candidates } = clockOf(vars);
    expect(signalId).toBeUndefined();
    expect(candidates).toEqual(['tb.u_a.aclk', 'tb.u_a.m_axis_aclk']);
    const picked = clockOf(vars, 'tb.u_a.m_axis_aclk');
    expect(picked.signalId).toBe(picked.idOf('m_axis_aclk'));
    expect(clockOf(vars, 'tb.u_a.gone').signalId).toBeUndefined();
  });

  it('is picked by the user among several usual names', () => {
    expect(clockOf(`clock aclk ${AXIS}`).candidates).toEqual(['tb.u_a.aclk', 'tb.u_a.clock']);
  });

  it('is not the one that the module hands on', () => {
    const { signalId, idOf } = clockOf(`clk_o clk_i m_axis_aclk_out ${AXIS}`);
    expect(signalId).toBe(idOf('clk_i'));
  });

  it('is picked among the other variables of one bit when none has its name', () => {
    expect(clockOf(`ck150 count:8 ${AXIS}`).candidates).toEqual(['tb.u_a.ck150']);
    expect(clockOf(AXIS).candidates).toEqual([]);
  });
});

describe('the signals of a stream', () => {
  it('are those that decide about beats, and the words by port', () => {
    const { tree, streams, idOf } = setup({ u_a: `aclk aresetn ${AXIS}` });
    expect(streamSignals(tree, streams[0], 7)).toEqual({
      clock: 7,
      reset: { signalId: idOf('aresetn'), activeLow: true },
      valid: idOf('m_axis_tvalid'),
      ready: idOf('m_axis_tready'),
      last: idOf('m_axis_tlast'),
      ports: { tdata: idOf('m_axis_tdata'), tuser: idOf('m_axis_tuser') },
    });
  });

  it.each([
    ...['reset', 'rst', 'areset', 'arst', 'RST', 'rst_i', 'm_axis_areset', 'M_AXIS_RST_in'].map(
      (name): [string, boolean] => [name, false]
    ),
    ...['resetn', 'rstn', 'aresetn', 'arstn', 'reset_n', 'rst_n', 'areset_n', 'arst_n'].map(
      (name): [string, boolean] => [name, true]
    ),
    ...['RST_N', 'rst_n_i', 'm_axis_resetn', 'm_axis_arst_n_in'].map((name): [string, boolean] => [
      name,
      true,
    ]),
  ])('take %s as a reset, active low: %s', (name, activeLow) => {
    const { tree, streams, idOf } = setup({ u_a: `clk ${name} ${AXIS}` });
    expect(streamSignals(tree, streams[0], 1).reset).toEqual({ signalId: idOf(name), activeLow });
  });

  it.each(['first', 'burst', 'preset', 'rst_done', 'rst_cnt_n'])(
    'take no %s as a reset',
    (name) => {
      const { tree, streams } = setup({ u_a: `clk ${name} ${AXIS}` });
      expect(streamSignals(tree, streams[0], 1).reset).toBeUndefined();
    }
  );

  it.each([
    [`rst_o rst_n ${AXIS}`, 'rst_n'],
    [`reset_out resetn ${AXIS}`, 'resetn'],
    [`reset areset_n ${AXIS}`, 'areset_n'],
    ['areset_n reset_n avst_valid avst_data:8 avst_startofpacket', 'reset_n'],
    [`rst_o ${AXIS}`, undefined],
  ])('take the reset of the module from %s', (vars, name) => {
    const { tree, streams, idOf } = setup({ u_a: vars });
    expect(streamSignals(tree, streams[0], 1).reset?.signalId).toBe(name && idOf(name));
  });

  it('may lack ready, last and reset', () => {
    const { tree, streams } = setup({ u_a: 'clk tdata:8 tvalid' });
    const { ready, last, reset } = streamSignals(tree, streams[0], 1);
    expect([ready, last, reset]).toEqual([undefined, undefined, undefined]);
  });

  it('take the polarity of the reset from its name', () => {
    const avst = 'clk avst_valid avst_data:8 avst_startofpacket avst_endofpacket';
    const resetOf = (vars: string) => {
      const { tree, streams } = setup({ u_a: vars });
      return streamSignals(tree, streams[0], 1).reset?.activeLow;
    };
    expect(resetOf(`${avst} reset`)).toBe(false);
    expect(resetOf(`${avst} avst_reset`)).toBe(false);
    expect(resetOf(`${avst} aresetn reset`)).toBe(false);
    expect(resetOf(`reset aresetn ${AXIS}`)).toBe(true);
    expect(resetOf(`rst areset aresetn ${AXIS}`)).toBe(true);
    expect(resetOf(`${avst} rst_n reset`)).toBe(false);
  });
});

describe('the stream of an entry', () => {
  const { tree, streams } = setup({ u_a: `aclk ${AXIS}`, u_b: `aclk ${AXIS}` });
  const find = streamFinder(streams);
  const signal = (varIndex: number): WaveSignal => ({ kind: 'signal', varIndex, radix: 'hex' });
  const group = (...members: WaveEntry[]): WaveEntry => ({
    kind: 'group',
    id: 1,
    name: 'g',
    origin: null,
    isCollapsed: true,
    members,
  });
  const first = tree.vars[1];
  const second = tree.vars[2];

  it('is that of a port, a packet row, or a group with one stream only', () => {
    expect(find(signal(first[2]))).toBe(streams[0]);
    expect(find(signal(first[0]))).toBeUndefined();
    expect(find({ kind: 'packet', id: 1, stream: 1 })).toBe(streams[1]);
    expect(find({ kind: 'divider', id: 1, name: '' })).toBeUndefined();
    expect(find(group(signal(first[0]), signal(first[1]), signal(first[2])))).toBe(streams[0]);
    expect(find(group(signal(first[1]), group(signal(second[1]))))).toBeUndefined();
  });
});
