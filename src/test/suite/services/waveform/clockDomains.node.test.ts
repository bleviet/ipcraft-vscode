/**
 * @jest-environment node
 *
 * The clocks and domains of real files.
 */
import * as path from 'path';
import { ClockDomains } from '../../../../services/waveform/clockDomains';
import { WaveformReader } from '../../../../services/waveform/WaveformReader';
import { fixture, wasm } from './readWaveform';

const example = (name: string) =>
  path.resolve(__dirname, '../../../../../examples/waveforms', name);

function domainsOf(file: string) {
  const reader = new WaveformReader(wasm, file);
  const { hierarchy } = reader.open();
  const pathOf = (scope: number): string =>
    scope < 0 ? '' : `${pathOf(hierarchy.scopes[scope].parent)}${hierarchy.scopes[scope].name}.`;
  const nameOf = (index: number) =>
    `${pathOf(hierarchy.vars[index].scope)}${hierarchy.vars[index].name}`;
  const { clocks, domains, isIncomplete } = new ClockDomains(hierarchy, (ids) =>
    reader.loadSignals(ids)
  ).answer(hierarchy.vars.map(({ signalId }) => signalId));
  expect(isIncomplete).toBeUndefined();
  const byId = new Map(domains.map((domain) => [domain.signalId, domain]));
  /** Such as `sure tb.clk rising 3/3`, by the path of the variable. */
  const texts = new Map(
    hierarchy.vars.map(({ signalId }, index) => {
      const domain = byId.get(signalId)!;
      const clock = 'clock' in domain ? ` ${nameOf(clocks[domain.clock].varIndex)}` : '';
      const hits = 'edge' in domain ? ` ${domain.edge} ${domain.hits}/${domain.changes}` : '';
      return [nameOf(index), `${domain.kind}${clock}${hits}`];
    })
  );
  return { clocks: clocks.map((c) => `${nameOf(c.varIndex)} ${c.period}`), texts };
}

describe('the clock domains of a simulation with five clocks', () => {
  const { clocks, texts } = domainsOf(fixture('clock-domains.fst'));

  it('has the clocks once each, also the one with an inverse', () => {
    expect(clocks.sort()).toEqual([
      'tb.clk_100 10000',
      'tb.clk_200 5000',
      'tb.clk_74 13468',
      'tb.clk_div4 40000',
      'tb.clk_gated 10000',
    ]);
    expect(texts.get('tb.clk_100_n')).toBe('clock tb.clk_100');
    expect(texts.get('tb.u_div4.clk')).toBe('clock tb.clk_div4');
  });

  it.each([
    // The asynchronous reset is the one miss.
    ['tb.u_200.count', 'sure tb.clk_200 rising 496/497'],
    ['tb.u_100.count', 'sure tb.clk_100 rising 248/249'],
    ['tb.u_74.count', 'sure tb.clk_74 rising 184/185'],
    ['tb.u_div4.count', 'sure tb.clk_div4 rising 62/63'],
    ['tb.u_gated.count', 'sure tb.clk_gated rising 149/150'],
    ['tb.count_200', 'sure tb.clk_200 rising 496/497'],
    ['tb.count_100', 'sure tb.clk_100 rising 248/249'],
    ['tb.count_div4', 'sure tb.clk_div4 rising 62/63'],
    ['tb.falling_100', 'sure tb.clk_100 falling 248/248'],
    ['tb.u_sync.meta', 'sure tb.clk_74 rising 63/63'],
    ['tb.u_sync.from_100', 'sure tb.clk_100 rising 61/62'],
    // It could be one of clk_100 with an enable.
    ['tb.count_gated', 'unsure tb.clk_gated rising 149/150'],
    ['tb.enable_100', 'unsure tb.clk_100 rising 1/1'],
    ['tb.mixed', 'mixed'],
    ['tb.delayed_100', 'none'],
    ['tb.rst_n', 'none'],
  ])('puts %s into its domain', (name, expected) => {
    expect(texts.get(name)).toBe(expected);
  });
});

describe.each(['bus_protocols.ghw', 'bus_protocols.fst'])('the clock domains of %s', (file) => {
  const { clocks, texts } = domainsOf(example(file));

  it('are right for all signals of the interfaces', () => {
    const [avalon, axi] = ['bus_protocols.avalon_clk', 'bus_protocols.axi_aclk'];
    expect(clocks).toEqual([`${avalon} 10000000`, `${axi} 8000000`]);
    const signals = [...texts].filter(
      ([name, text]) => /^bus_protocols\.u_/.test(name) && !/^(clock|constant)/.test(text)
    );
    const wrong = signals.filter(([name, text]) => {
      const clock = name.includes('u_avalon') ? avalon : axi;
      return !text.startsWith(`sure ${clock} rising`) && !/\.(reset|aresetn)$/.test(name);
    });
    expect(wrong).toEqual([]);
    expect(new Set(signals.map(([name]) => name)).size).toBeGreaterThanOrEqual(95);
  });

  it('say that the resets and the end of the test are not sure', () => {
    // It changes once, by accident on an edge of the other clock.
    expect(texts.get('bus_protocols.avalon_reset')).toBe(
      'unsure bus_protocols.axi_aclk rising 1/1'
    );
    expect(texts.get('bus_protocols.axi_aresetn')).toMatch(/^unsure/);
    expect(texts.get('bus_protocols.done')).toBe('mixed');
  });
});
