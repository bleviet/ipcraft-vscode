import type { WaveHierarchy } from '../../../../shared/messages/waveform';

/**
 * A file with the given variables in this order, as dotted paths; the signal ids are their places.
 * A range such as `[7:0]` can follow, which gives the width. `#` marks another module of the same
 * name: `tb.#u.a` is in the second `u` of `tb`.
 */
export function file(...paths: string[]): WaveHierarchy {
  const result: WaveHierarchy = { scopes: [], vars: [], enums: [] };
  const scopes = new Map<string, number>();
  for (const path of paths) {
    const [, names, range] = /^([^[]*)(\[.*\])?$/.exec(path)!;
    const parts = names.split('.');
    const name = parts.pop()!;
    let scope = -1;
    parts.forEach((part, depth) => {
      const key = parts.slice(0, depth + 1).join('.');
      if (!scopes.has(key)) {
        scopes.set(key, result.scopes.push({ name: part.replace(/#/g, ''), parent: scope }) - 1);
      }
      scope = scopes.get(key)!;
    });
    const signalId = result.vars.length;
    const [high, low = high] = (range ?? '0').match(/\d+/g)!.map(Number);
    const width = high - low + 1;
    result.vars.push({ name, scope, signalId, width, ...(range && { range }) });
  }
  return result;
}
