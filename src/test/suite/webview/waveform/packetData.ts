import type { WaveBeats, WavePacketFormat } from '../../../../shared/messages/waveform';
import type {
  ResolvedField,
  ResolvedFormat,
  ResolvedSection,
} from '../../../../shared/packetFormat/types';

/** A field as the resolver gives it. */
export const field = (
  name: string,
  lsb: number,
  width: number,
  more: Partial<ResolvedField> = {}
): ResolvedField => ({ name, path: name, lsb, width, type: 'uint', description: '', ...more });

export const section = (
  name: string,
  signals: Record<string, ResolvedField[]>,
  count: ResolvedSection['count'] = 1
): ResolvedSection => ({ name, description: '', count, signals });

export const format = (...beats: ResolvedSection[]): ResolvedFormat => ({
  name: 'block',
  description: '',
  dataWidth: 16,
  busTypes: [],
  extends: [],
  beats,
});

export const packetFormat = (
  resolved: ResolvedFormat,
  id = 1,
  file = 'a.pkt.yml'
): WavePacketFormat => ({ id, file, resolved, reason: 'chosen' });

/** Beats of 16 bits: start, end, section, position, flags and the data. */
export function beatsOf(
  rows: [number, number, number, number, number, number][],
  ports?: WaveBeats['ports']
): WaveBeats {
  const column = (index: number): number[] => rows.map((row) => row[index]);
  const values = Uint8Array.from(column(5).flatMap((word) => [word >> 8, word & 255]));
  return {
    starts: Float64Array.from(column(0)),
    ends: Float64Array.from(column(1)),
    sections: Int16Array.from(column(2)),
    positions: Uint32Array.from(column(3)),
    flags: Uint8Array.from(column(4)),
    ports: ports ?? { tdata: { kind: 'binary', width: 16, values } },
  };
}
