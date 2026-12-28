/** Builds the signals of a stream for the tests of the beats. */
import type { WaveBeats, WaveSignalData, WaveWords } from '../../../../shared/messages/waveform';
import type { ResolvedFormat } from '../../../../shared/packetFormat';

/** Changes as `[time, bits]`, MSB first; `binary` if all bits are 0 and 1, or `logic` on request. */
export function vector(
  signalId: number,
  changes: Array<[number, string]>,
  asLogic = false
): WaveSignalData {
  const times = Float64Array.from(changes, ([time]) => time);
  const width = changes[0]?.[1].length ?? 1;
  if (asLogic || changes.some(([, bits]) => /[^01]/.test(bits))) {
    const values = Uint8Array.from(Buffer.from(changes.map(([, bits]) => bits).join('')));
    return { signalId, times, kind: 'logic', width, values };
  }
  const bytes = Math.ceil(width / 8);
  const values = Uint8Array.from(
    changes.flatMap(([, bits]) =>
      Array.from({ length: bytes }, (_, i) =>
        parseInt(bits.padStart(bytes * 8, '0').slice(i * 8, i * 8 + 8), 2)
      )
    )
  );
  return { signalId, times, kind: 'binary', width, values };
}

/** A clock that rises at 10, 20, 30 and so on. */
export function clock(signalId: number, edges: number): WaveSignalData {
  return vector(
    signalId,
    Array.from({ length: 2 * edges + 1 }, (_, i): [number, string] => [
      i * 5,
      String(i % 2 ? 0 : 1),
    ])
      .slice(1)
      .map(([time, value]): [number, string] => [time, value])
  );
}

/** The word of a beat as bits, MSB first. */
export function wordAt({ kind, width, values }: WaveWords, beat: number): string {
  if (kind === 'logic') {
    return Buffer.from(values.subarray(beat * width, (beat + 1) * width)).toString();
  }
  const bytes = Math.ceil(width / 8);
  return Array.from(values.subarray(beat * bytes, (beat + 1) * bytes), (byte) =>
    byte.toString(2).padStart(8, '0')
  )
    .join('')
    .slice(-width);
}

/** Per beat the name of its section with the position, such as `body 1`. */
export function placesOf(beats: WaveBeats, format: ResolvedFormat): string[] {
  return Array.from(
    beats.sections,
    (section, i) => `${format.beats[section]?.name ?? 'trailing'} ${beats.positions[i]}`
  );
}
