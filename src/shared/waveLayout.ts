/**
 * The layout of a waveform viewer: which signals it shows, and how. Its file `*.wave.yml` has this
 * content and `version: 1`.
 */

export type LayoutRadix = 'hex' | 'binary' | 'unsigned' | 'signed' | 'ascii';

export const LAYOUT_TIME_UNITS = ['fs', 'ps', 'ns', 'us', 'ms'] as const;
export type LayoutTimeUnit = (typeof LAYOUT_TIME_UNITS)[number];

/** The colors that a wave can have instead of that of its kind; a theme gives their values. */
export const LAYOUT_COLORS = ['orange', 'green', 'cyan', 'blue', 'magenta', 'gray'] as const;
export type LayoutColor = (typeof LAYOUT_COLORS)[number];

export interface LayoutSignal {
  /** Names of the scopes from the root and of the variable, joined by dots, and the range if any. */
  signal: string;
  /** Absent: `hex`. */
  radix?: LayoutRadix;
  color?: LayoutColor;
  /** Full path of the clock that the user has chosen for it. Absent: as its changes say. */
  clock?: string;
  /** For the data of a stream: its packet rows are hidden. */
  collapsed?: boolean;
  /** For the data of a stream: the name of the packet format that `rows` belong to. */
  format?: string;
  /** The packet rows. Absent when they are as the format gives them. */
  rows?: LayoutRow[];
}

/** What the viewer made a group for: a module, an interface of it, or a channel of that. */
export interface LayoutOrigin {
  /** Names of the scopes from the root, joined by dots. */
  module: string;
  /** The bus and the prefix of its signals. */
  interface?: string;
  channel?: string;
}

export interface LayoutGroup {
  group: string;
  /** Absent for a group that the user made. */
  origin?: LayoutOrigin;
  collapsed?: boolean;
  rows: LayoutRow[];
}

export interface LayoutDivider {
  /** Its name; can be empty. */
  divider: string;
}

/** The packet row, with the name of its format; only below the data of a stream. */
export interface LayoutPacket {
  packet: string;
  color?: LayoutColor;
}

/** A field of a packet format; only below the data of a stream. */
export interface LayoutField {
  /** Path of the field in the format. */
  field: string;
  /** Absent: as the packet format says. */
  radix?: LayoutRadix;
  color?: LayoutColor;
  /** Fields with rows below are collapsed unless this is true. */
  expanded?: boolean;
  /** The rows below. Absent when they are as the format gives them; empty when all are removed. */
  rows?: LayoutRow[];
}

export type LayoutRow = LayoutSignal | LayoutGroup | LayoutDivider | LayoutPacket | LayoutField;

/** What the user has chosen for a stream. */
export interface LayoutStream {
  /** Names of the scopes from the root, joined by dots. */
  scope: string;
  /** As in `WaveStream`. */
  prefix: string;
  /** `<file>#<format>`, the file relative to the layout file; or `none`. */
  format?: string;
  /** Full path of the clock. */
  clock?: string;
}

export interface WaveLayout {
  /**
   * The length of a time step in a waveform that does not name it. Only the host reads and writes
   * it here; the page gets it with `opened` and `timeUnit`.
   */
  timeUnit?: LayoutTimeUnit;
  /** Waves have the colors of their clocks. Handled like `timeUnit`. */
  clockDomains?: boolean;
  rows: LayoutRow[];
  /** Only the host reads and writes these. */
  streams?: LayoutStream[];
}
