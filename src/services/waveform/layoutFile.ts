/** The text of a `*.wave.yml`: reads it with checks that name the place, and writes it. Pure. */

import * as yaml from 'js-yaml';
import { splitPacketFormatRef } from '../../shared/packetFormat';
import {
  LAYOUT_COLORS,
  LAYOUT_TIME_UNITS,
  type LayoutOrigin,
  type LayoutRadix,
  type LayoutRow,
  type LayoutStream,
  type WaveLayout,
} from '../../shared/waveLayout';

const VERSION = 1;
const RADIXES: readonly LayoutRadix[] = ['hex', 'binary', 'unsigned', 'signed', 'ascii'];
const KINDS = ['signal', 'group', 'divider', 'packet', 'field'] as const;
/** Rows in rows. More would be no layout of a design, and could overflow the stack. */
const MAX_DEPTH = 200;
/** Aliases may repeat parts of a file, but not until they fill the memory. */
const MAX_GROWTH = 10;
/** Names in a path, and its characters. No design has more; looking for them would take long. */
const MAX_LEVELS = 1000;
const MAX_PATH = 100_000;

type Raw = Record<string, unknown>;

const isRaw = (value: unknown): value is Raw =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/**
 * Copies a layout with its known keys only, in the order in which the file has them. Throws with
 * the place of the first value that is wrong.
 */
class LayoutCheck {
  /** Such as `rows`, `[3]`, `.radix`. */
  private readonly place: string[] = [];
  private depth = 0;

  /** `budget`: the characters and rows that the result may have. */
  constructor(private budget: number) {}

  layout(value: unknown): WaveLayout {
    if (!isRaw(value)) {
      return this.fail('this is no signal layout');
    }
    const streams = this.optional(value, 'streams', (list) =>
      this.list(list, (stream) => this.stream(stream))
    );
    const timeUnit = this.optional(value, 'timeUnit', (v) => this.oneOf(LAYOUT_TIME_UNITS, v));
    const clockDomains = this.optional(value, 'clockDomains', (v) => this.flag(v));
    return {
      ...(timeUnit && { timeUnit }),
      ...(clockDomains !== undefined && { clockDomains }),
      rows: this.at('rows', () => this.rows(value.rows, false)),
      ...(streams && { streams }),
    };
  }

  private rows(value: unknown, isInSignal: boolean): LayoutRow[] {
    if (++this.depth > MAX_DEPTH) {
      this.fail(`more than ${MAX_DEPTH} levels of rows`);
    }
    const rows = this.list(value, (row) => this.row(row, isInSignal));
    this.depth--;
    return rows;
  }

  private row(value: unknown, isInSignal: boolean): LayoutRow {
    const row = this.map(value);
    const [kind, ...others] = KINDS.filter((key) => row[key] !== undefined);
    if (!kind || others.length > 0) {
      return this.fail(`needs exactly one of ${KINDS.join(', ')}`);
    }
    const text = (key: string) => this.optional(row, key, (v) => this.text(v));
    const flag = (key: string) => this.optional(row, key, (v) => this.flag(v));
    const radix = () => this.optional(row, 'radix', (v) => this.oneOf(RADIXES, v));
    const color = () => this.optional(row, 'color', (v) => this.oneOf(LAYOUT_COLORS, v));
    const rowsBelow = (inSignal: boolean) =>
      this.optional(row, 'rows', (v) => this.rows(v, inSignal));
    switch (kind) {
      case 'signal':
        if (isInSignal) {
          this.fail('a signal cannot be below a signal');
        }
        return withoutAbsent({
          signal: this.at('.signal', () => this.path(row.signal)),
          radix: radix(),
          color: color(),
          clock: this.optional(row, 'clock', (v) => this.path(v)),
          collapsed: flag('collapsed'),
          format: text('format'),
          rows: rowsBelow(true),
        });
      case 'group':
        return withoutAbsent({
          group: this.at('.group', () => this.text(row.group)),
          origin: this.optional(row, 'origin', (v) => this.origin(v)),
          collapsed: flag('collapsed'),
          rows: this.at('.rows', () => this.rows(row.rows, isInSignal)),
        });
      case 'divider':
        return { divider: this.at('.divider', () => this.textOrEmpty(row.divider)) };
      case 'packet':
      case 'field':
        if (!isInSignal) {
          this.fail(`a ${kind} can only be below a signal`);
        }
        if (kind === 'packet') {
          return withoutAbsent({
            packet: this.at('.packet', () => this.text(row.packet)),
            color: color(),
          });
        }
        return withoutAbsent({
          field: this.at('.field', () => this.path(row.field)),
          radix: radix(),
          color: color(),
          expanded: flag('expanded'),
          rows: rowsBelow(true),
        });
    }
  }

