import * as fs from 'fs';
import * as path from 'path';
import * as nunjucks from 'nunjucks';
import { Logger } from '../utils/Logger';
import { toTclQuotedString } from './resolvers/tclString';
import {
  snakecase,
  constcase,
  camelcase,
  pascalcase,
  log2,
  ljust,
  latexescape,
  hdlIdent,
  vhdlIdent,
  svIdent,
  svFieldIdent,
  indentLines,
} from './templateFilters';

export class TemplateLoader {
  private readonly logger: Logger;
  private readonly env: nunjucks.Environment;
  private readonly templatesPath: string;
  private readonly searchPaths: string[];

  /**
   * @param templatesPath  Single path or ordered list of search paths.
   *   When a list is given, each path is searched in order — first match wins.
   *   This allows a scaffold pack directory to shadow built-in templates.
   */
  constructor(logger: Logger, templatesPath: string | string[]) {
    this.logger = logger;

    const paths: string[] = Array.isArray(templatesPath) ? templatesPath : [templatesPath];
    this.searchPaths = paths;

    // Canonical path used for logging; multi-root shows all paths joined.
    this.templatesPath = paths.join(path.delimiter);

    this.env = new nunjucks.Environment(new nunjucks.FileSystemLoader(paths, { noCache: true }), {
      autoescape: false,
      trimBlocks: true,
      lstripBlocks: true,
    });

    this.env.addFilter('format', (format: string, value: unknown) => {
      if (typeof format !== 'string') {
        return String(value ?? '');
      }
      const match = format.match(/%(-)?(0)?(\d+)?([sXx])/);
      if (!match) {
        return String(value ?? '');
      }
      const leftAlign = Boolean(match[1]);
      const zeroPad = Boolean(match[2]);
      const width = match[3] ? Number.parseInt(match[3], 10) : 0;
      const type = match[4];

      let rendered = '';
      if (type === 's') {
        rendered = String(value ?? '');
      } else if (type === 'X' || type === 'x') {
        if (typeof value === 'bigint') {
          rendered = value.toString(16);
        } else {
          const num = Number(value ?? 0);
          rendered = Number.isFinite(num) ? Math.trunc(num).toString(16) : '0';
        }
        if (type === 'X') {
          rendered = rendered.toUpperCase();
        }
      }

      if (width > 0 && rendered.length < width) {
        const padChar = zeroPad && !leftAlign ? '0' : ' ';
        const padding = padChar.repeat(width - rendered.length);
        rendered = leftAlign ? `${rendered}${padding}` : `${padding}${rendered}`;
      }

      return rendered;
    });

    this.env.addFilter(
      'selectattr',
      (items: unknown, attribute: string, operator: string, compare: unknown) => {
        const list = (Array.isArray(items) ? items : []) as unknown[];
        return list.filter((item) => {
          const value =
            item && typeof item === 'object'
              ? (item as Record<string, unknown>)[attribute]
              : undefined;
          if (operator === 'equalto') {
            return value === compare;
          }
          if (operator === 'in') {
            return Array.isArray(compare) ? compare.includes(value) : false;
          }
          return false;
        });
      }
    );

    this.env.addFilter('list', (items: unknown) => {
      return (Array.isArray(items) ? items : []) as unknown[];
    });

    // Renders `value` as a fixed-width VHDL bit-string literal body (no
    // surrounding quotes), e.g. bin(5, 4) -> "0101". Used instead of
    // to_unsigned(value, width) for reset-value constants: VHDL's `natural`
    // argument to to_unsigned is a 32-bit *signed* integer (range
    // 0 .. 2147483647), so any 32-bit resetValue with bit 31 set (>=
    // 0x80000000) overflows it and fails GHDL elaboration with "out of
    // bound expression". A bit-string literal has no such range limit.
    this.env.addFilter('bin', (value: unknown, width: unknown) => {
      const w = Number(width ?? 0);
      if (!Number.isFinite(w) || w <= 0) {
        return '0';
      }
      if (typeof value === 'bigint') {
        const bin = value < BigInt(0) ? BigInt.asUintN(w, value).toString(2) : value.toString(2);
        return bin.length >= w ? bin.slice(-w) : '0'.repeat(w - bin.length) + bin;
      }
      const num = Number(value ?? 0);
      if (!Number.isFinite(num)) {
        return '0';
      }
      const bin = Math.trunc(num).toString(2);
      return bin.length >= w ? bin.slice(-w) : '0'.repeat(w - bin.length) + bin;
    });

    // Packs `[value, bitOffset]` pairs (or a single scalar) into an exact unsigned BigInt so
    // 64-bit+ registers with fields above bit 52 never lose low-bit precision in IEEE-754 Number
    // arithmetic.
    this.env.addFilter('pack_bits', (entries: unknown) => {
      const toBigInt = (v: unknown): bigint => {
        if (typeof v === 'bigint') {
          return v;
        }
        const n = Number(v ?? 0);
        return Number.isFinite(n) ? BigInt(Math.trunc(n)) : BigInt(0);
      };
      if (!Array.isArray(entries)) {
        return toBigInt(entries);
      }
      return entries.reduce<bigint>((acc, entry) => {
        if (!Array.isArray(entry) || entry.length < 2) {
          return acc;
        }
        return acc | (toBigInt(entry[0]) << toBigInt(entry[1]));
      }, BigInt(0));
    });

    // Formats a single Tcl word: keeps plain safe tokens (e.g. `1.0.0`, `2026.11-rc1`) unquoted
    // and double-quotes + escapes values containing whitespace or Tcl metacharacters.
    this.env.addFilter('tcl_word', (value: unknown) => {
      const text = String(value ?? '');
      if (text !== '' && /^[A-Za-z0-9._+-]+$/.test(text)) {
        return text;
      }
      return `"${toTclQuotedString(text)}"`;
    });

    // Formats free text as a Tcl word that is always double-quoted and escaped (unlike `tcl_word`,
    // which leaves plain tokens bare).
    this.env.addFilter(
      'tcl_quoted',
      (value: unknown) => `"${toTclQuotedString(String(value ?? ''))}"`
    );

    // Repeats `char` `count` times (clamped to >= 0). Used to build VHDL
    // zero-pad bit-string literals inline, e.g. "0" | repeat(2) -> "00".
    this.env.addFilter('repeat', (char: unknown, count: unknown) => {
      const c = String(char ?? '');
      const n = Math.max(0, Math.trunc(Number(count ?? 0)));
      return c.repeat(n);
    });

    this.env.addFilter('snakecase', (value: unknown) => snakecase(value));
    this.env.addFilter('constcase', (value: unknown) => constcase(value));
    this.env.addFilter('camelcase', (value: unknown) => camelcase(value));
    this.env.addFilter('pascalcase', (value: unknown) => pascalcase(value));
    this.env.addFilter('log2', (value: unknown) => log2(value));
    this.env.addFilter('ljust', (value: unknown, width: unknown, fillChar?: unknown) =>
      ljust(value, width, fillChar)
    );
    this.env.addFilter('latexescape', (value: unknown) => latexescape(value));
    this.env.addFilter('hdl_ident', (value: unknown) => hdlIdent(value));
    this.env.addFilter('vhdl_ident', (value: unknown) => vhdlIdent(value));
    this.env.addFilter('sv_ident', (value: unknown) => svIdent(value));
    this.env.addFilter('sv_field_ident', (value: unknown) => svFieldIdent(value));
    this.env.addFilter('indent_lines', (value: unknown, width: unknown) =>
      indentLines(value, width)
    );

    this.logger.info(`Template loader using ${this.templatesPath}`);
  }

