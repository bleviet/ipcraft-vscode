import { hdlLanguageFromPath } from '../utils/compilationOrder';

// One line each, because the notifications of VS Code do not keep line breaks.
const DECLARATIONS = {
  clock: 'clocks: [{ name: clk, direction: in }]',
  reset: 'resets: [{ name: rst, direction: in, polarity: activeHigh }]',
};

/**
 * The error for a core with a memory-mapped slave that declares no clock or no reset, if IPCraft
 * generates HDL for it: the built-in bus wrapper, registers and core need both. `ownPaths` are the
 * files that the user does not own, without simulation files. Undefined if there is no problem.
 */
export function missingClockResetError(
  context: Readonly<Record<string, unknown>>,
  ownPaths: readonly string[]
): string | undefined {
  const missing = [
    ...(context.has_clock ? [] : (['clock'] as const)),
    ...(context.has_reset ? [] : (['reset'] as const)),
  ];
  if (
    missing.length === 0 ||
    !context.has_memory_mapped_slave ||
    !ownPaths.some((path) => hdlLanguageFromPath(path) !== undefined)
  ) {
    return undefined;
  }
  const none = missing.map((kind) => `no ${kind}`).join(' and ');
  return (
    `The core has a memory-mapped slave, but the .ip.yml declares ${none}. The HDL that ` +
    `IPCraft generates for the slave needs a clock and a reset. ` +
    `Add to the .ip.yml:\n${missing.map((kind) => DECLARATIONS[kind]).join('\n')}\n` +
    `Or, if you write the HDL of the core yourself, use the scaffold pack 'builtin-minimal' and list ` +
    `your files with 'managed: false' in fileSets.`
  );
}
