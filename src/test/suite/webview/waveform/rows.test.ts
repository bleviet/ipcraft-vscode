import type { WaveHierarchy, WaveSignalData } from '../../../../shared/messages/waveform';
import {
  HEADER_HEIGHT,
  ROW_HEIGHT,
  edgeScrollSpeed,
  heldScrollTop,
  isRowInView,
  rowAt,
  scrollToRow,
  visibleRows,
} from '../../../../webview/waveform/logic/rowGeometry';
import { NOT_IN_RUN } from '../../../../webview/waveform/logic/nextRun';
import type { WaveSignal } from '../../../../webview/waveform/logic/rowEntries';
import {
  createRowView,
  createRowViewSource,
  valueAt,
} from '../../../../webview/waveform/logic/rowView';
import { withSignals } from '../../../../webview/waveform/logic/signalPages';
import type { Supply } from '../../../../webview/waveform/logic/supply';
import { indexStates, KNOWN, UNKNOWN } from '../../../../webview/waveform/logic/valueState';

describe('row geometry', () => {
  it('gives the visible rows', () => {
    expect(visibleRows(0, 100, 20, 50)).toEqual({ first: 0, end: 5 });
    expect(visibleRows(30, 100, 20, 50)).toEqual({ first: 1, end: 7 });
    expect(visibleRows(30, 100, 20, 4, 2)).toEqual({ first: 0, end: 4 });
    expect(visibleRows(500, 100, 20, 4)).toEqual({ first: 4, end: 4 });
  });

  it('finds the row under the pointer', () => {
    expect(rowAt(HEADER_HEIGHT - 1, 0, 5)).toBeNull();
    expect(rowAt(HEADER_HEIGHT, 0, 5)).toBe(0);
    expect(rowAt(HEADER_HEIGHT, 2 * ROW_HEIGHT, 5)).toBe(2);
    expect(rowAt(HEADER_HEIGHT + 5 * ROW_HEIGHT, 0, 5)).toBeNull();
  });

  it('counts a row as in view when half of it shows', () => {
    // Rows 1 to 5 show; half of row 1 and of row 6 would be at the scroll positions 30 and 10.
    expect(isRowInView(1, 20, 100, 20)).toBe(true);
    expect(isRowInView(1, 31, 100, 20)).toBe(false);
    expect(isRowInView(5, 20, 100, 20)).toBe(true);
    expect(isRowInView(5, 9, 100, 20)).toBe(false);
    // The first 20 pixels are covered.
    expect(isRowInView(2, 30, 100, 20, 20)).toBe(true);
    expect(isRowInView(2, 31, 100, 20, 20)).toBe(false);
  });

  it('keeps the first row in view in its place when others come and go', () => {
    const before = [1, 2, 3, 4];
    const top = ROW_HEIGHT + 5;
    expect(heldScrollTop(top, before, before)).toBe(top);
    expect(heldScrollTop(top, before, [1, 7, 8, 2, 3])).toBe(3 * ROW_HEIGHT + 5);
    // The next row takes the place of one that is gone.
    expect(heldScrollTop(top, before, [1, 3, 4])).toBe(top);
    expect(heldScrollTop(top, before, [1])).toBe(top);
  });

  it('keeps the first row in its place that nothing covers', () => {
    const before = [1, 2, 3, 4, 5];
    const top = ROW_HEIGHT + 5;
    // Row 2 is covered, and 3 is the first one in view.
    expect(heldScrollTop(top, before, [1, 2, 7, 8, 3, 4, 5], ROW_HEIGHT)).toBe(3 * ROW_HEIGHT + 5);
    expect(heldScrollTop(top, [1, 2, 7, 8, 3, 4], [1, 2, 3, 4], ROW_HEIGHT)).toBe(top);
    expect(heldScrollTop(3 * ROW_HEIGHT, [1, 2, 7, 8, 3, 4], [1, 2, 3, 4], ROW_HEIGHT)).toBe(
      ROW_HEIGHT
    );
    // Pushed out by half: the end of a covered row.
    expect(heldScrollTop(top, before, [1, 2, 7, 3, 4, 5], ROW_HEIGHT - 5)).toBe(top + ROW_HEIGHT);
    expect(heldScrollTop(top, before, before, 2 * ROW_HEIGHT)).toBe(top);
    // With the zoom of the page a scroll position can be rounded down: row 1 hardly shows.
    const rounded = ROW_HEIGHT - 0.33;
    expect(heldScrollTop(rounded, before, [1, 7, 2, 3])).toBe(rounded + ROW_HEIGHT);
  });

  it('scrolls only as far as needed', () => {
    expect(scrollToRow(3, 40, 100, 20)).toBe(40);
    expect(scrollToRow(0, 40, 100, 20)).toBe(0);
    expect(scrollToRow(9, 40, 100, 20)).toBe(100);
  });

  it('scrolls to a range of rows, the first before the others', () => {
    expect(scrollToRow(3, 40, 100, 20, 6)).toBe(40);
    expect(scrollToRow(3, 40, 100, 20, 7)).toBe(60);
    expect(scrollToRow(3, 40, 100, 20, 50)).toBe(60);
    expect(scrollToRow(1, 40, 100, 20, 2)).toBe(20);
  });

  it('scrolls a row out from under what covers the start of the view', () => {
    expect(scrollToRow(5, 40, 100, 20, 5, 40)).toBe(40);
    expect(scrollToRow(3, 40, 100, 20, 3, 40)).toBe(20);
    expect(scrollToRow(9, 40, 100, 20, 9, 40)).toBe(100);
    // Only three rows fit below it.
    expect(scrollToRow(5, 0, 100, 20, 7, 40)).toBe(60);
    expect(scrollToRow(5, 0, 100, 20, 50, 40)).toBe(60);
  });

  it('scrolls a drag faster toward the edges, and not in between', () => {
    const speeds = [-500, 0, 10, 39, 40, 200, 360, 361, 390, 400, 900].map((y) =>
      Math.round(edgeScrollSpeed(y, 400))
    );
    expect(speeds).toEqual([-1200, -1200, -900, -30, 0, 0, 0, 30, 900, 1200, 1200]);
    // In a low view the middle is still free.
    expect(edgeScrollSpeed(30, 60)).toBe(0);
    expect(edgeScrollSpeed(10, 0)).toBe(0);
  });
});

