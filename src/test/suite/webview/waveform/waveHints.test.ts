import type { WaveSignalData } from '../../../../shared/messages/waveform';
import type { RowView } from '../../../../webview/waveform/logic/rowView';
import { hintFor } from '../../../../webview/waveform/logic/waveHints';
import type { WaveAction } from '../../../../webview/waveform/logic/waveKeys';

const row = (data?: Partial<WaveSignalData>): RowView =>
  ({ name: 'a', scope: '', title: 'a', isScalar: false, data }) as RowView;
const bit = row({ kind: 'binary', width: 1 });
const bus = row({ kind: 'binary', width: 8 });
const unread: RowView = { ...row(), note: 'Loading…' };
const absent: RowView = { ...row(), note: 'Not in this run' };

const change = (direction: 1 | -1): WaveAction => ({ type: 'jump', direction });
const edge = (kind: 'rising' | 'falling', direction: 1 | -1): WaveAction => ({
  ...{ type: 'jumpToEdge', edge: kind, direction },
});
const packetFormat: WaveAction = { type: 'pickPacketFormat' };

it('asks for a signal without an active row', () => {
  for (const action of [change(1), edge('rising', 1), packetFormat]) {
    expect(hintFor(action, false, null)).toBe('Select a signal first');
  }
});

it('tells what a row without a wave lacks', () => {
  expect(hintFor(change(1), true, null)).toBe('Select a signal first');
  expect(hintFor(edge('falling', 1), true, null)).toBe('Edges need a signal of one bit');
  expect(hintFor(packetFormat, true, null)).toBe('Select a signal of a stream first');
});

it('tells what a signal lacks', () => {
  expect(hintFor(edge('rising', 1), true, bus)).toBe('Edges need a signal of one bit');
  expect(hintFor(packetFormat, true, bus)).toBe('Select a signal of a stream first');
  expect(hintFor({ type: 'collapse' }, true, bus)).toBe('No group in the selection');
});

it('names what there is none of in the direction', () => {
  expect(hintFor(change(1), true, bus)).toBe('No later change');
  expect(hintFor(change(-1), true, bus)).toBe('No earlier change');
  expect(hintFor(edge('rising', 1), true, bit)).toBe('No later rising edge');
  expect(hintFor(edge('falling', -1), true, bit)).toBe('No earlier falling edge');
});

it('tells why a row will not get values', () => {
  expect(hintFor(change(1), true, absent)).toBe('Not in this run');
  expect(hintFor(edge('rising', 1), true, absent)).toBe('Not in this run');
  expect(hintFor(change(1), true, { ...absent, note: '' })).toBe('This row has no values');
});

it('is silent while the signal is being read, and for other actions', () => {
  expect(hintFor(change(1), true, unread)).toBe('');
  expect(hintFor(edge('rising', 1), true, unread)).toBe('');
  expect(hintFor({ type: 'fit' }, false, null)).toBe('');
});
