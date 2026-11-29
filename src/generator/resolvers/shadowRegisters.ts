import type { ContextResolver, ResolverInput, ContractDiagnostic } from './types';

const W1C_ACCESS = new Set(['write-1-to-clear', 'read-write-1-to-clear']);
const NON_READABLE_ACCESS = new Set([
  'write-only',
  'wo',
  'write-1-to-clear',
  'write-self-clearing',
]);
// Replace-on-write fields (and field-less registers) get a plain write `case` branch.
const REPLACE_ON_WRITE_ACCESS = new Set(['read-write', 'rw', 'write-only', 'wo']);
// Field-less registers with these accesses are readable from SW storage.
const READABLE_REGISTER_ACCESS = new Set([
  'read-write',
  'rw',
  'read-write-1-to-clear',
  'read-write-self-clearing',
]);

function getString(value: unknown): string {
  if (value === null || value === undefined) {
    return '';
  }
  if (typeof value === 'string') {
    return value;
  }
  if (typeof value === 'object' && 'value' in value) {
    return String((value as Record<string, unknown>).value);
  }
  return String(value);
}

/** A resolved `$version` field: a read-only literal, never stored and never a hardware input. */
const isConstantField = (field: Record<string, unknown>): boolean => field.is_constant === true;

/** Every field is constant, or a fieldless register carries a register-level `$version`. */
function isConstantRegister(reg: Record<string, unknown>): boolean {
  const fields = (reg.fields as Array<Record<string, unknown>>) ?? [];
  return fields.length > 0 ? fields.every(isConstantField) : reg.is_constant === true;
}

export interface ShadowRegisterResult {
  sw_registers: Array<Record<string, unknown>>;
  hw_registers: Array<Record<string, unknown>>;
  w1c_registers: Array<Record<string, unknown>>;
  sc_registers: Array<Record<string, unknown>>;
  cos_registers: Array<Record<string, unknown>>;
  mixed_registers: Array<Record<string, unknown>>;
  registers: Array<Record<string, unknown>>;
}

export interface ShadowValidationError {
  readonly field: string;
  readonly message: string;
}

