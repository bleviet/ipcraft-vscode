import { TRAILING_SECTION, TRUNCATED_FRAME } from '../../../../shared/messages/waveform';
import { NO_PACKETS, reducePacketMessage } from '../../../../webview/waveform/logic/packetState';
import {
  createPacketViewSource,
  type StreamState,
} from '../../../../webview/waveform/logic/packetView';
import type { WaveField, WavePacket } from '../../../../webview/waveform/logic/rowEntries';
import { valueAt } from '../../../../webview/waveform/logic/rowView';
import { KNOWN, UNKNOWN } from '../../../../webview/waveform/logic/valueState';
import { beatsOf, field, format, packetFormat, section } from './packetData';

const resolved = format(
  section('header', {
    data: [field('len', 0, 8, { description: 'Bytes' })],
    TUSER: [field('first', 0, 1, { type: 'bool' })],
  }),
  section('body', { data: [field('v', 0, 16, { type: 'int', scale: 0.5 })] }, 'untilLast')
);
const { formats } = reducePacketMessage(NO_PACKETS, {
  type: 'packetFormats',
  formats: [{ stream: 0, format: packetFormat(resolved) }],
});
const streamFormat = formats.get(0)!;
const beats = beatsOf([
  [0, 10, 0, 0, 0, 0x0102],
  [10, 20, 1, 0, 0, 3],
  [20, 30, 1, 1, 1, 0xffff],
  [40, 50, 0, 0, TRUNCATED_FRAME, 4],
  [60, 70, TRAILING_SECTION, 0, 1, 5],
]);
const loaded: StreamState = {
  format: streamFormat,
  beats,
  clock: 'known',
  supply: 'open',
  isGone: false,
};
const packet: WavePacket = { kind: 'packet', id: 1, stream: 0 };
const fieldRow = (index: number, radix: WaveField['radix'] = 'format'): WaveField => ({
  kind: 'field',
  id: 2 + index,
  stream: 0,
  field: streamFormat.fields[index],
  radix,
  isCollapsed: true,
  members: [],
});

describe('the packet row', () => {
  const viewOf = createPacketViewSource();
  const textAt = (time: number) => valueAt(viewOf(packet, loaded), time)?.text;

  it('names the section of each beat, with its number when there can be several', () => {
    expect([5, 15, 25, 35].map(textAt)).toEqual(['header', 'body 1', 'body 2', undefined]);
  });

  it('marks damaged frames', () => {
    expect([45, 65].map(textAt)).toEqual(['header (truncated)', 'trailing']);
    expect(valueAt(viewOf(packet, loaded), 45)?.state).toBe(UNKNOWN);
  });

  it('tells the file, the format and the reason', () => {
    expect(viewOf(packet, loaded).title).toBe(
      'Format block\nFile a.pkt.yml\nChosen for this stream'
    );
    const named = { ...packetFormat(resolved), reason: { ipFile: 'core.ip.yml' } };
    const state = { ...loaded, format: { ...streamFormat, format: named } };
    expect(viewOf({ ...packet }, state).title).toContain('Named by core.ip.yml');
  });

  it('shows an error beside the last good state, or alone', () => {
    const view = viewOf({ ...packet }, { ...loaded, format: { ...streamFormat, error: 'line 3' } });
    expect([view.name, view.error, view.note]).toEqual(['block', 'line 3', undefined]);
    expect(valueAt(view, 5)?.text).toBe('header');
    const none = { stream: 0, formatKey: null, fields: [], error: 'no file' };
    expect(viewOf({ ...packet }, { ...loaded, format: none })).toMatchObject({
      name: 'Packet format',
      error: 'no file',
      note: 'no file',
    });
  });
});

describe('the row of a field', () => {
  const viewOf = createPacketViewSource();
  const textAt = (row: WaveField, time: number) => valueAt(viewOf(row, loaded), time)?.text;

  it('holds its value from its first beat to the next change', () => {
    expect([5, 15, 35, 39, 45, 65, 999].map((time) => textAt(fieldRow(0), time))).toEqual([
      '2',
      '2',
      '2',
      '2',
      '4',
      '4',
      '4',
    ]);
    expect([5, 15, 25, 45, 65].map((time) => textAt(fieldRow(2), time))).toEqual([
      undefined,
      '1.5',
      '-0.5',
      '-0.5',
      '-0.5',
    ]);
    expect(textAt(fieldRow(0, 'hex'), 35)).toBe('02');
  });

  it('is not marked in a truncated frame', () => {
    const states = [35, 55].map((time) => valueAt(viewOf(fieldRow(0), loaded), time)?.state);
    expect(states).toEqual([KNOWN, KNOWN]);
  });

  it('shows its bits in another radix', () => {
    expect(textAt(fieldRow(2, 'hex'), 25)).toBe('ffff');
    expect(textAt(fieldRow(0, 'binary'), 5)).toBe('00000010');
  });

  it('tells its place and description', () => {
    expect(viewOf(fieldRow(0), loaded).title).toBe('len\ndata[7:0]\nBytes');
  });

  it('shows nothing when the interface has no such signal', () => {
    const view = viewOf(fieldRow(1), loaded);
    expect(view.note).toBe('');
    expect(view.title).toContain('The interface has no TUSER');
  });

  it('leaves out long texts where there is no room', () => {
    const { values } = viewOf(fieldRow(2), loaded);
    expect([values?.shortText(1, 4), values?.shortText(1, 3)]).toEqual(['-0.5', null]);
  });
});

describe('without beats', () => {
  const viewOf = createPacketViewSource();
  const notes = (state: Partial<StreamState>) => {
    const full = { ...loaded, beats: undefined, ...state };
    return [viewOf({ ...packet }, full).note, viewOf(fieldRow(0), full).note];
  };

  it('the rows say why', () => {
    expect(notes({})).toEqual(['Loading…', 'Loading…']);
    expect(notes({ supply: 'ended' })).toEqual(['Not available', 'Not available']);
    expect(notes({ supply: 'outdated' })).toEqual(['Reload to show', 'Reload to show']);
    expect(notes({ isGone: true, clock: 'choosable' })).toEqual([
      'Not in this run',
      'Not in this run',
    ]);
    expect(notes({ clock: 'choosable' })).toEqual(['No clock, press P to pick it', 'No clock']);
    expect(notes({ clock: 'none' })).toEqual(['No clock', 'No clock']);
    expect(notes({ beats: beatsOf([]) })).toEqual(['No beats', 'No beats']);
    expect(notes({ beats: beatsOf([[0, 1, 1, 0, 0, 0]]) })).toEqual([undefined, 'No beats']);
  });

  it('keep their view until the state changes', () => {
    const view = viewOf(packet, loaded);
    expect(viewOf(packet, { ...loaded })).toBe(view);
    expect(viewOf(packet, { ...loaded, beats: beatsOf([]) })).not.toBe(view);
  });
});
