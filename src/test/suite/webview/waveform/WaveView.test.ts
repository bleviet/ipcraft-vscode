import type { WaveSignalData } from '../../../../shared/messages/waveform';
import { WaveView } from '../../../../webview/waveform/WaveView';

describe('WaveView', () => {
  let frames: FrameRequestCallback[];
  let view: WaveView;
  let paint: jest.Mock;
  const runFrame = (): void => frames.splice(0).forEach((frame) => frame(0));

  beforeEach(() => {
    frames = [];
    jest.spyOn(window, 'requestAnimationFrame').mockImplementation((frame) => frames.push(frame));
    view = new WaveView(1000, (notify) => notify());
    view.width = 100;
    paint = jest.fn();
    view.addPainter(paint);
  });

  afterEach(() => jest.restoreAllMocks());

  it('paints once per frame, however many changes there are', () => {
    view.zoom(2);
    view.panByPixels(3);
    view.panByFraction(0.1);
    expect(frames).toHaveLength(1);
    runFrame();
    expect(paint.mock.calls).toEqual([[{ waves: true }]]);
  });

  it('tells its listeners about cursors once per frame and keeps the waves', () => {
    const listener = jest.fn();
    const unsubscribe = view.subscribeCursors(listener);
    view.placeCursor(0, 10);
    view.placeCursor(0, 20);
    view.placeCursor(1, 30);
    runFrame();
    expect(listener).toHaveBeenCalledTimes(1);
    expect(paint.mock.calls).toEqual([[{ waves: false }]]);
    expect(view.getCursors()).toEqual({ times: [20, 30], active: 0 });
    view.placeCursor(0, 20);
    expect(frames).toHaveLength(0);
    unsubscribe();
  });

  it('draws with every painter until it is removed', () => {
    const other = jest.fn();
    const remove = view.addPainter(other);
    view.zoom(2);
    runFrame();
    remove();
    view.fit();
    runFrame();
    expect(other).toHaveBeenCalledTimes(1);
    expect(paint).toHaveBeenCalledTimes(2);
  });

  it('pans to the ends of the file at the same zoom', () => {
    view.zoom(4);
    view.panToEnd(1);
    expect(view.viewport).toEqual({ start: 750, end: 1000 });
    view.panToEnd(-1);
    expect(view.viewport).toEqual({ start: 0, end: 250 });
  });

  it('pans from a given range, so passing an end leaves no offset', () => {
    view.zoom(4);
    const origin = view.viewport;
    view.panFrom(origin, 9000);
    expect(view.viewport).toEqual({ start: 750, end: 1000 });
    view.panFrom(origin, 10);
    expect(view.viewport).toEqual({ start: origin.start + 10, end: origin.end + 10 });
  });

  it('does nothing at the limits', () => {
    view.fit();
    view.zoom(0.5);
    view.panByPixels(-10);
    expect(frames).toHaveLength(0);
  });

  it('zooms around the pointer, the visible active cursor, or the center', () => {
    view.zoom(2);
    expect(view.viewport).toEqual({ start: 250, end: 750 });
    view.fit();
    view.placeCursor(0, 200);
    view.zoom(2);
    expect(view.viewport).toEqual({ start: 100, end: 600 });
    view.placeCursor(0, 900);
    view.zoom(2);
    expect(view.viewport).toEqual({ start: 225, end: 475 });
    view.fit();
    view.zoom(2, 80);
    expect(view.viewport).toEqual({ start: 400, end: 900 });
  });

  it('centers the active cursor and zooms in, wherever it is', () => {
    view.zoomAtCursor(2);
    expect(view.viewport).toEqual({ start: 250, end: 750 });
    view.placeCursor(0, 800);
    view.zoomAtCursor(2);
    expect(view.viewport).toEqual({ start: 675, end: 925 });
    // As near to the center as the end of the file allows.
    view.placeCursor(0, 990);
    view.zoomAtCursor(2);
    expect(view.viewport).toEqual({ start: 875, end: 1000 });
  });

  it('places a cursor in the center when it is activated the first time', () => {
    view.activateCursor(1);
    expect(view.getCursors()).toEqual({ times: [null, 500], active: 1 });
    view.placeCursor(1, 70);
    view.activateCursor(0);
    view.activateCursor(1);
    expect(view.getCursors()).toEqual({ times: [500, 70], active: 1 });
  });

  it('jumps between changes and shows the cursor', () => {
    const times = Float64Array.from([0, 100, 800]);
    view.zoom(4, 0);
    view.jump(times, 1);
    expect(view.getCursors().times[0]).toBe(0);
    view.jump(times, 1);
    expect(view.viewport).toEqual({ start: 0, end: 250 });
    view.jump(times, 1);
    expect(view.getCursors().times[0]).toBe(800);
    expect(view.viewport).toEqual({ start: 675, end: 925 });
    view.jump(times, 1);
    expect(view.getCursors().times[0]).toBe(800);
    view.jump(times, -1);
    expect(view.getCursors().times[0]).toBe(100);
  });

  it('jumps to a change inside the view when the cursor is not placed', () => {
    const times = Float64Array.from([100, 150, 201]);
    view.viewport = { start: 100.6, end: 200.4 };
    view.jump(times, 1);
    expect(view.getCursors().times[0]).toBe(150);
    const other = new WaveView(1000, (notify) => notify());
    other.viewport = { start: 100.6, end: 200.4 };
    other.jump(times, -1);
    expect(other.getCursors().times[0]).toBe(150);
  });

  it('starts from the edge of the view when the cursor is not placed', () => {
    view.jump(Float64Array.from([0, 100, 800]), -1);
    expect(view.getCursors().times[0]).toBe(800);
  });

  it('jumps between the edges of a signal like between changes', () => {
    const data: WaveSignalData = {
      signalId: 0,
      kind: 'binary',
      width: 1,
      times: Float64Array.from([0, 100, 800, 900]),
      values: Uint8Array.from([0, 1, 0, 1]),
    };
    view.zoom(4, 0);
    view.jumpToEdge(data, 'falling', -1);
    expect(view.getCursors().times[0]).toBeNull();
    view.jumpToEdge(data, 'rising', 1);
    expect(view.getCursors().times[0]).toBe(100);
    expect(view.viewport).toEqual({ start: 0, end: 250 });
    view.jumpToEdge(data, 'falling', 1);
    expect(view.getCursors().times[0]).toBe(800);
    expect(view.viewport).toEqual({ start: 675, end: 925 });
    view.jumpToEdge(data, 'falling', 1);
    expect(view.getCursors().times[0]).toBe(800);
    view.jumpToEdge(data, 'rising', -1);
    expect(view.getCursors().times[0]).toBe(100);
  });
});
