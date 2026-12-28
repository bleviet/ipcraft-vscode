/** Messages between the waveform viewer host (`WaveformViewerProvider`) and its webview. */

import type { ResolvedFormat } from '../packetFormat/types';
import type { LayoutRow, LayoutTimeUnit } from '../waveLayout';

/** Seconds per time step: `factor * 10^exponent`. Times are whole time steps, exact up to 2^53. */
export interface WaveTimescale {
  factor: number;
  exponent: number;
}

export interface WaveScope {
  name: string;
  /** Index into `WaveHierarchy.scopes`; -1 for a root scope. A parent precedes its children. */
  parent: number;
}

export interface WaveVar {
  /** Without the bit range. */
  name: string;
  /** Index into `WaveHierarchy.scopes`; -1 outside any scope. */
  scope: number;
  /** Variables that alias one signal share this id. */
  signalId: number;
  /** Bits; 0 for reals, strings and events. */
  width: number;
  /** Declared range such as `[7:0]`; absent when the file has none. */
  range?: string;
  /** Index into `WaveHierarchy.enums`; absent for other types. */
  enumId?: number;
}

export interface WaveEnum {
  name: string;
  /** Bit string as written in the file, mapped to its literal. */
  labels: Record<string, string>;
}

export interface WaveHierarchy {
  scopes: WaveScope[];
  vars: WaveVar[];
  enums: WaveEnum[];
}

/**
 * The value changes of one signal; `times[i]` belongs to value `i`. Times strictly increase: of
 * several values at one time (delta cycles) only the last is kept, and neighboring values differ.
 */
export type WaveSignalData = { signalId: number; times: Float64Array } & (
  | {
      /** Two-state vector: `ceil(width / 8)` big-endian bytes per change. */
      kind: 'binary';
      width: number;
      values: Uint8Array;
    }
  | {
      /** Multi-state vector: `width` lowercase ASCII characters per change, MSB first. */
      kind: 'logic';
      width: number;
      values: Uint8Array;
    }
  | { kind: 'real'; values: Float64Array }
  | { kind: 'string'; values: string[] }
  | { kind: 'event' }
);

/** A stream interface of the file: AXI4-Stream or Avalon-ST. */
export interface WaveStream {
  /** Names of the scopes from the root, joined by dots. */
  scope: string;
  /** As written in the file, without a separator at its end; may be empty. */
  prefix: string;
  /** Short name of the bus type in the bus definitions. */
  bus: 'axi_stream' | 'avalon_st';
  /** Bits of `tdata` or `data`. */
  dataWidth: number;
}

/** The signals of a stream. All numbers are `WaveVar.signalId`. */
export interface WaveStreamSignals {
  clock: number;
  reset?: { signalId: number; activeLow: boolean };
  valid: number;
  /** Absent: every beat with valid high is accepted. */
  ready?: number;
  /**
   * `tlast` or `endofpacket`. Absent: a frame ends when the sections of the format are complete,
   * so with an `untilLast` section only a reset ends it.
   */
  last?: number;
  /**
   * Data and the other ports whose words the beats carry, by port name such as `tdata`. The host
   * finds the signals of a format among them with `isSameSignal` of `shared/packetFormat`; a
   * signal that is missing here reads as 0, as in `decode`.
   */
  ports: Record<string, number>;
}

export interface WavePacketFormat {
  /** New whenever the content changes; streams with the same format share it. */
  id: number;
  /** Path for display, relative to the workspace where possible. */
  file: string;
  /** Has the name of the format, and in `beats` its sections. */
  resolved: ResolvedFormat;
  /** Chosen by the user, or named by an `.ip.yml` (path for display). */
  reason: 'chosen' | { ipFile: string };
}

export interface WaveStreamFormat {
  /** Index into `streams` of the `streams` message. */
  stream: number;
  /** Absent: the stream has no format, so remove its packet rows. */
  format?: WavePacketFormat;
  /**
   * Text for the user: why the format cannot be used as it is now (file invalid or gone, format
   * unknown, wrong width or bus). `format` is then the last good state, absent if there was none.
   */
  error?: string;
}

/** In `WaveBeats.sections`: the beat comes after the last section of the format. */
export const TRAILING_SECTION = -1;

/** Bits of `WaveBeats.flags`. The last beat of its frame. */
export const LAST_BEAT = 1;
/** The frame ended before its sections were complete; set on every beat of that frame. */
export const TRUNCATED_FRAME = 2;

