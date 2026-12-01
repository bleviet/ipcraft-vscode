/**
 * Single-pass VHDL lexer for semantic highlighting.
 *
 * Emits only the tokens the interface-reference analysis needs: identifiers (with a lowercase
 * key) and a few structural symbols. Comments, string / bit-string / character literals, numbers
 * (including based and real literals) and extended identifiers are skipped, so nothing inside
 * them can be mistaken for an identifier. Linear time: every character is visited once and no
 * regular expression runs over the text.
 */

export type VhdlTokenKind =
  | 'ident'
  | 'lparen'
  | 'rparen'
  | 'semi'
  | 'colon'
  | 'comma'
  | 'dot'
  | 'arrow'
  | 'tick';

export interface VhdlToken {
  kind: VhdlTokenKind;
  offset: number;
  length: number;
  /** Lowercase identifier text; empty for symbols. */
  key: string;
}

const QUOTE = 34; // "
const APOSTROPHE = 39; // '
const BACKSLASH = 92;
const HASH = 35;
const MINUS = 45;
const PLUS = 43;
const SLASH = 47;
const STAR = 42;

/**
 * Reserved words after which a tick starts a character literal rather than an attribute
 * (`when 'U' =>`, `else '0'`). Any other identifier before a tick is an attribute prefix
 * (`clk'event`, `t'('1')`).
 */
const LITERAL_AFTER = new Set([
  'when',
  'else',
  'then',
  'elsif',
  'if',
  'while',
  'until',
  'assert',
  'case',
  'return',
  'and',
  'or',
  'nand',
  'nor',
  'xor',
  'xnor',
  'not',
  'to',
  'downto',
  'is',
  'with',
  'select',
  'exit',
  'next',
]);

const isLineBreak = (c: number): boolean => c === 10 || c === 13;
const isSpace = (c: number): boolean => c === 32 || c === 9 || c === 10 || c === 13 || c === 12;
const isDigit = (c: number): boolean => c >= 48 && c <= 57;
const isLetter = (c: number): boolean =>
  (c >= 65 && c <= 90) || (c >= 97 && c <= 122) || (c >= 0xc0 && c !== 0xd7 && c !== 0xf7);
const isWordChar = (c: number): boolean => isLetter(c) || isDigit(c) || c === 95;
const isHexOrExtent = (c: number): boolean =>
  isDigit(c) || (c >= 65 && c <= 70) || (c >= 97 && c <= 102) || c === 95 || c === 46;

function skipLineComment(text: string, from: number): number {
  let i = from + 2;
  while (i < text.length && !isLineBreak(text.charCodeAt(i))) {
    i++;
  }
  return i;
}

function skipBlockComment(text: string, from: number): number {
  const end = text.indexOf('*/', from + 2);
  return end < 0 ? text.length : end + 2;
}

/** `from` is the opening quote; `""` is an escaped quote; an unterminated string ends at the line end. */
function skipString(text: string, from: number): number {
  let i = from + 1;
  while (i < text.length) {
    const c = text.charCodeAt(i);
    if (c === QUOTE) {
      if (text.charCodeAt(i + 1) === QUOTE) {
        i += 2;
        continue;
      }
      return i + 1;
    }
    if (isLineBreak(c)) {
      return i;
    }
    i++;
  }
  return text.length;
}

/** `from` is the opening backslash; `\\` is an escaped backslash; an unterminated one ends at the line end. */
function skipExtendedIdentifier(text: string, from: number): number {
  let i = from + 1;
  while (i < text.length) {
    const c = text.charCodeAt(i);
    if (c === BACKSLASH) {
      if (text.charCodeAt(i + 1) === BACKSLASH) {
        i += 2;
        continue;
      }
      return i + 1;
    }
    if (isLineBreak(c)) {
      return i;
    }
    i++;
  }
  return text.length;
}

function skipDigits(text: string, from: number): number {
  let i = from;
  while (i < text.length && (isDigit(text.charCodeAt(i)) || text.charCodeAt(i) === 95)) {
    i++;
  }
  return i;
}

/** Integer, real (`1.5e-3`) and based (`16#FF_FF#`, `2#1.1#e3`) literals; `from` is a digit. */
function skipNumber(text: string, from: number): number {
  let i = skipDigits(text, from);
  const c = text.charCodeAt(i);
  if (c === HASH) {
    i++;
    while (i < text.length && isHexOrExtent(text.charCodeAt(i))) {
      i++;
    }
    if (text.charCodeAt(i) === HASH) {
      i++;
    }
  } else if (c === 46 && isDigit(text.charCodeAt(i + 1))) {
    i = skipDigits(text, i + 1);
  }
  const e = text.charCodeAt(i);
  if (e === 101 || e === 69) {
    let j = i + 1;
    const sign = text.charCodeAt(j);
    if (sign === PLUS || sign === MINUS) {
      j++;
    }
    if (isDigit(text.charCodeAt(j))) {
      i = skipDigits(text, j);
    }
  }
  return i;
}

export function lexVhdl(text: string): VhdlToken[] {
  const tokens: VhdlToken[] = [];
  const n = text.length;
  const push = (kind: VhdlTokenKind, offset: number, length: number, key = ''): void => {
    tokens.push({ kind, offset, length, key });
  };
  // True when the previous significant token can be an attribute prefix: a tick after it is an
  // attribute tick, not the start of a character literal.
  let operandBefore = false;
  let i = 0;
  while (i < n) {
    const c = text.charCodeAt(i);
    if (isSpace(c)) {
      i++;
    } else if (c === MINUS && text.charCodeAt(i + 1) === MINUS) {
      i = skipLineComment(text, i);
    } else if (c === SLASH && text.charCodeAt(i + 1) === STAR) {
      i = skipBlockComment(text, i);
    } else if (c === QUOTE) {
      i = skipString(text, i);
      operandBefore = false;
    } else if (isLetter(c)) {
      const start = i;
      while (i < n && isWordChar(text.charCodeAt(i))) {
        i++;
      }
      if (text.charCodeAt(i) === QUOTE) {
        // A bit-string base specifier (`x"1F"`, `8ux"FF"`), not an identifier.
        i = skipString(text, i);
        operandBefore = false;
      } else {
        const key = text.slice(start, i).toLowerCase();
        push('ident', start, i - start, key);
        operandBefore = !LITERAL_AFTER.has(key);
      }
    } else if (isDigit(c)) {
      i = skipNumber(text, i);
      operandBefore = false;
    } else if (c === BACKSLASH) {
      i = skipExtendedIdentifier(text, i);
      operandBefore = true;
    } else if (c === APOSTROPHE) {
      const next = text.charCodeAt(i + 1);
      if (!operandBefore && text.charCodeAt(i + 2) === APOSTROPHE && !isLineBreak(next)) {
        i += 3;
      } else {
        push('tick', i, 1);
        i++;
      }
      operandBefore = false;
    } else {
      operandBefore = false;
      switch (text[i]) {
        case '(':
          push('lparen', i, 1);
          break;
        case ')':
          push('rparen', i, 1);
          operandBefore = true;
          break;
        case ']':
          operandBefore = true;
          break;
        case ';':
          push('semi', i, 1);
          break;
        case ',':
          push('comma', i, 1);
          break;
        case '.':
          push('dot', i, 1);
          break;
        case ':':
          if (text.charCodeAt(i + 1) === 61) {
            i++; // `:=`
          } else {
            push('colon', i, 1);
          }
          break;
        case '=':
          if (text.charCodeAt(i + 1) === 62) {
            push('arrow', i, 2);
            i++;
          }
          break;
        default:
          break;
      }
      i++;
    }
  }
  return tokens;
}
