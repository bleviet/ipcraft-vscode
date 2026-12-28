import { isHigh, isLow, type BitSignal } from './beatWords';

/** The signals that decide when a beat is accepted. */
export interface StreamControl {
  clock: BitSignal;
  reset?: { signal: BitSignal; activeLow: boolean };
  valid: BitSignal;
  ready?: BitSignal;
  last?: BitSignal;
  /** Tells since when the accepted word was offered. */
  data?: BitSignal;
}

/** What follows a beat: another one of its frame, or the end of the frame. */
export const FRAME_GOES_ON = 0;
export const FRAME_ENDS = 1;
/** A reset came before the frame was over. */
export const FRAME_RESET = 2;

export interface AcceptedBeats {
  starts: Float64Array;
  ends: Float64Array;
  /** Per beat one of the constants above. */
  frameEnds: number[];
}

/** Follows a signal through ascending times. */
class Follower {
  /** The last change before the time; -1 without one. */
  change = -1;

  constructor(readonly signal: BitSignal) {}

  moveBefore(time: number): void {
    while (this.step(time)) {
      // `step` moves.
    }
  }

  /** Moves by one change if it is before `time`. */
  step(time: number): boolean {
    const { times } = this.signal;
    if (this.change + 1 < times.length && times[this.change + 1] < time) {
      this.change++;
      return true;
    }
    return false;
  }

  get isHigh(): boolean {
    return isHigh(this.signal, this.change);
  }

  /** Since when the value holds. */
  get since(): number {
    return this.change < 0 ? 0 : this.signal.times[this.change];
  }
}

const follow = (signal: BitSignal | undefined): Follower | undefined =>
  signal && new Follower(signal);

/**
 * The beats accepted at rising clock edges, judged by the values just before the edge: what changes
 * at the time of the edge was caused by it. An edge goes to high from any other known or unknown
 * value, but the first value of the clock is none.
 */
export function acceptedBeats(control: StreamControl): AcceptedBeats {
  const { clock } = control;
  const valid = new Follower(control.valid);
  const ready = follow(control.ready);
  const last = follow(control.last);
  const data = follow(control.data);
  const reset = follow(control.reset?.signal);
  const isActive = control.reset?.activeLow ? isLow : isHigh;

  const starts: number[] = [];
  const ends: number[] = [];
  const frameEnds: number[] = [];
  let previousEnd = 0;
  for (let change = 1; change < clock.times.length; change++) {
    if (!isHigh(clock, change) || isHigh(clock, change - 1)) {
      continue;
    }
    const edge = clock.times[change];
    if (reset) {
      let wasActive = false;
      // Also a reset that began and ended since the last edge.
      while (reset.step(edge)) {
        wasActive ||= isActive(reset.signal, reset.change);
      }
      if (wasActive && frameEnds[frameEnds.length - 1] === FRAME_GOES_ON) {
        frameEnds[frameEnds.length - 1] = FRAME_RESET;
      }
      if (isActive(reset.signal, reset.change)) {
        continue;
      }
    }
    valid.moveBefore(edge);
    if (!valid.isHigh) {
      continue;
    }
    ready?.moveBefore(edge);
    if (ready && !ready.isHigh) {
      continue;
    }
    last?.moveBefore(edge);
    data?.moveBefore(edge);
    starts.push(Math.max(previousEnd, valid.since, reset?.since ?? 0, data?.since ?? 0));
    ends.push(edge);
    frameEnds.push(last?.isHigh ? FRAME_ENDS : FRAME_GOES_ON);
    previousEnd = edge;
  }
  return { starts: Float64Array.from(starts), ends: Float64Array.from(ends), frameEnds };
}