/** Validate and compute all shadow register slices. Throws on CoS configuration errors. */
export function buildShadowRegisters(
  baseRegisters: readonly Record<string, unknown>[]
): ShadowRegisterResult {
  const swAccess = new Set([
    'read-write',
    'write-only',
    'rw',
    'wo',
    'read-write-1-to-clear',
    'write-1-to-clear',
    'read-write-self-clearing',
    'write-self-clearing',
  ]);
  const hwAccess = new Set(['read-only', 'ro']);
  const scAccess = new Set(['write-self-clearing', 'read-write-self-clearing']);

  const registers = baseRegisters as Array<Record<string, unknown>>;

  const swRegisters = registers.filter((reg) => {
    const fields = (reg.fields as Array<Record<string, unknown>>) ?? [];
    if (fields.length === 0) {
      return !hwAccess.has(getString(reg.access) || 'read-write');
    }
    return fields.some((f) => swAccess.has(getString(f.access) || 'read-write'));
  });
  const hwRegisters = registers.filter((reg) => {
    const fields = (reg.fields as Array<Record<string, unknown>>) ?? [];
    if (isConstantRegister(reg)) {
      return false;
    }
    if (fields.length === 0) {
      return hwAccess.has(getString(reg.access) || 'read-write');
    }
    // A register mixing constants with other fields is read-composed, not a `regs_in` record.
    return (
      !fields.some(isConstantField) &&
      fields.every((f) => hwAccess.has(getString(f.access) || 'read-write'))
    );
  });
  const w1cRegisters = registers.filter((reg) => {
    const fields = (reg.fields as Array<Record<string, unknown>>) ?? [];
    return fields.some((f) => W1C_ACCESS.has(getString(f.access)));
  });

  const scRegisters = registers.filter((reg) => {
    const fields = (reg.fields as Array<Record<string, unknown>>) ?? [];
    return fields.some((f) => scAccess.has(getString(f.access)));
  });

  const cosRegisters = registers
    .map((reg) => {
      const fields = (reg.fields as Array<Record<string, unknown>>) ?? [];
      const cosFields = fields
        .filter((f) => getString(f['monitorChangeOf']) !== '')
        .map((field) => {
          const targetName = getString(field['monitorChangeOf']);
          if (!W1C_ACCESS.has(getString(field.access))) {
            throw new Error(
              `Field "${getString(field.name)}" in register "${getString(reg.name)}" uses monitorChangeOf but access type "${getString(field.access)}" is not write-1-to-clear or read-write-1-to-clear.`
            );
          }
          const monitoredField =
            fields.find((f) => getString(f.name as string) === targetName) ?? null;
          if (!monitoredField) {
            throw new Error(
              `Field "${getString(field.name)}" in register "${getString(reg.name)}" references monitorChangeOf: "${targetName}" but no such field exists in the same register.`
            );
          }
          return { ...field, monitored_field: monitoredField };
        });

      if (cosFields.length === 0) {
        return null;
      }

      const seen = new Set<string>();
      const valFields = cosFields
        .map((cf) => cf.monitored_field)
        .filter((mf) => {
          if (!mf) {
            return false;
          }
          const n = getString(mf.name);
          if (seen.has(n)) {
            return false;
          }
          seen.add(n);
          return true;
        });

      return { ...reg, cos_fields: cosFields, val_fields: valFields };
    })
    .filter((r): r is NonNullable<typeof r> => r !== null);

  const cosRegNames = new Set(
    cosRegisters.map((r) => getString((r as Record<string, unknown>).name))
  );

  // mixed_registers owns the hardware value-port records required for RO
  // fields. Read composition is slightly broader: a stored register with
  // software-write-only fields also needs field-by-field packing so those
  // fields do not leak through a readable sibling.
  const mixedRegNames = new Set<string>();
  for (const reg of registers) {
    const fields = (reg.fields as Array<Record<string, unknown>>) ?? [];
    const hasHardwareValue = fields.some(
      (f) => !isConstantField(f) && hwAccess.has(getString(f.access) || 'read-write')
    );
    // Without a SW-writable field only a constant sibling makes the register read-composed.
    if (hasHardwareValue && (swRegisters.includes(reg) || fields.some(isConstantField))) {
      mixedRegNames.add(getString(reg.name));
    }
  }
  for (const name of cosRegNames) {
    mixedRegNames.add(name);
  }
  const readComposedRegNames = new Set(mixedRegNames);
  for (const reg of swRegisters) {
    const fields = (reg.fields as Array<Record<string, unknown>>) ?? [];
    if (fields.some((f) => NON_READABLE_ACCESS.has(getString(f.access) || 'read-write'))) {
      readComposedRegNames.add(getString(reg.name));
    }
  }
  for (const reg of registers) {
    const fields = (reg.fields as Array<Record<string, unknown>>) ?? [];
    if (fields.some(isConstantField) && !isConstantRegister(reg)) {
      readComposedRegNames.add(getString(reg.name));
    }
  }

  const cosValFieldsByName = new Map<string, Array<Record<string, unknown>>>();
  for (const reg of cosRegisters) {
    const r = reg as Record<string, unknown>;
    cosValFieldsByName.set(
      getString(r.name),
      (r.val_fields as Array<Record<string, unknown>>) ?? []
    );
  }

  const mixedRegisters = registers
    .filter((reg) => mixedRegNames.has(getString(reg.name)))
    .map((reg) => {
      const fields = (reg.fields as Array<Record<string, unknown>>) ?? [];
      const roFields = fields.filter(
        (f) => !isConstantField(f) && hwAccess.has(getString(f.access) || 'read-write')
      );
      const cosValFields = cosValFieldsByName.get(getString(reg.name)) ?? [];
      const seen = new Set<string>();
      const valFields: Array<Record<string, unknown>> = [];
      for (const f of [...roFields, ...cosValFields]) {
        const n = getString(f.name);
        if (!seen.has(n)) {
          seen.add(n);
          valFields.push(f);
        }
      }
      return {
        name: reg.name,
        offset: reg.offset,
        access: reg.access,
        description: reg.description,
        reset_value: reg.reset_value,
        is_constant: reg.is_constant,
        version_ref: reg.version_ref,
        fields: reg.fields,
        val_fields: valFields,
        ...(reg.array !== undefined ? { array: reg.array } : {}),
      };
    });

  const annotatedW1cRegisters = w1cRegisters.map((reg) => {
    const fields = (reg.fields as Array<Record<string, unknown>>) ?? [];
    return {
      ...reg,
      fields: fields.map((field) => ({
        ...field,
        is_cos: getString(field['monitorChangeOf']) !== '',
      })),
    };
  });

  const annotatedRegisters = registers.map((reg) => {
    const fields = (reg.fields as Array<Record<string, unknown>>) ?? [];
    const regAccess = getString(reg.access) || 'read-write';
    const writeFields = fields.filter((f) =>
      REPLACE_ON_WRITE_ACCESS.has(getString(f.access) || 'read-write')
    );
    const hasFields = fields.length > 0;
    let readSource: 'composed' | 'regs_in' | 'regs' | 'constant' | 'none' = 'none';
    if (isConstantRegister(reg)) {
      readSource = 'constant';
    } else if (readComposedRegNames.has(getString(reg.name))) {
      readSource = 'composed';
    } else if (hwRegisters.includes(reg)) {
      readSource = 'regs_in';
    } else if (
      swRegisters.includes(reg) &&
      (hasFields || READABLE_REGISTER_ACCESS.has(regAccess))
    ) {
      readSource = 'regs';
    }
    return {
      ...reg,
      has_cos_fields: cosRegNames.has(getString(reg.name)),
      has_mixed_fields: readComposedRegNames.has(getString(reg.name)),
      write_fields: writeFields,
      needs_write_branch: hasFields
        ? writeFields.length > 0
        : REPLACE_ON_WRITE_ACCESS.has(regAccess),
      read_source: readSource,
    };
  });

  return {
    registers: annotatedRegisters,
    sw_registers: swRegisters,
    hw_registers: hwRegisters,
    w1c_registers: annotatedW1cRegisters,
    sc_registers: scRegisters,
    cos_registers: cosRegisters,
    mixed_registers: mixedRegisters,
  };
}