  getTemplatesPath(): string {
    return this.templatesPath;
  }

  /**
   * True when `templateName` resolves to a file somewhere in the search paths
   * (pack dir first, built-in dir last — same order `render` uses). Lets
   * callers whose output isn't itself template-driven (e.g. component.xml,
   * built programmatically) still support the "drop a same-named .j2 in the
   * pack directory" override convention: check this first, and if true,
   * render the override instead of running the built-in generator.
   */
  hasTemplate(templateName: string): boolean {
    return this.searchPaths.some((searchPath) =>
      fs.existsSync(path.join(searchPath, templateName))
    );
  }

  render(templateName: string, context: Record<string, unknown>): string {
    return this.env.render(templateName, context);
  }

  /**
   * Render an inline Nunjucks template string against `context`.
   * Used to evaluate scaffold.yml `source` and `target` expressions such as
   * `"rtl/{{ name }}_{{ bus_type }}.vhd"`.
   */
  renderString(template: string, context: Record<string, unknown>): string {
    return this.env.renderString(template, context);
  }

  /**
   * Evaluate a Nunjucks boolean expression string against `context`.
   * Returns true when the expression is absent or renders to `"true"`.
   * Safe: uses the Nunjucks sandbox, not eval().
   *
   * Example: `evaluateCondition("has_memory_mapped_slave and not is_systemverilog", ctx)`
   */
  evaluateCondition(condition: string | undefined, context: Record<string, unknown>): boolean {
    if (!condition) {
      return true;
    }
    try {
      const result = this.env
        .renderString(`{% if ${condition} %}true{% else %}false{% endif %}`, context)
        .trim();
      return result === 'true';
    } catch {
      return false;
    }
  }
}
