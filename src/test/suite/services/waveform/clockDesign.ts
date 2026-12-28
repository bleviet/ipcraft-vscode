/** Small designs for the tests of the clock domains. */
import type { WaveHierarchy, WaveSignalData } from '../../../../shared/messages/waveform';
import { ClockDomains } from '../../../../services/waveform/clockDomains';
import { CLOCK_LIMITS } from '../../../../services/waveform/clocks';
import { vector } from './streamSignals';

export type Changes = Array<[number, string]>;
/** By dotted path: the changes of a signal, or the path of the signal that it is an alias of. */
export type Design = Record<string, Changes | WaveSignalData | string>;

export const EDGES = 40;

/** Rises at `first`, then every `period`. */
export function clock(
  period: number,
  { first = period, edges = EDGES, levels = '01' } = {}
): Changes {
  const pulses = Array.from({ length: edges }, (_, i): Changes => {
    const rise = first + i * period;
    return [
      [rise, levels[1]],
      [rise + period / 2, levels[0]],
    ];
  });
  return [[0, levels[0]], ...pulses.flat()];
}

export const inverse = (changes: Changes): Changes =>
  changes.map(([time, bit]) => [time, bit === '1' ? '0' : '1']);
/** Changes at each of these times, and has a first value. */
export const at = (...times: number[]): Changes =>
  [0, ...times].map((time, i) => [time, String(i % 2).padStart(4, '0')]);
/** `count` times, `step` apart. */
export const every = (step: number, from: number, count: number) =>
  Array.from({ length: count }, (_, i) => from + i * step);

export function domainsIn(design: Design, limits = CLOCK_LIMITS) {
  const hierarchy: WaveHierarchy = { scopes: [], vars: [], enums: [] };
  const scopes = new Map<string, number>([['', -1]]);
  const scopeOf = (path: string): number => {
    if (!scopes.has(path)) {
      const parent = scopeOf(path.slice(0, Math.max(0, path.lastIndexOf('.'))));
      scopes.set(path, hierarchy.scopes.push({ name: path.split('.').pop()!, parent }) - 1);
    }
    return scopes.get(path)!;
  };
  const signals = new Map<number, WaveSignalData>();
  const ids = new Map<string, number>();
  for (const [path, content] of Object.entries(design)) {
    const dot = path.lastIndexOf('.');
    let signalId = ids.size;
    let width = 0;
    if (typeof content === 'string') {
      signalId = ids.get(content)!;
      width = hierarchy.vars.find((variable) => variable.signalId === signalId)!.width;
    } else {
      const data = Array.isArray(content) ? vector(signalId, content) : { ...content, signalId };
      signals.set(signalId, data);
      width = 'width' in data ? data.width : 0;
    }
    ids.set(path, signalId);
    hierarchy.vars.push({
      name: path.slice(dot + 1),
      scope: scopeOf(path.slice(0, dot)),
      signalId,
      width,
    });
  }
  const load = jest.fn((wanted: number[]) => wanted.map((id) => signals.get(id)!));
  const found = new ClockDomains(hierarchy, load, limits);
  const searched = load.mock.calls.flat(2);
  const answer = found.answer([...ids.values()]);
  const paths = [...ids.keys()];
  const nameOf = (index: number) => paths[answer.clocks[index].varIndex];
  return {
    load,
    found,
    /** The signals that were loaded to find the clocks. */
    searched,
    isIncomplete: answer.isIncomplete ?? false,
    clocks: answer.clocks.map(({ period }, i) => `${nameOf(i)} ${period}`),
    /** Such as `sure tb.clk rising 3/3`. */
    of: (path: string): string => {
      const domain = answer.domains.find(({ signalId }) => signalId === ids.get(path))!;
      switch (domain.kind) {
        case 'clock':
          return `clock ${nameOf(domain.clock)}`;
        case 'sure':
        case 'unsure':
          return `${domain.kind} ${nameOf(domain.clock)} ${domain.edge} ${domain.hits}/${domain.changes}`;
        default:
          return domain.kind;
      }
    },
  };
}
