import {
  cursorX,
  flippedBadges,
  layoutCursorSpan,
} from '../../../../webview/waveform/logic/cursorSpan';

describe('cursorX', () => {
  const viewport = { start: 100, end: 200 };

  it('is the start of the pixel column of the time', () => {
    expect(cursorX(viewport, 50, 1, 101)).toBe(0);
    expect(cursorX(viewport, 50, 1, 102)).toBe(1);
    expect(cursorX(viewport, 50, 2, 101)).toBe(0.5);
  });

  it('is the last column at the end of the range', () => {
    expect(cursorX(viewport, 50, 1, 200)).toBe(49);
    expect(cursorX(viewport, 50, 2, 200)).toBe(49.5);
  });

  it('is null out of view', () => {
    expect(cursorX(viewport, 50, 1, 99)).toBeNull();
    expect(cursorX(viewport, 50, 1, 201)).toBeNull();
  });
});

describe('flippedBadges', () => {
  it('has a number at the left without room at the right', () => {
    expect(flippedBadges([988, null], 1000)).toEqual([false, false]);
    expect(flippedBadges([989, null], 1000)).toEqual([true, false]);
    expect(flippedBadges([null, 999], 1000)).toEqual([false, true]);
  });

  it('has the earlier one at the left too when the later one takes its place', () => {
    expect(flippedBadges([977, 1000], 1000)).toEqual([false, true]);
    expect(flippedBadges([978, 1000], 1000)).toEqual([true, true]);
    expect(flippedBadges([1000, 978], 1000)).toEqual([true, true]);
  });
});

describe('layoutCursorSpan', () => {
  it('runs from the number of one cursor to the other, with the text in the middle', () => {
    expect(layoutCursorSpan(100, 312, 1000, 40)).toEqual({
      ...{ left: 112, right: 312, hasLeftArrow: true, hasRightArrow: true },
      textLeft: 192,
    });
  });

  it('has the text beside the right cursor when it does not fit', () => {
    // The line shows for 10 pixels on both sides of the text.
    expect(layoutCursorSpan(100, 172, 1000, 40).textLeft).toBe(122);
    expect(layoutCursorSpan(100, 171, 1000, 40)).toEqual({
      ...{ left: 112, right: 171, hasLeftArrow: true, hasRightArrow: true },
      textLeft: 183,
    });
  });

  it('has the text beside the left cursor without room at the right', () => {
    expect(layoutCursorSpan(900, 948, 1000, 40).textLeft).toBe(960);
    expect(layoutCursorSpan(900, 949, 1000, 40).textLeft).toBe(860);
  });

  it('has no arrow heads without room for them, and never less than no width', () => {
    expect(layoutCursorSpan(100, 122, 1000, 40)).toMatchObject({ hasLeftArrow: true });
    expect(layoutCursorSpan(100, 121, 1000, 40)).toMatchObject({
      ...{ left: 112, right: 121, hasLeftArrow: false, hasRightArrow: false },
    });
    expect(layoutCursorSpan(100, 103, 1000, 40)).toMatchObject({ left: 112, right: 112 });
  });

  it('runs to the side on which a cursor is out of view', () => {
    expect(layoutCursorSpan(null, 500, 1000, 40)).toEqual({
      ...{ left: 0, right: 500, hasLeftArrow: false, hasRightArrow: true },
      textLeft: 230,
    });
    expect(layoutCursorSpan(488, null, 1000, 40)).toEqual({
      ...{ left: 500, right: 1000, hasLeftArrow: true, hasRightArrow: false },
      textLeft: 730,
    });
  });

  it('has the text beside the cursor in view when that is near the side', () => {
    expect(layoutCursorSpan(null, 20, 1000, 40).textLeft).toBe(32);
    expect(layoutCursorSpan(960, null, 1000, 40).textLeft).toBe(920);
  });

  it('makes room for numbers at the left of their lines', () => {
    expect(layoutCursorSpan(100, 999, 1000, 40)).toMatchObject({ left: 112, right: 988 });
    // Both: the text is beside the number of the left one.
    expect(layoutCursorSpan(980, 999, 1000, 40)).toMatchObject({
      ...{ left: 981, right: 988, textLeft: 929 },
    });
    expect(layoutCursorSpan(995, null, 1000, 40)).toMatchObject({ left: 996, textLeft: 944 });
  });

  it('keeps the start of the text in view when there is no room at all', () => {
    expect(layoutCursorSpan(20, 60, 90, 60).textLeft).toBe(0);
  });
});