describe('row views', () => {
  const hierarchy: WaveHierarchy = {
    scopes: [{ name: 'tb', parent: -1 }],
    vars: [{ name: 'data', scope: 0, signalId: 3, width: 8, range: '[7:0]' }],
    enums: [],
  };
  const data: WaveSignalData = {
    signalId: 3,
    kind: 'logic',
    width: 8,
    times: Float64Array.from([10, 20]),
    values: Uint8Array.from('xxxxxxxx00001111', (char) => char.charCodeAt(0)),
  };
  const row: WaveSignal = { kind: 'signal', varIndex: 0, radix: 'hex' };
  const view = (signal?: WaveSignalData, supply: Supply = 'open') =>
    createRowView(hierarchy, row, signal && indexStates(signal), supply);

  it('gives the value at a time', () => {
    const loaded = view(data);
    expect(loaded).toMatchObject({ name: 'data[7:0]', scope: 'tb', isScalar: false });
    expect(valueAt(loaded, null)).toBeNull();
    expect(valueAt(loaded, 9)).toBeNull();
    expect(valueAt(loaded, 10)).toEqual({ text: 'xx', state: UNKNOWN });
    expect(valueAt(loaded, 25)).toEqual({ text: '0f', state: KNOWN });
  });

  it('says why there is no wave', () => {
    expect(view().note).toBe('Loading…');
    expect(view(undefined, 'ended').note).toBe('Not available');
    expect(view(undefined, 'outdated').note).toBe('Reload to show');
    expect(view({ ...data, times: new Float64Array(0), values: new Uint8Array(0) }).note).toBe(
      'No changes'
    );
    expect(view(data).note).toBeUndefined();
  });

  it('says that a signal is not in the run, whatever else is wrong', () => {
    const [variable] = hierarchy.vars;
    const gone = { ...hierarchy, vars: [{ ...variable, signalId: NOT_IN_RUN }] };
    const viewOf = createRowViewSource(gone);
    expect(viewOf(row, withSignals([], [indexStates(data)]), 'ended')).toMatchObject({
      name: 'data[7:0]',
      data: undefined,
      note: 'Not in this run',
    });
  });

  it('keeps the view of a row until its data, its radix or the problem changes', () => {
    const viewOf = createRowViewSource(hierarchy);
    const loading = viewOf(row, [], 'open');
    const other = indexStates({ ...data, signalId: 4 });
    expect(viewOf(row, withSignals([], [other]), 'open')).toBe(loading);
    expect(viewOf(row, [], 'ended').note).toBe('Not available');

    const signals = withSignals([], [indexStates(data)]);
    const loaded = viewOf(row, signals, 'open');
    expect(loaded.note).toBeUndefined();
    expect(viewOf(row, withSignals(signals, [other]), 'ended')).toBe(loaded);
    expect(valueAt(viewOf({ ...row, radix: 'binary' }, signals, 'open'), 20)?.text).toBe(
      '00001111'
    );
  });
});
