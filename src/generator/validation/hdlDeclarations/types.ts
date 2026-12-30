/**
 * The names that one entity or module header, or one record or struct, declares together. Or
 * `connections`: the port (or parameter) names that one instance connects by name.
 */
export interface HdlDeclaration {
  kind: 'entity' | 'module' | 'record' | 'struct' | 'connections';
  /** Name of the entity, module, record type or struct type (or variable); '' for connections. */
  name: string;
  /** Generics or parameters and then ports, or the members, as they are written. */
  members: string[];
}
