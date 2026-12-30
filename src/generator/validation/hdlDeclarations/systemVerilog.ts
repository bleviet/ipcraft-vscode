/**
 * The names declared by the module headers and structs of a SystemVerilog file, and the ports or
 * parameters that each instance connects by name. Unlike the parsers in src/parser it reports every
 * name, also one that is a reserved word or occurs twice.
 * What it cannot read safely (macros, conditional compilation) is left out. Pure.
 */
import type { HdlDeclaration } from './types';

interface Token {
  /** `unsafe`: a compiler directive, or any token whose compilation depends on a macro. */
  kind: 'word' | 'symbol' | 'other' | 'unsafe';
  text: string;
}

const TOKEN = new RegExp(
  [
    String.raw`(?<skip>\s+|//[^\n]*|/\*[\s\S]*?\*/|\(\*(?!\s*\))[\s\S]*?\*\)|` +
      '`define' +
      String.raw`\b(?:\\\r?\n|[^\n])*)`,
    '(?<directive>`\\w*)',
    String.raw`(?<other>"(?:\\[\s\S]|[^"\\])*"|\\\S+|\d[\w.]*|'(?:[sS]?[bodhBODH]\s*[\w?]+|[01xzXZ]\b))`,
    String.raw`(?<word>[A-Za-z_$][\w$]*)`,
    String.raw`(?<symbol>\S)`,
  ].join('|'),
  'g'
);
/** The macro of an include guard, which is not a condition: `ifndef X, `define X. */
const INCLUDE_GUARD = /^`ifndef\s+(\w+)\s+`define\s+\1\b/;

/** The tokens without comments, attributes, and macro definitions. */
function lex(source: string): Token[] {
  const tokens: Token[] = [];
  // For each open `ifdef or `ifndef: whether it is a condition.
  const conditions: boolean[] = [];
  for (const match of source.matchAll(TOKEN)) {
    const { skip, directive, other, word } = match.groups!;
    const text = match[0];
    if (skip !== undefined) {
      continue;
    }
    if (directive === '`ifdef' || directive === '`ifndef') {
      conditions.push(!INCLUDE_GUARD.test(source.slice(match.index, match.index + 1000)));
    } else if (directive === '`else' || directive === '`elsif') {
      conditions[conditions.length - 1] = true;
    } else if (directive === '`endif') {
      conditions.pop();
    }
    const kind = other !== undefined ? 'other' : word !== undefined ? 'word' : 'symbol';
    const isUnsafe = directive !== undefined || conditions.includes(true);
    tokens.push({ kind: isUnsafe ? 'unsafe' : kind, text });
  }
  return tokens;
}

const OPEN = new Set(['(', '[', '{']);
const CLOSE = new Set([')', ']', '}']);

/** The name that an element such as `input logic [7:0] a [2] = '0` declares. */
function nameOf(element: Token[]): string | undefined {
  const assignment = element.findIndex((token) => token.text === '=');
  const declaration = assignment < 0 ? element : element.slice(0, assignment);
  const last = declaration[declaration.length - 1];
  // `.name(expression)` is not a declaration.
  return last?.kind === 'word' && declaration[declaration.length - 2]?.text !== '.'
    ? last.text
    : undefined;
}

const namesOf = (elements: Token[][]): string[] =>
  elements.map(nameOf).filter((name): name is string => name !== undefined);

export function svDeclarations(source: string): HdlDeclaration[] {
  if (source.includes('`begin_keywords')) {
    return []; // Another version of the language with other reserved words.
  }
  const tokens = lex(source);
  const is = (at: number, text: string) =>
    tokens[at]?.text === text && tokens[at].kind !== 'unsafe';
  const isWord = (at: number) => tokens[at]?.kind === 'word';
  const isMacro = (at: number) => tokens[at]?.kind === 'unsafe';

  /**
   * The elements of the list that the bracket at `open` starts, without what they have in brackets,
   * and the index after the list.
   */
  const readList = (open: number, separators: string) => {
    const elements: Token[][] = [[]];
    let depth = 0;
    for (let i = open; i < tokens.length && tokens[i].kind !== 'unsafe'; i++) {
      const token = tokens[i];
      const isSymbol = token.kind === 'symbol';
      if (isSymbol && OPEN.has(token.text)) {
        depth++;
      } else if (isSymbol && CLOSE.has(token.text)) {
        depth--;
        if (depth === 0) {
          return { elements, next: i + 1 };
        }
      } else if (depth === 1 && isSymbol && separators.includes(token.text)) {
        elements.push([]);
      } else if (depth === 1) {
        elements[elements.length - 1].push(token);
      }
    }
    return undefined;
  };

  const moduleAt = (at: number): HdlDeclaration | undefined => {
    const hasLifetime =
      (is(at + 1, 'automatic') || is(at + 1, 'static')) && isWord(at + 2) && !is(at + 2, 'import');
    const nameAt = hasLifetime ? at + 2 : at + 1;
    if (!isWord(nameAt)) {
      return undefined;
    }
    const members: string[] = [];
    let next = nameAt + 1;
    while (is(next, 'import')) {
      const end = tokens.findIndex((_token, i) => i > next && is(i, ';'));
      if (end < 0) {
        return undefined;
      }
      next = end + 1;
    }
    if (is(next, '#') && is(next + 1, '(')) {
      const parameters = readList(next + 1, ',');
      if (!parameters) {
        return undefined;
      }
      members.push(...namesOf(parameters.elements));
      next = parameters.next;
    }
    if (is(next, '(')) {
      const ports = readList(next, ',');
      if (!ports) {
        return undefined;
      }
      // A list of names only refers to declarations in the body and may repeat a name.
      const [first] = ports.elements;
      if (first.length > 1 && first[0].kind === 'word') {
        members.push(...namesOf(ports.elements));
      }
      next = ports.next;
    }
    return is(next, ';') ? { kind: 'module', name: tokens[nameAt].text, members } : undefined;
  };

  const structAt = (at: number): HdlDeclaration | undefined => {
    let open = at + 1;
    while (['packed', 'tagged', 'signed', 'unsigned'].some((word) => is(open, word))) {
      open++;
    }
    const list = is(open, '{') ? readList(open, ';,') : undefined;
    if (!list) {
      return undefined;
    }
    let nameAt = list.next;
    while (is(nameAt, '[')) {
      nameAt = readList(nameAt, '')?.next ?? tokens.length;
    }
    return isWord(nameAt)
      ? { kind: 'struct', name: tokens[nameAt].text, members: namesOf(list.elements) }
      : undefined;
  };

  /** The names `a` in `(.a (b), ...)` */
  const connectionsAt = (at: number): HdlDeclaration | undefined => {
    const list = readList(at, ',');
    return (
      list && {
        kind: 'connections',
        name: '',
        members: list.elements
          .filter(([dot, name]) => dot?.text === '.' && name?.kind === 'word')
          .map(([, name]) => name.text),
      }
    );
  };

  return tokens.flatMap((_token, at) => {
    const declaration = is(at, 'module')
      ? moduleAt(at)
      : is(at, 'struct') || is(at, 'union')
        ? structAt(at)
        : is(at, '(') && is(at + 1, '.') && !isMacro(at - 1)
          ? connectionsAt(at)
          : undefined;
    return declaration ? [declaration] : [];
  });
}