export function validateShadowRegisters(
  baseRegisters: readonly Record<string, unknown>[]
): readonly ContractDiagnostic[] {
  const diagnostics: ContractDiagnostic[] = [];
  for (const reg of baseRegisters) {
    const fields = (reg.fields as Array<Record<string, unknown>>) ?? [];
    for (const field of fields) {
      const targetName = getString(field['monitorChangeOf']);
      if (!targetName) {
        continue;
      }
      if (!W1C_ACCESS.has(getString(field.access))) {
        diagnostics.push({
          field: `${getString(reg.name)}.${getString(field.name)}`,
          message: `monitorChangeOf requires write-1-to-clear or read-write-1-to-clear access, got "${getString(field.access)}"`,
        });
      }
      const exists = fields.some((f) => getString(f.name) === targetName);
      if (!exists) {
        diagnostics.push({
          field: `${getString(reg.name)}.${getString(field.name)}`,
          message: `monitorChangeOf: "${targetName}" — no such field in register`,
        });
      }
    }
  }
  return diagnostics;
}

export const shadowRegistersResolver: ContextResolver = {
  name: 'shadowRegisters',

  resolve({ registers }: ResolverInput): Record<string, unknown> {
    const result = buildShadowRegisters(registers);
    return result as unknown as Record<string, unknown>;
  },
};
