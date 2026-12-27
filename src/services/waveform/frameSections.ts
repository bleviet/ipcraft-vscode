import {
  countFieldBits,
  sectionBeats,
  type FieldBits,
} from '../../shared/packetFormat/sectionCount';
import { UNTIL_LAST, type ResolvedFormat } from '../../shared/packetFormat/types';
import { TRAILING_SECTION } from '../../shared/messages/waveform';

/** The raw value of a field in a beat; undefined when it has unknown bits. */
export type FieldReader = (beat: number, field: FieldBits) => number | undefined;

/** Places the beats of one frame after the other in the sections of a format. */
export class FrameSections {
  /** Per section with a count from a field: the bits of that field. */
  private readonly countBits: Array<FieldBits | undefined>;
  /** Per section of the current frame, its first beat. */
  private firstBeats: number[] = [];
  private section = -1;
  /** Beats in the current section, so far and in total. */
  private taken = 0;
  private wanted = 0;

  constructor(
    private readonly format: ResolvedFormat,
    private readonly readField: FieldReader
  ) {
    this.countBits = format.beats.map(({ count }) =>
      typeof count === 'object' ? countFieldBits(format, count.field) : undefined
    );
  }

  /** Places the next beat of the frame. */
  place(beat: number): { section: number; position: number } {
    this.skipCompleteSections();
    if (this.section === this.format.beats.length) {
      return { section: TRAILING_SECTION, position: this.taken++ };
    }
    if (this.taken === 0) {
      this.firstBeats[this.section] = beat;
    }
    return { section: this.section, position: this.taken++ };
  }

  /** Whether every section has all its beats; never with one that takes the beats until the last. */
  isComplete(): boolean {
    this.skipCompleteSections();
    return this.section === this.format.beats.length;
  }

  /** Whether beats are missing if the frame ends now. */
  isTruncated(): boolean {
    return !this.isComplete() && this.format.beats[this.section].count !== UNTIL_LAST;
  }

  startFrame(): void {
    this.firstBeats = [];
    this.section = -1;
    this.taken = 0;
    this.wanted = 0;
  }

  private skipCompleteSections(): void {
    while (this.section < this.format.beats.length && this.taken >= this.wanted) {
      this.section++;
      this.taken = 0;
      this.wanted = this.section < this.format.beats.length ? this.beatsOf(this.section) : Infinity;
    }
  }

  private beatsOf(section: number): number {
    const bits = this.countBits[section];
    const beat = bits && this.firstBeats[bits.section];
    const value = beat === undefined ? undefined : this.readField(beat, bits!);
    return sectionBeats(this.format.beats[section].count, value, Infinity);
  }
}
