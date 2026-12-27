import {
  clampViewport,
  panViewport,
  revealTime,
  timeToX,
  xToTime,
  zoomViewport,
} from '../../../../webview/waveform/logic/viewport';

describe('viewport', () => {
  it('maps between time and pixels', () => {
    const viewport = { start: 100, end: 300 };
    expect(timeToX(viewport, 400, 150)).toBe(100);
    expect(xToTime(viewport, 400, 101)).toBe(151);
  });

  it('keeps times inside the visible range', () => {
    const viewport = { start: 100.5, end: 300.5 };
    expect(xToTime(viewport, 400, -50)).toBe(101);
    expect(xToTime(viewport, 400, 900)).toBe(300);
  });

  it('has no division by zero in a file that ends at 0', () => {
    const viewport = clampViewport(0, 0, 0);
    expect(viewport).toEqual({ start: 0, end: 0 });
    expect(timeToX(viewport, 400, 0)).toBe(0);
    expect(xToTime(viewport, 400, 200)).toBe(0);
    expect(zoomViewport(viewport, 2, 0, 0)).toEqual({ start: 0, end: 0 });
    expect(panViewport(viewport, 5, 0)).toEqual({ start: 0, end: 0 });
  });

  it('zooms with the anchor at the same place', () => {
    const zoomed = zoomViewport({ start: 0, end: 1000 }, 2, 200, 1000);
    expect(zoomed).toEqual({ start: 100, end: 600 });
    expect(timeToX(zoomed, 500, 200)).toBe(timeToX({ start: 0, end: 1000 }, 500, 200));
  });

  it('never leaves the file and never shows less than 10 steps', () => {
    expect(zoomViewport({ start: 0, end: 100 }, 0.5, 90, 1000)).toEqual({ start: 0, end: 200 });
    expect(zoomViewport({ start: 900, end: 1000 }, 0.5, 910, 1000)).toEqual({
      start: 800,
      end: 1000,
    });
    expect(zoomViewport({ start: 0, end: 1000 }, 0.5, 90, 1000)).toEqual({ start: 0, end: 1000 });
    const narrowest = zoomViewport({ start: 500, end: 512 }, 2, 506, 1000);
    expect(narrowest).toEqual({ start: 501, end: 511 });
    // At the limit another zoom changes nothing.
    expect(zoomViewport(narrowest, 2, 503, 1000)).toEqual(narrowest);
    expect(zoomViewport({ start: 0, end: 4 }, 2, 2, 4)).toEqual({ start: 0, end: 4 });
  });

  it('pans up to the ends of the file', () => {
    expect(panViewport({ start: 100, end: 200 }, -150, 1000)).toEqual({ start: 0, end: 100 });
    expect(panViewport({ start: 100, end: 200 }, 5000, 1000)).toEqual({ start: 900, end: 1000 });
  });

  it('centers a time only when it is outside the range', () => {
    const viewport = { start: 100, end: 200 };
    expect(revealTime(viewport, 200, 1000)).toBe(viewport);
    expect(revealTime(viewport, 500, 1000)).toEqual({ start: 450, end: 550 });
    expect(revealTime(viewport, 990, 1000)).toEqual({ start: 900, end: 1000 });
  });
});
