/**
 * The names declared by the entity headers and record types of a VHDL file, and the ports that each
 * port map connects by name. Unlike the parsers in src/parser it reports every name, also one that
 * is a reserved word or occurs twice.
 * What it cannot read safely is left out. Pure.
 */
import { lexVhdl, type VhdlToken } from '../../../shared/vhdlSemantic/lexVhdl';
import type { HdlDeclaration } from './types';

/** Reserved words that may stand before the names of an interface declaration. */
const OBJECT_CLASSES = new Set(['constant', 'signal', 'variable', 'file']);

export function vhdlDeclarations(source: string): HdlDeclaration[] {
  // A backtick starts a directive of VHDL-2019 (conditional analysis): which lines count is open.
  if (source.replace(/--.*$/gm, '').includes('`')) {
    return [];
  }
  const tokens = lexVhdl(source);
  const isWord = (at: number, word: string) => tokens[at]?.key === word;
  const textOf = (token: VhdlToken) => source.slice(token.offset, token.offset + token.length);

  /**
   * The elements from `at` on that end with a semicolon, without what they have in parentheses.
   * `isEnd` recognizes the token after the last element.
   */
  const readElements = (at: number, isEnd: (at: number, elementStart: boolean) => boolean) => {
    const elements: VhdlToken[][] = [[]];
    let depth = 0;
    for (let i = at; i < tokens.length; i++) {
      const { kind } = tokens[i];
      const element = elements[elements.length - 1];
      if (depth === 0 && isEnd(i, element.length === 0)) {
        return { elements, end: i };
      }
      if (kind === 'lparen') {
        depth++;
      } else if (kind === 'rparen') {
        depth--;
      } else if (depth === 0 && kind === 'semi') {
        elements.push([]);
      } else if (depth === 0) {
        element.push(tokens[i]);
      }
    }
    return undefined;
  };

  /** The names before the colon of an element, e.g. `signal a, b : in std_logic`. */
  const namesOf = (element: VhdlToken[]): string[] => {
    const colon = element.findIndex((token) => token.kind === 'colon');
    // The lexer leaves out extended identifiers (`\signal\`), which may be any word.
    if (colon < 0 || source.slice(element[0].offset, element[colon].offset).includes('\\')) {
      return [];
    }
    const names = element.slice(0, colon);
    if (names[1]?.kind === 'ident' && OBJECT_CLASSES.has(names[0].key)) {
      names.shift();
    }
    // Names are separated by commas; anything else is not a list of names.
    return names.every((token, i) => token.kind === (i % 2 === 0 ? 'ident' : 'comma'))
      ? names.filter((token) => token.kind === 'ident').map(textOf)
      : [];
  };

  const entityAt = (at: number): HdlDeclaration | undefined => {
    const members: string[] = [];
    let next = at + 3;
    for (const clause of ['generic', 'port']) {
      if (isWord(next, clause) && tokens[next + 1]?.kind === 'lparen') {
        const list = readElements(next + 2, (i) => tokens[i].kind === 'rparen');
        if (!list) {
          return undefined;
        }
        members.push(...list.elements.flatMap(namesOf));
        next = list.end + 2;
      }
    }
    return { kind: 'entity', name: textOf(tokens[at + 1]), members };
  };

  const recordAt = (at: number): HdlDeclaration | undefined => {
    const list = readElements(
      at + 4,
      (i, elementStart) =>
        elementStart &&
        isWord(i, 'end') &&
        tokens[i + 1]?.kind !== 'colon' &&
        tokens[i + 1]?.kind !== 'comma'
    );
    return (
      list && {
        kind: 'record',
        name: textOf(tokens[at + 1]),
        members: list.elements.flatMap(namesOf),
      }
    );
  };

  /** The ports `a` in `port map (a => b, ...)`, but not `a(0) => b`, which may occur per element. */
  const connectionsAt = (at: number): HdlDeclaration => {
    const members: string[] = [];
    let depth = 0;
    for (let i = at + 2; i < tokens.length; i++) {
      const { kind } = tokens[i];
      const startsElement = kind === 'lparen' || kind === 'comma';
      depth += kind === 'lparen' ? 1 : kind === 'rparen' ? -1 : 0;
      if (depth === 0) {
        break;
      }
      if (depth === 1 && startsElement && tokens[i + 2]?.kind === 'arrow') {
        members.push(textOf(tokens[i + 1]));
      }
    }
    return { kind: 'connections', name: '', members };
  };

  return tokens.flatMap((_token, at) => {
    const hasName = tokens[at + 1]?.kind === 'ident' && isWord(at + 2, 'is');
    const declaration =
      hasName && isWord(at, 'entity')
        ? entityAt(at)
        : hasName && isWord(at, 'type') && isWord(at + 3, 'record')
          ? recordAt(at)
          : isWord(at, 'port') && isWord(at + 1, 'map')
            ? connectionsAt(at)
            : undefined;
    return declaration ? [declaration] : [];
  });
}
