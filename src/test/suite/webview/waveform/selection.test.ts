import {
  activateKey,
  clickKey,
  EMPTY_SELECTION,
  hideKeys,
  moveActive,
  nearestKey,
  selectAll,
  selectOnly,
  type Selection,
} from '../../../../webview/waveform/logic/selection';

// The keys are in no numeric order: a range follows the list.
const order = [40, 10, -1, 30, 20];
const plain = { shiftKey: false, ctrlKey: false, metaKey: false };
const shift = { ...plain, shiftKey: true };
const ctrl = { ...plain, ctrlKey: true };
const meta = { ...plain, metaKey: true };

/** The selected keys in list order, with the active one. */
const summary = ({ keys, active }: Selection) => [order.filter((key) => keys.has(key)), active];

describe('selection', () => {
  it('selects one entry, and a range from the anchor in either direction', () => {
    const one = clickKey(EMPTY_SELECTION, order, -1, plain);
    expect(summary(one)).toEqual([[-1], -1]);
    const down = clickKey(one, order, 20, shift);
    expect(summary(down)).toEqual([[-1, 30, 20], 20]);
    // The anchor stays, so the next range starts there again.
    expect(summary(clickKey(down, order, 40, shift))).toEqual([[40, 10, -1], 40]);
    expect(summary(clickKey(down, order, 10, plain))).toEqual([[10], 10]);
  });

  it('selects only the entry when a range has no anchor in the list', () => {
    expect(summary(clickKey(EMPTY_SELECTION, order, 30, shift))).toEqual([[30], 30]);
    expect(summary(clickKey(selectOnly(99), order, 30, shift))).toEqual([[30], 30]);
  });

  it('adds and removes one entry', () => {
    const two = clickKey(selectOnly(40), order, 30, ctrl);
    expect(summary(two)).toEqual([[40, 30], 30]);
    const three = clickKey(two, order, 20, meta);
    // The active entry is always a selected one: the next below, else the last above.
    expect(summary(clickKey(three, order, 40, ctrl))).toEqual([[30, 20], 20]);
    expect(summary(clickKey(three, order, 20, ctrl))).toEqual([[40, 30], 30]);
    expect(summary(clickKey(selectOnly(40), order, 40, ctrl))).toEqual([[], null]);
    // A range after Ctrl + click starts at the entry clicked last.
    expect(summary(clickKey(two, order, 20, shift))).toEqual([[30, 20], 20]);
  });

  it('moves with the arrows and extends the range', () => {
    expect(summary(moveActive(EMPTY_SELECTION, order, 1, false))).toEqual([[40], 40]);
    expect(summary(moveActive(EMPTY_SELECTION, order, -1, false))).toEqual([[20], 20]);
    expect(summary(moveActive(selectOnly(20), order, 1, false))).toEqual([[20], 20]);
    expect(moveActive(EMPTY_SELECTION, [], 1, false)).toBe(EMPTY_SELECTION);

    let selection = selectOnly(10);
    selection = moveActive(selection, order, 1, true);
    selection = moveActive(selection, order, 1, true);
    expect(summary(selection)).toEqual([[10, -1, 30], 30]);
    selection = moveActive(selection, order, -1, true);
    expect(summary(selection)).toEqual([[10, -1], -1]);
    expect(summary(moveActive(selection, order, 1, false))).toEqual([[30], 30]);
  });

  it('selects all and keeps the active entry', () => {
    expect(summary(selectAll(selectOnly(30), order))).toEqual([order, 30]);
    expect(summary(selectAll(EMPTY_SELECTION, order))).toEqual([order, 40]);
    expect(selectAll(EMPTY_SELECTION, [])).toBe(EMPTY_SELECTION);
  });

  it('activates an entry inside the selection, or replaces the selection', () => {
    const two = clickKey(selectOnly(40), order, 30, ctrl);
    expect(summary(activateKey(two, 40))).toEqual([[40, 30], 40]);
    expect(summary(activateKey(two, 10))).toEqual([[10], 10]);
  });

  it('drops hidden entries; only what hides the active one takes over', () => {
    const hiddenBy = (hidden: Record<number, number>) => (key: number) => hidden[key] ?? key;
    const all = selectAll(selectOnly(30), order);
    expect(summary(hideKeys(all, hiddenBy({ 30: -1, 20: -2 })))).toEqual([[40, 10, -1], -1]);
    expect(summary(hideKeys(selectOnly(40), hiddenBy({ 30: -1 })))).toEqual([[40], 40]);
    expect(hideKeys(all, hiddenBy({}))).toBe(all);
    const ranged = clickKey(selectOnly(30), order, 40, ctrl);
    expect(summary(hideKeys(ranged, hiddenBy({ 30: -1 })))).toEqual([[40], 40]);
  });

  it('finds the nearest entry, first below', () => {
    expect(nearestKey(order, 10, (key) => key > 10)).toBe(30);
    expect(nearestKey(order, 20, (key) => key > 0)).toBe(30);
    expect(nearestKey(order, 20, () => false)).toBeNull();
  });
});
