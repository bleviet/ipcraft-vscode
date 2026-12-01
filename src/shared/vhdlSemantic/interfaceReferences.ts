/**
 * Finds the uses of an entity's ports and generics inside its own declaration and its
 * architectures, for semantic highlighting. A TextMate grammar cannot do this: it has no
 * memory of which names an entity declared.
 *
 * Limitations, by design (no symbol table):
 * - A subprogram parameter or local variable with the same name as a port is still reported as
 *   the port; shadowing is not modelled.
 * - Architectures of an entity that is declared in another file produce no references.
 * - A formal with an index or slice before `=>` (`data(3 downto 0) => x`) is not excluded.
 */
import { lexVhdl, type VhdlToken } from './lexVhdl';

export type VhdlInterfaceKind = 'port' | 'generic';

export interface VhdlInterfaceReference {
  offset: number;
  length: number;
  kind: VhdlInterfaceKind;
}

interface DesignUnit {
  kind: 'entity' | 'architecture' | 'other';
  /** Lowercase entity name: the unit's own name for an entity, the entity it implements for an architecture. */
  entityKey: string;
  /** Token index of the unit's first keyword. */
  start: number;
  /** Token index one past the unit (the next design unit's start, or the token count). */
  end: number;
}

type InterfaceNames = Map<string, VhdlInterfaceKind>;

const CLASS_KEYWORDS = new Set(['signal', 'constant', 'variable', 'file']);
/** Interface elements that declare types, subprograms or packages rather than objects. */
const NO_OBJECT_KEYWORDS = new Set(['type', 'function', 'procedure', 'package', 'impure', 'pure']);

const isIdent = (token: VhdlToken | undefined, key?: string): boolean =>
  token?.kind === 'ident' && (key === undefined || token.key === key);

/** Design-unit starts: `entity N is`, `architecture A of N`, `package [body] N is`, `configuration N of`, `context N is`. */
function findDesignUnits(tokens: VhdlToken[]): DesignUnit[] {
  const units: DesignUnit[] = [];
  const open = (kind: DesignUnit['kind'], entityKey: string, start: number): void => {
    if (units.length > 0) {
      units[units.length - 1].end = start;
    }
    units.push({ kind, entityKey, start, end: tokens.length });
  };
  for (let i = 0; i < tokens.length; i++) {
    const t = tokens[i];
    if (t.kind !== 'ident') {
      continue;
    }
    const a = tokens[i + 1];
    const b = tokens[i + 2];
    switch (t.key) {
      case 'entity':
        if (isIdent(a) && isIdent(b, 'is')) {
          open('entity', a.key, i);
        }
        break;
      case 'architecture':
        if (isIdent(a) && isIdent(b, 'of') && isIdent(tokens[i + 3])) {
          open('architecture', tokens[i + 3].key, i);
        }
        break;
      case 'package':
        if (
          (isIdent(a, 'body') && isIdent(b) && isIdent(tokens[i + 3], 'is')) ||
          // `package p is new ...` is an instantiation (an interface element of a generic list too).
          (isIdent(a) && isIdent(b, 'is') && !isIdent(tokens[i + 3], 'new'))
        ) {
          open('other', '', i);
        }
        break;
      case 'configuration':
        if (isIdent(a) && isIdent(b, 'of')) {
          open('other', '', i);
        }
        break;
      case 'context':
        if (isIdent(a) && isIdent(b, 'is')) {
          open('other', '', i);
        }
        break;
      default:
        break;
    }
  }
  return units;
}

