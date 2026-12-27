import {
  formatKey,
  type FormatRef,
  type StreamAssignment,
} from '../../services/packetFormat/streamFormats';
import type { WavePacketFormat, WaveStream } from '../../shared/messages/waveform';
import type { ResolvedFormat } from '../../shared/packetFormat';

const streamKey = ({ scope, prefix, bus }: WaveStream): string => `${scope}|${prefix}|${bus}`;

/** The format that a stream should have, and the last good state of it. */
interface AssignedFormat {
  ref: FormatRef | StreamAssignment;
  lastGood?: WavePacketFormat;
}

/**
 * What one panel knows of the packet formats and clocks over all runs of its file, so that a
 * reload changes no more than the files and the choices do.
 */
export class PanelFormats {
  /** The content of each format when it was last valid, by `formatKey`. */
  private readonly contents = new Map<string, { id: number; json: string }>();
  private lastId = 0;
  private readonly assigned = new Map<string, AssignedFormat>();
  /** The clocks that the page has been told. It keeps them over a reload. */
  private readonly clocks = new Map<string, string>();

  /** The `WavePacketFormat.id`: a new number when the content differs from the last valid one. */
  idOf(ref: FormatRef, format: ResolvedFormat): number {
    const key = formatKey(ref);
    const json = JSON.stringify(format);
    const known = this.contents.get(key);
    if (known?.json === json) {
      return known.id;
    }
    const id = ++this.lastId;
    this.contents.set(key, { id, json });
    return id;
  }

  /** Says which format a stream should have, if any. Forgets the last good state of another. */
  assign(stream: WaveStream, ref: FormatRef | StreamAssignment | undefined): void {
    const key = streamKey(stream);
    const before = this.assigned.get(key);
    if (!ref) {
      this.assigned.delete(key);
    } else if (before && formatKey(before.ref) === formatKey(ref)) {
      before.ref = ref;
    } else {
      this.assigned.set(key, { ref });
    }
  }

  /** Keeps the state of the assigned format, which can be used for the stream. */
  setLastGood(stream: WaveStream, format: WavePacketFormat): void {
    const assigned = this.assigned.get(streamKey(stream));
    if (assigned) {
      assigned.lastGood = format;
    }
  }

  lastGoodOf(stream: WaveStream): WavePacketFormat | undefined {
    return this.assigned.get(streamKey(stream))?.lastGood;
  }

  clockOf(stream: WaveStream): string | undefined {
    return this.clocks.get(streamKey(stream));
  }

  setClock(stream: WaveStream, clock: string | undefined): void {
    if (clock === undefined) {
      this.clocks.delete(streamKey(stream));
    } else {
      this.clocks.set(streamKey(stream), clock);
    }
  }

  /** The `.ip.yml` entry that gave the stream a format it could use; undefined for a choice. */
  usedAssignmentOf(stream: WaveStream): StreamAssignment | undefined {
    const assigned = this.assigned.get(streamKey(stream));
    return assigned?.lastGood && 'ipFile' in assigned.ref ? assigned.ref : undefined;
  }
}
