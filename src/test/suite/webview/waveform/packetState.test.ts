import type {
  PacketToWebviewMessage,
  WaveformToWebviewMessage,
} from '../../../../shared/messages/waveform';
import {
  reduceWaveformMessage,
  type WaveformState,
} from '../../../../webview/waveform/logic/messageState';
import {
  NO_PACKETS,
  packetSources,
  packetsOfNextRun,
  reducePacketMessage,
} from '../../../../webview/waveform/logic/packetState';
import { beatsOf, field, format, packetFormat, section } from './packetData';

const resolved = format(section('all', { data: [field('a', 0, 4)] }));
const reduce = (...messages: PacketToWebviewMessage[]) =>
  messages.reduce(reducePacketMessage, NO_PACKETS);
const formats = (id: number, stream = 0): PacketToWebviewMessage => ({
  type: 'packetFormats',
  formats: [{ stream, format: packetFormat(resolved, id) }],
});
const beats = beatsOf([[0, 1, 0, 0, 0, 5]]);
const packets = (formatId: number): PacketToWebviewMessage => ({
  type: 'packets',
  stream: 0,
  formatId,
  beats,
});

describe('messages about packets', () => {
  it('keeps beats of the current format only', () => {
    expect(reduce(formats(1), packets(1)).beats.get(0)).toBe(beats);
    const state = reduce(formats(2));
    expect(reducePacketMessage(state, packets(1))).toBe(state);
    expect(reduce(packets(1)).beats.size).toBe(0);
  });

  it('drops the beats when the format changes, but not for an error beside it', () => {
    expect(reduce(formats(1), packets(1), formats(2)).beats.size).toBe(0);
    const state = reduce(formats(1), packets(1), {
      type: 'packetFormats',
      formats: [{ stream: 0, format: packetFormat(resolved, 1), error: 'line 3' }],
    });
    expect(state.beats.get(0)).toBe(beats);
    expect(state.formats.get(0)).toMatchObject({ error: 'line 3', format: { id: 1 } });
  });

  it('forgets a stream without a format, and leaves the others', () => {
    const state = reduce(formats(1), formats(1, 3), {
      type: 'packetFormats',
      formats: [{ stream: 0 }],
    });
    expect([...state.formats.keys()]).toEqual([3]);
  });

  it('keeps an error without a format', () => {
    const state = reduce({ type: 'packetFormats', formats: [{ stream: 0, error: 'gone' }] });
    expect(state.formats.get(0)).toMatchObject({ formatKey: null, fields: [], error: 'gone' });
  });

  it('shares the fields of a format between streams', () => {
    const state = reduce(formats(1), formats(1, 1), formats(2, 2));
    const [first, second, third] = [0, 1, 2].map((stream) => state.formats.get(stream)!.fields);
    expect(second).toBe(first);
    expect(third).not.toBe(first);
  });

  it('knows an answer that repeats what it has, as after a pick', () => {
    const isRepeated = (...messages: PacketToWebviewMessage[]) =>
      reduce(...messages).formats.get(0)!.isRepeated;
    const failed = (error: string): PacketToWebviewMessage => ({
      type: 'packetFormats',
      formats: [{ stream: 0, format: packetFormat(resolved, 1), error }],
    });
    expect(isRepeated(formats(1))).toBe(false);
    expect(isRepeated(formats(1), formats(1))).toBe(true);
    expect(isRepeated(formats(1), formats(2))).toBe(false);
    expect(isRepeated(formats(1), failed('line 3'))).toBe(false);
    expect(isRepeated(failed('line 3'), formats(1))).toBe(false);
    expect(isRepeated(failed('line 3'), failed('line 3'))).toBe(true);
    expect(isRepeated(formats(1), formats(1), formats(3, 5))).toBe(true);
  });

  it('keeps the clocks that were picked', () => {
    const state = reduce({ type: 'clockPicked', stream: 4, clock: 'tb.clk_a' });
    expect(state.clocks.get(4)).toBe('tb.clk_a');
  });

  it('drops a clock that is no longer picked, and the beats made with it', () => {
    const pick = (stream: number, clock?: string): PacketToWebviewMessage => ({
      type: 'clockPicked',
      stream,
      clock,
    });
    const picked = reduce(formats(1), pick(0, 'tb.clk_a'), pick(4, 'tb.clk_b'), packets(1));
    const state = reducePacketMessage(picked, pick(0));
    expect([...state.clocks]).toEqual([[4, 'tb.clk_b']]);
    expect(state.beats.has(0)).toBe(false);
    expect(state.formats).toBe(picked.formats);
    // The page has to ask for them again, each time.
    expect(
      [picked, state, reducePacketMessage(state, pick(0))].map((each) => each.unpicked.get(0))
    ).toEqual([undefined, 1, 2]);
  });

  it('holds formats and clocks in the next run, whose first answer is no pick', () => {
    const other = format(section('all', { data: [field('b', 0, 8)] }));
    const picked: PacketToWebviewMessage = { type: 'clockPicked', stream: 0, clock: 'tb.clk' };
    const before = reduce(formats(1), formats(1), formats(2, 1), picked, packets(1));
    const next = packetsOfNextRun(before);
    expect(next.beats.size).toBe(0);
    expect([next.formats, next.clocks]).toEqual([before.formats, before.clocks]);

    const answered = reducePacketMessage(next, {
      type: 'packetFormats',
      formats: [
        { stream: 0, format: packetFormat(resolved, 1) },
        { stream: 5, format: packetFormat(other, 3) },
      ],
    });
    expect(answered.formats.get(0)).toMatchObject({ isRepeated: false });
    expect(answered.formats.get(0)!.formatKey).toBe(before.formats.get(0)!.formatKey);
    expect(answered.formats.get(5)!.fields.map(({ name }) => name)).toEqual(['b']);
    // A format has one number in all runs.
    expect(answered.formats.get(0)!.fields).toBe(before.formats.get(0)!.fields);
    expect(reducePacketMessage(answered, formats(1)).formats.get(0)!.isRepeated).toBe(true);
    expect(reducePacketMessage(answered, formats(9, 1)).formats.get(1)!.isRepeated).toBe(false);
  });

  it('gives the rows the same object while no stream has a format', () => {
    expect(packetSources([], new Map())).toBe(packetSources([], reduce().formats));
  });

  it('is part of an opened file', () => {
    const opened: WaveformToWebviewMessage = {
      type: 'opened',
      run: 1,
      fileName: 'a.vcd',
      timescale: { factor: 1, exponent: -9 },
      endTime: 1,
      hierarchy: { scopes: [], vars: [], enums: [] },
    };
    const opening: WaveformState = { status: 'opening' };
    expect(reduceWaveformMessage(opening, formats(1))).toBe(opening);
    const state = [opened, formats(1)].reduce(reduceWaveformMessage, opening);
    expect(state.status === 'opened' && state.packets.formats.size).toBe(1);
  });
});