/**
 * One word per beat, encoded like the values of `WaveSignalData`; word `i` is entry `i`.
 * `binary`: `ceil(width / 8)` bytes, big-endian, so bit 0 is the lowest bit of the last byte and
 * unused high bits of the first byte are 0. `logic`: `width` lowercase ASCII characters, MSB
 * first, so bit 0 is the last one; `x` before the first change of the signal. A port is `logic`
 * only if a beat has a bit other than 0 and 1, whatever the signal is elsewhere.
 */
export interface WaveWords {
  kind: 'binary' | 'logic';
  /** Bits of the port. Bits of a field above it read as 0, as in `decode`. */
  width: number;
  values: Uint8Array;
}

/**
 * The accepted beats of a stream in the order of time. All arrays have one entry per beat, and are
 * empty when no beat was accepted.
 */
export interface WaveBeats {
  /**
   * In time steps: since when the beat was offered with the data that was accepted. That is the
   * latest of the end of the beat before it, valid going high, reset ending, and the last change
   * of the data.
   */
  starts: Float64Array;
  /** In time steps: the rising clock edge that accepted the beat. Strictly increasing. */
  ends: Float64Array;
  /** Index into `ResolvedFormat.beats`, or `TRAILING_SECTION`. */
  sections: Int16Array;
  /** Position in the section from 0; for trailing beats, among those of the frame. */
  positions: Uint32Array;
  /**
   * `LAST_BEAT` and `TRUNCATED_FRAME`. A frame that a reset ends has only `LAST_BEAT`; one that
   * the end of the file cuts off has neither.
   */
  flags: Uint8Array;
  /** By the names in `WaveStreamSignals.ports`. Reals, strings and events are left out. */
  ports: Record<string, WaveWords>;
}

/** A clock found in the file. */
export interface WaveClock {
  /** Index into `WaveHierarchy.vars`: the variable that stands for the clock and its copies. */
  varIndex: number;
  /** In time steps: the usual time from one rising edge to the next. */
  period: number;
}

/** What the changes of a signal say about its clock. */
export type WaveClockDomain = { signalId: number } &
  /** The signal is the clock, or a copy of it. */
  (| { kind: 'clock'; clock: number }
    | {
        /** `unsure`: another clock could be the right one as well. */
        kind: 'sure' | 'unsure';
        /** Index into `clocks` of the message. */
        clock: number;
        edge: 'rising' | 'falling' | 'both';
        /** Changes on these edges, of all since the first rising edge of the clock. */
        hits: number;
        changes: number;
      }
    /** `mixed`: on the edges of several clocks. `none`: not on edges. `constant`: no changes. */
    | { kind: 'mixed' | 'none' | 'constant' }
  );

/**
 * Packet formats on streams. After `streams` the host sends `clockPicked` for each remembered
 * clock, then `packetFormats` for all streams.
 *
 * When reading signals for `loadPackets` fails, the session has ended and the host sends `error`
 * as for `loadSignals`.
 */
export type PacketToWebviewMessage =
  /**
   * The state of the streams listed; others are unchanged. Sent for all streams at first (with
   * `error` if the search failed), as the answer to `pickPacketFormat`, and when files change.
   */
  | { type: 'packetFormats'; formats: WaveStreamFormat[] }
  /**
   * `clock` is one of the `candidates` of `pickClock`, perhaps from an earlier run of the file.
   * Absent: no clock is picked any more.
   */
  | { type: 'clockPicked'; stream: number; clock?: string }
  /**
   * Answers `loadPackets`, and comes again without a request when the format of the stream has
   * changed. `formatId` is the `WavePacketFormat.id` that `sections` belong to; beats for an
   * outdated format are not sent.
   */
  | { type: 'packets'; stream: number; formatId: number; beats: WaveBeats };

