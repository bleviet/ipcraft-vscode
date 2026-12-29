/**
 * Pure Nunjucks filter implementations shared by built-in and scaffold-pack
 * templates. Kept free of any nunjucks/Environment dependency so each filter
 * can be unit tested directly; TemplateLoader registers them.
 */
import type { HdlLanguage } from './types';

/**
 * Split an identifier into its constituent words, handling camelCase,
 * PascalCase, ACRONYM runs, and `-`/`_`/`.`/space separators.
 *
 * Examples: "genIrqHandler" -> ["gen", "Irq", "Handler"];
 * "IRQ_EN" -> ["IRQ", "EN"]; "IRQHandler" -> ["IRQ", "Handler"].
 */
function splitWords(input: unknown): string[] {
  if (input === null || input === undefined) {
    return [];
  }
  let text = String(input);
  text = text.replace(/[-_.\s]+/g, ' ');
  // Acronym followed by a new capitalized word, e.g. "IRQHandler" -> "IRQ Handler".
  text = text.replace(/([A-Z]+)([A-Z][a-z])/g, '$1 $2');
  // lower/digit followed by uppercase, e.g. "genIrq" -> "gen Irq".
  text = text.replace(/([a-z0-9])([A-Z])/g, '$1 $2');
  return text.split(' ').filter((word) => word.length > 0);
}

function capitalize(word: string): string {
  return word.charAt(0).toUpperCase() + word.slice(1).toLowerCase();
}

/** e.g. "genIrqHandler" -> "gen_irq_handler", "IRQ_EN" -> "irq_en". */
export function snakecase(value: unknown): string {
  return splitWords(value)
    .map((word) => word.toLowerCase())
    .join('_');
}

/** e.g. "genIrqHandler" -> "GEN_IRQ_HANDLER", "IRQ_EN" -> "IRQ_EN". */
export function constcase(value: unknown): string {
  return splitWords(value)
    .map((word) => word.toUpperCase())
    .join('_');
}

/** e.g. "gen_irq_handler" -> "genIrqHandler", "IRQ_EN" -> "irqEn". */
export function camelcase(value: unknown): string {
  const words = splitWords(value);
  if (words.length === 0) {
    return '';
  }
  return [words[0].toLowerCase(), ...words.slice(1).map(capitalize)].join('');
}

/** e.g. "gen_irq_handler" -> "GenIrqHandler", "IRQ_EN" -> "IrqEn". */
export function pascalcase(value: unknown): string {
  return splitWords(value).map(capitalize).join('');
}

/** Ceiling log2 of a positive number; 0 for non-positive or non-finite input. */
export function log2(value: unknown): number {
  const num = Number(value);
  if (!Number.isFinite(num) || num <= 0) {
    return 0;
  }
  return Math.ceil(Math.log2(num));
}

/** Left-justify `value` in a field of `width`, padding with `fillChar` (default space). */
export function ljust(value: unknown, width: unknown, fillChar: unknown = ' '): string {
  const str = String(value ?? '');
  const w = Math.max(0, Math.trunc(Number(width ?? 0)));
  const fill = typeof fillChar === 'string' && fillChar.length > 0 ? fillChar : ' ';
  if (str.length >= w) {
    return str;
  }
  const padLength = w - str.length;
  const padding = fill.repeat(Math.ceil(padLength / fill.length)).slice(0, padLength);
  return str + padding;
}

const LATEX_ESCAPES: Record<string, string> = {
  '\\': '\\textbackslash{}',
  '&': '\\&',
  '%': '\\%',
  $: '\\$',
  '#': '\\#',
  _: '\\_',
  '{': '\\{',
  '}': '\\}',
  '~': '\\textasciitilde{}',
  '^': '\\textasciicircum{}',
};