  private origin(value: unknown): LayoutOrigin {
    const origin = this.map(value);
    return withoutAbsent({
      module: this.at('.module', () => this.path(origin.module)),
      interface: this.optional(origin, 'interface', (v) => this.text(v)),
      channel: this.optional(origin, 'channel', (v) => this.text(v)),
    });
  }

  private stream(value: unknown): LayoutStream {
    const stream = this.map(value);
    return withoutAbsent({
      scope: this.at('.scope', () => this.path(stream.scope)),
      prefix: this.at('.prefix', () => this.textOrEmpty(stream.prefix)),
      format: this.optional(stream, 'format', (v) => this.format(v)),
      clock: this.optional(stream, 'clock', (v) => this.path(v)),
    });
  }

  private format(value: unknown): string {
    const format = this.text(value);
    return format === 'none' || splitPacketFormatRef(format)
      ? format
      : this.fail('must be "none" or "<file>#<format>"');
  }

  private oneOf<T extends string>(values: readonly T[], value: unknown): T {
    return (
      values.find((each) => each === value) ?? this.fail(`must be one of ${values.join(', ')}`)
    );
  }

  private flag(value: unknown): boolean {
    return typeof value === 'boolean' ? value : this.fail('must be true or false');
  }

  private text(value: unknown): string {
    if (typeof value !== 'string') {
      return this.fail(value === undefined ? 'is missing' : 'must be text, if need be in quotes');
    }
    this.spend(value.length);
    return value;
  }

  /** Names joined by dots. */
  private path(value: unknown): string {
    const path = this.text(value);
    if (path.length > MAX_PATH) {
      this.fail(`is longer than ${MAX_PATH} characters`);
    }
    if (path.split('.').length > MAX_LEVELS) {
      this.fail(`has more than ${MAX_LEVELS} levels`);
    }
    return path;
  }

  /** YAML reads a key without a value as null. */
  private textOrEmpty(value: unknown): string {
    return value === null ? '' : this.text(value);
  }

  private map(value: unknown): Raw {
    return isRaw(value) ? value : this.fail('must have keys with values');
  }

  private list<T>(value: unknown, read: (item: unknown) => T): T[] {
    if (value === null) {
      return [];
    }
    if (!Array.isArray(value)) {
      return this.fail(value === undefined ? 'is missing' : 'must be a list');
    }
    return value.map((item, index) => {
      this.spend(1);
      return this.at(`[${index}]`, () => read(item));
    });
  }

  private optional<T>(raw: Raw, key: string, read: (value: unknown) => T): T | undefined {
    return raw[key] === undefined
      ? undefined
      : this.at(this.place.length > 0 ? `.${key}` : key, () => read(raw[key]));
  }

  private at<T>(place: string, read: () => T): T {
    this.place.push(place);
    const result = read();
    this.place.pop();
    return result;
  }

  private spend(amount: number): void {
    this.budget -= amount;
    if (this.budget < 0) {
      this.fail('the file repeats too much with aliases');
    }
  }

  private fail(reason: string): never {
    throw new Error(this.place.length > 0 ? `${this.place.join('')}: ${reason}` : reason);
  }
}

function withoutAbsent<T extends object>(row: T): T {
  for (const key of Object.keys(row) as Array<keyof T>) {
    if (row[key] === undefined) {
      delete row[key];
    }
  }
  return row;
}

function parse(text: string): unknown {
  try {
    // The core schema has no dates and no merge keys. A row takes two levels of nodes.
    const options = { schema: yaml.CORE_SCHEMA, maxDepth: 2 * MAX_DEPTH + 20 };
    return yaml.load(text, options);
  } catch (error) {
    if (error instanceof yaml.YAMLException && error.mark) {
      throw new Error(`line ${error.mark.line + 1}: ${error.reason}`);
    }
    throw error;
  }
}

/** Throws an error for the user, with the place, when the text is no layout. */
export function readLayout(text: string): WaveLayout {
  const value = parse(text);
  if (!isRaw(value) || value.version === undefined) {
    throw new Error(`this is no signal layout: it has no "version: ${VERSION}"`);
  }
  if (typeof value.version === 'number' && value.version > VERSION) {
    throw new Error(`version ${value.version} needs a newer version of IPCraft`);
  }
  if (value.version !== VERSION) {
    throw new Error(`version: must be ${VERSION}`);
  }
  return new LayoutCheck(MAX_GROWTH * text.length).layout(value);
}

export function writeLayout(layout: WaveLayout): string {
  const { clockDomains, ...others } = layout;
  const written = clockDomains ? layout : others;
  const content = { version: VERSION, ...new LayoutCheck(Infinity).layout(written) };
  // The check has copied each row, so there are no references. Looking for them would take most
  // of the time.
  return yaml.dump(content, { noRefs: true, lineWidth: -1 });
}