export type WaveformToWebviewMessage =
  | PacketToWebviewMessage
  | { type: 'progress'; fileName: string; bytesRead: number; totalBytes: number }
  /**
   * Ends `ready` and `reload`. The page keeps what the user has set up when it has a run already.
   * After it come no more messages about the run before.
   */
  | {
      type: 'opened';
      /** Differs for each opening. Requests carry it, as signal ids differ from run to run. */
      run: number;
      fileName: string;
      timescale: WaveTimescale;
      /** The file does not name its time unit: `timescale` is the usual one of its format. */
      isTimescaleAssumed?: true;
      /** The choice for the layout on show, also when the file names its time unit. */
      timeUnit?: LayoutTimeUnit;
      /** Waves have the colors of their clocks. */
      clockDomainsShown?: true;
      /** Time of the last recorded change. */
      endTime: number;
      hierarchy: WaveHierarchy;
      /** The rows of the layout that belongs to the file; only when the page has no run yet. */
      layout?: LayoutRow[];
    }
  /**
   * The rows of the layout that the user has loaded. They replace those on show. `load` counts
   * the loads of the panel, from 1.
   */
  | { type: 'layout'; load: number; rows: LayoutRow[] }
  /**
   * The choice for the layout on show is now this one. Answers `chooseTimeUnit`, and comes when
   * another layout is on show, after a load, an undo or a redo.
   */
  | { type: 'timeUnit'; unit?: LayoutTimeUnit }
  | { type: 'signals'; signals: WaveSignalData[] }
  /** Whether waves have the colors of their clocks. Comes like `timeUnit`. */
  | { type: 'clockDomainsShown'; isOn: boolean }
  /** Answers `loadClockDomains`. `clocks` are the same in all answers of a run. */
  | {
      type: 'clockDomains';
      clocks: WaveClock[];
      domains: WaveClockDomain[];
      /**
       * Clocks may be missing: the file has more than can be compared, or none is named like a
       * clock and it has too many signals to look at all of them.
       */
      isIncomplete?: true;
    }
  /**
   * The file differs from the run on show, or from the one that could not be opened, and has
   * stopped changing. `canLoad` is false when that run can load no more signals or beats, which
   * can come later in a second message; requests that are not answered yet get no answer then.
   */
  | { type: 'fileChanged'; canLoad: boolean }
  /** `reload` could not open the file. The run on show goes on as before. */
  | { type: 'reloadFailed'; message: string }
  /** The first opening failed, or the run on show ended for another reason than a changed file. */
  | { type: 'error'; message: string };

/** The host drops the requests with a `run` other than the one that it sent last with `opened`. */
export type WaveformToExtensionMessage =
  | { type: 'ready' }
  /**
   * Reads the file again. Answered with `progress`, then `opened` or `reloadFailed`, or `error`
   * while no run is on show. Ignored while the file is being opened.
   */
  | { type: 'reload' }
  /**
   * Saves the layout; the host asks for the file if there is none yet, or with `asNewFile`. `load`
   * is that of the `layout` that the rows come from, 0 for those before any load. It goes back and
   * forth with undo and redo. The host saves to the file that belongs to it.
   */
  | { type: 'saveLayout'; load: number; rows: LayoutRow[]; asNewFile: boolean }
  /**
   * The rows on show are now those of `load`: after a `layout`, and when undo or redo went over a
   * load. The host goes to the file, formats, clocks and time unit of these rows, and sends
   * `timeUnit`, and `packetFormats` and `clockPicked` for what differs.
   */
  | { type: 'showLayout'; load: number }
  /**
   * How long a time step is, for a file that does not name its time unit. It belongs to the layout
   * on show. Answered with `timeUnit`.
   */
  | { type: 'chooseTimeUnit'; unit: LayoutTimeUnit }
  /**
   * Shows the colors of the clocks, or hides them, for the layout on show. Answered with
   * `clockDomainsShown`. The host knows which of both, as it can have changed since the page has
   * heard of it.
   */
  | { type: 'toggleClockDomains' }
  /** The host asks for a file. Answered with `layout`, or not at all when the user dismisses it. */
  | { type: 'loadLayout' }
  | { type: 'loadSignals'; run: number; signalIds: number[] }
  /** Asks for the clocks of the file, and for the domains of these signals; there can be none. */
  | { type: 'loadClockDomains'; run: number; signalIds: number[] }
  /** Once after `opened`, if the file has streams. `stream` elsewhere is an index into it. */
  | { type: 'streams'; run: number; streams: WaveStream[] }
  /**
   * Shows the pick list. `alike`: the other streams that the user may give the same format.
   * Answered with `packetFormats`; without an answer when the user dismisses the list.
   */
  | { type: 'pickPacketFormat'; run: number; stream: number; alike: number[] }
  /**
   * Shows a list of the candidates, always, also when a clock is remembered. They are names from
   * the file, such as the dotted path, because signal ids differ from run to run. Answered with
   * `clockPicked`; without an answer when the user dismisses the list.
   */
  | { type: 'pickClock'; run: number; stream: number; candidates: string[] }
  /**
   * Asks for the beats of a stream; replaces its earlier request. Without a format the host keeps
   * the request and answers once there is one.
   */
  | { type: 'loadPackets'; run: number; stream: number; signals: WaveStreamSignals };