/** Escape LaTeX special characters (&, %, $, #, _, {, }, ~, ^, \) in `value`. */
export function latexescape(value: unknown): string {
  const str = String(value ?? '');
  return str.replace(/[\\&%$#_{}~^]/g, (ch) => LATEX_ESCAPES[ch] ?? ch);
}

const VHDL_WORD_LIST =
  'abs access after alias all and architecture array assert assume assume_guarantee attribute ' +
  'begin block body buffer bus case component configuration constant context cover default ' +
  'disconnect downto else elsif end entity exit fairness file for force function generate ' +
  'generic group guarded if impure in inertial inout is label library linkage literal loop map ' +
  'mod nand new next nor not null of on open or others out package parameter port postponed ' +
  'procedure process property protected pure range record register reject release rem report ' +
  'restrict restrict_guarantee return rol ror select sequence severity signal shared sla sll ' +
  'sra srl strong subtype then to transport type unaffected units until use variable vmode ' +
  'vprop vunit wait when while with xnor xor';

const SYSTEMVERILOG_WORD_LIST =
  'accept_on alias always always_comb always_ff always_latch and assert assign assume automatic ' +
  'before begin bind bins binsof bit break buf bufif0 bufif1 byte case casex casez cell chandle ' +
  'checker class clocking cmos config const constraint context continue cover covergroup ' +
  'coverpoint cross deassign default defparam design disable dist do edge else end endcase ' +
  'endchecker endclass endclocking endconfig endfunction endgenerate endgroup endinterface ' +
  'endmodule endpackage endprimitive endprogram endproperty endspecify endsequence endtable ' +
  'endtask enum event eventually expect export extends extern final first_match for force ' +
  'foreach forever fork forkjoin function generate genvar global highz0 highz1 if iff ifnone ' +
  'ignore_bins illegal_bins implements implies import incdir include initial inout input inside ' +
  'instance int integer interconnect interface intersect join join_any join_none large let ' +
  'liblist library local localparam logic longint macromodule matches medium modport module ' +
  'nand negedge nettype new nexttime nmos nor noshowcancelled not notif0 notif1 null or output ' +
  'package packed parameter pmos posedge primitive priority program property protected pull0 ' +
  'pull1 pulldown pullup pulsestyle_ondetect pulsestyle_onevent pure rand randc randcase ' +
  'randsequence rcmos real realtime ref reg reject_on release repeat restrict return rnmos ' +
  'rpmos rtran rtranif0 rtranif1 s_always s_eventually s_nexttime s_until s_until_with scalared ' +
  'sequence shortint shortreal showcancelled signed small soft solve specify specparam static ' +
  'string strong strong0 strong1 struct super supply0 supply1 sync_accept_on sync_reject_on ' +
  'table tagged task this throughout time timeprecision timeunit tran tranif0 tranif1 tri tri0 ' +
  'tri1 triand trior trireg type typedef union unique unique0 unsigned until until_with untyped ' +
  'use uwire var vectored virtual void wait wait_order wand weak weak0 weak1 while wildcard ' +
  'wire with within wor xnor xor';

/** Reserved in VHDL-2008, lower case. */
const VHDL_RESERVED_WORDS = new Set(VHDL_WORD_LIST.split(' '));
/** Reserved in SystemVerilog-2017, lower case. */
const SYSTEMVERILOG_RESERVED_WORDS = new Set(SYSTEMVERILOG_WORD_LIST.split(' '));

/**
 * Names of methods of enums, strings and arrays in SystemVerilog, lower case. They are legal names,
 * but Quartus Prime rejects the assignment to a struct member with such a name in the `unpack_*`
 * functions, `reg_out.next = ...` (errors 10049, 10172 and 10928). Measured with every name in
 * 21.1.1 and 25.1; it accepts other method names, such as `size`, `find`, `min` and `max`.
 */
const SYSTEMVERILOG_METHOD_NAMES = new Set(
  (
    'first last next prev num name len putc getc toupper tolower compare icompare substr atoi ' +
    'atohex atobin atoreal itoa octtoa bintoa realtoa sum product'
  ).split(' ')
);

/** VHDL ignores case; the keywords of SystemVerilog are lower case only, so `INPUT` is a valid name. */
export function isReservedWord(name: string, language: HdlLanguage): boolean {
  return language === 'vhdl'
    ? VHDL_RESERVED_WORDS.has(name.toLowerCase())
    : SYSTEMVERILOG_RESERVED_WORDS.has(name);
}

/**
 * A name usable as a record or struct member, signal or parameter name in VHDL and in
 * SystemVerilog: a word reserved in either language (any case) gets the suffix `_reg`, anything
 * else is returned unchanged, e.g. "PARAMETER" -> "PARAMETER_reg", "gain" -> "gain".
 */
export function hdlIdent(value: unknown): string {
  const name = String(value ?? '');
  const word = name.toLowerCase();
  return VHDL_RESERVED_WORDS.has(word) || SYSTEMVERILOG_RESERVED_WORDS.has(word)
    ? `${name}_reg`
    : name;
}

/** Like `hdlIdent`, but only for the words reserved in VHDL, e.g. "SIGNAL" -> "SIGNAL_reg". */
export function vhdlIdent(value: unknown): string {
  const name = String(value ?? '');
  return isReservedWord(name, 'vhdl') ? `${name}_reg` : name;
}

/** Like `hdlIdent`, but only for the words reserved in SystemVerilog, e.g. "input" -> "input_reg". */
export function svIdent(value: unknown): string {
  const name = String(value ?? '');
  return isReservedWord(name, 'systemverilog') ? `${name}_reg` : name;
}

/**
 * The name of a register field in a SystemVerilog struct: like `svIdent`, and also for the names of
 * methods that Quartus rejects there, e.g. "next" -> "next_reg". Registers, ports and parameters
 * with these names are not affected.
 */
export function svFieldIdent(value: unknown): string {
  const name = String(value ?? '');
  return SYSTEMVERILOG_METHOD_NAMES.has(name) ? `${name}_reg` : svIdent(name);
}

/**
 * Indent every non-empty line of `value` by `width` spaces and drop one trailing newline, so the
 * result of a multi-line macro can be nested one level deeper and still end with the line break of
 * its call site.
 */
export function indentLines(value: unknown, width: unknown): string {
  const pad = ' '.repeat(Math.max(0, Math.trunc(Number(width ?? 0))));
  return String(value ?? '')
    .replace(/\n$/, '')
    .split('\n')
    .map((line) => (line === '' ? line : pad + line))
    .join('\n');
}
