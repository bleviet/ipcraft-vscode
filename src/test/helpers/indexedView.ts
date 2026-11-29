/**
 * Completes a hand-built template context for the built-in HDL templates, which read the register
 * lists from `indexed` and the arrays from `register_arrays`: with no array rendered with array
 * types, `indexed` is the flat lists.
 */
export function withIndexedView<T extends Record<string, unknown>>(context: T): T {
  const list = (key: string): unknown => context[key] ?? [];
  return {
    register_array_style: 'flat',
    register_arrays: [],
    indexed: {
      registers: list('registers'),
      sw_registers: list('sw_registers'),
      hw_registers: list('hw_registers'),
      w1c_registers: list('w1c_registers'),
      sc_registers: list('sc_registers'),
      cos_registers: list('cos_registers'),
      mixed_registers: list('mixed_registers'),
    },
    ...context,
  };
}