/** Records the names an interface element declares: `[class] a, b : mode type ...`. */
function addElementNames(
  tokens: VhdlToken[],
  from: number,
  to: number,
  kind: VhdlInterfaceKind,
  names: InterfaceNames
): void {
  let i = from;
  const first = tokens[i];
  if (i >= to || !isIdent(first)) {
    return;
  }
  if (NO_OBJECT_KEYWORDS.has(first.key)) {
    return;
  }
  if (CLASS_KEYWORDS.has(first.key)) {
    i++;
  }
  const found: string[] = [];
  while (i < to && isIdent(tokens[i])) {
    found.push(tokens[i].key);
    i++;
    const next = i < to ? tokens[i] : undefined;
    if (next?.kind === 'comma') {
      i++;
    } else if (next?.kind === 'colon') {
      found.forEach((key) => names.set(key, kind));
      return;
    } else {
      return;
    }
  }
}

/** Parses the list opened by `tokens[open]`; returns the index after its closing paren (or `limit`). */
function parseInterfaceList(
  tokens: VhdlToken[],
  open: number,
  limit: number,
  kind: VhdlInterfaceKind,
  names: InterfaceNames
): number {
  let depth = 1;
  let elementStart = open + 1;
  for (let i = open + 1; i < limit; i++) {
    const t = tokens[i];
    if (t.kind === 'lparen') {
      depth++;
    } else if (t.kind === 'rparen') {
      depth--;
      if (depth === 0) {
        addElementNames(tokens, elementStart, i, kind, names);
        return i + 1;
      }
    } else if (t.kind === 'semi' && depth === 1) {
      addElementNames(tokens, elementStart, i, kind, names);
      elementStart = i + 1;
    }
  }
  addElementNames(tokens, elementStart, limit, kind, names);
  return limit;
}

/** Ports and generics declared in the header of the entity `unit`. */
function parseEntityHeader(tokens: VhdlToken[], unit: DesignUnit): InterfaceNames {
  const names: InterfaceNames = new Map();
  for (let i = unit.start + 3; i < unit.end; i++) {
    const t = tokens[i];
    if (t.kind !== 'ident') {
      continue;
    }
    if (t.key === 'begin' || t.key === 'end') {
      break;
    }
    if ((t.key === 'generic' || t.key === 'port') && tokens[i + 1]?.kind === 'lparen') {
      const kind: VhdlInterfaceKind = t.key === 'port' ? 'port' : 'generic';
      i = parseInterfaceList(tokens, i + 1, unit.end, kind, names) - 1;
    }
  }
  return names;
}

function collectReferences(
  tokens: VhdlToken[],
  unit: DesignUnit,
  names: InterfaceNames,
  out: VhdlInterfaceReference[]
): void {
  for (let i = unit.start; i < unit.end; i++) {
    const t = tokens[i];
    if (t.kind !== 'ident') {
      continue;
    }
    const kind = names.get(t.key);
    if (kind === undefined) {
      continue;
    }
    const prev = tokens[i - 1];
    if (prev !== undefined && (prev.kind === 'dot' || prev.kind === 'tick')) {
      continue; // selected name or attribute designator
    }
    if (tokens[i + 1]?.kind === 'arrow') {
      continue; // formal of an association: scoped by the grammar
    }
    out.push({ offset: t.offset, length: t.length, kind });
  }
}

/** Sorted, non-overlapping references to the ports and generics of every entity declared in `text`. */
export function findVhdlInterfaceReferences(text: string): VhdlInterfaceReference[] {
  const tokens = lexVhdl(text);
  const units = findDesignUnits(tokens);
  const byEntity = new Map<string, InterfaceNames>();
  const own = new Map<DesignUnit, InterfaceNames>();
  for (const unit of units) {
    if (unit.kind === 'entity') {
      const names = parseEntityHeader(tokens, unit);
      own.set(unit, names);
      byEntity.set(unit.entityKey, names);
    }
  }
  const references: VhdlInterfaceReference[] = [];
  for (const unit of units) {
    const names = unit.kind === 'entity' ? own.get(unit) : byEntity.get(unit.entityKey);
    if (unit.kind !== 'other' && names !== undefined && names.size > 0) {
      collectReferences(tokens, unit, names, references);
    }
  }
  return references;
}
