/** The names that one entity or module header, or one record or struct, declares together. */
export interface HdlDeclaration {
  kind: 'entity' | 'module' | 'record' | 'struct';
  /** Name of the entity, module, record type or struct type (or variable). */
  name: string;
  /** Generics or parameters and then ports, or the members, as they are written. */
  members: string[];
}
