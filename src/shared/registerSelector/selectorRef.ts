/** A parsed `selector: REGISTER.FIELD` reference. */
export interface SelectorRef {
  register: string;
  field: string;
}

const SELECTOR_PATTERN = /^([A-Za-z_][A-Za-z0-9_]*)\.([A-Za-z_][A-Za-z0-9_]*)$/;

/** Parses `REGISTER.FIELD`; null for any other text (the schema pattern). */
export function parseSelectorRef(text: string): SelectorRef | null {
  const match = SELECTOR_PATTERN.exec(text);
  return match ? { register: match[1], field: match[2] } : null;
}
