/**
 * Selecting in a list whose entries have numeric keys. The signal tree, the search results and
 * the rows of the wave area share it; `order` is always the keys of the visible list.
 */

export interface Selection {
  keys: ReadonlySet<number>;
  /** The selected entry that the keys and the edge jumps act on; null when nothing is selected. */
  active: number | null;
  /** Where a range starts. */
  anchor: number | null;
}

/** The modifiers of a pointer or key event. */
export interface SelectModifiers {
  shiftKey: boolean;
  ctrlKey: boolean;
  metaKey: boolean;
}

export const EMPTY_SELECTION: Selection = { keys: new Set(), active: null, anchor: null };

export function selectOnly(key: number): Selection {
  return { keys: new Set([key]), active: key, anchor: key };
}

/** The entry that fits and is nearest to `key`: the next one below it, else the last above. */
export function nearestKey(
  order: readonly number[],
  key: number,
  fits: (key: number) => boolean
): number | null {
  const from = order.indexOf(key);
  for (let index = from + 1; index < order.length; index++) {
    if (fits(order[index])) {
      return order[index];
    }
  }
  for (let index = from - 1; index >= 0; index--) {
    if (fits(order[index])) {
      return order[index];
    }
  }
  return null;
}

/** The entries from the anchor to `key`; only `key` when the anchor is not in the list. */
function selectRange(selection: Selection, order: readonly number[], key: number): Selection {
  const from = selection.anchor === null ? -1 : order.indexOf(selection.anchor);
  const to = order.indexOf(key);
  if (from === -1 || to === -1) {
    return selectOnly(key);
  }
  const keys = new Set(order.slice(Math.min(from, to), Math.max(from, to) + 1));
  return { keys, active: key, anchor: selection.anchor };
}

/** Drops all but the `kept` entries; null when nothing is left. */
export function keepKeys(selection: Selection, kept: ReadonlySet<number>): Selection | null {
  const keys = [...selection.keys].filter((key) => kept.has(key));
  const orFirst = (key: number | null): number => (key !== null && kept.has(key) ? key : keys[0]);
  return keys.length === 0
    ? null
    : {
        keys: new Set(keys),
        active: orFirst(selection.active),
        anchor: orFirst(selection.anchor),
      };
}

/** Drops entries. The nearest selected entry takes over from a dropped active one. */
export function deselectKeys(
  selection: Selection,
  order: readonly number[],
  dropped: Iterable<number>
): Selection {
  const keys = new Set(selection.keys);
  for (const key of dropped) {
    keys.delete(key);
  }
  const active =
    selection.active === null || keys.has(selection.active)
      ? selection.active
      : nearestKey(order, selection.active, (key) => keys.has(key));
  return { keys, active, anchor: active };
}

function toggleKey(selection: Selection, order: readonly number[], key: number): Selection {
  return selection.keys.has(key)
    ? deselectKeys(selection, order, [key])
    : { keys: new Set(selection.keys).add(key), active: key, anchor: key };
}

/** A click: selects one entry, with Shift the range from the anchor, with Ctrl adds or removes. */
export function clickKey(
  selection: Selection,
  order: readonly number[],
  key: number,
  { shiftKey, ctrlKey, metaKey }: SelectModifiers
): Selection {
  if (shiftKey) {
    return selectRange(selection, order, key);
  }
  return ctrlKey || metaKey ? toggleKey(selection, order, key) : selectOnly(key);
}

/** Makes `key` the active entry; an entry outside the selection replaces it. */
export function activateKey(selection: Selection, key: number): Selection {
  return selection.keys.has(key) ? { ...selection, active: key } : selectOnly(key);
}

/** An arrow key: selects the entry above or below the active one, or extends the range to it. */
export function moveActive(
  selection: Selection,
  order: readonly number[],
  direction: 1 | -1,
  isExtending: boolean
): Selection {
  if (order.length === 0) {
    return selection;
  }
  const active = selection.active === null ? -1 : order.indexOf(selection.active);
  const from = active === -1 && direction === -1 ? order.length : active;
  const key = order[Math.min(Math.max(from + direction, 0), order.length - 1)];
  return isExtending ? selectRange(selection, order, key) : selectOnly(key);
}

export function selectAll(selection: Selection, order: readonly number[]): Selection {
  if (order.length === 0) {
    return selection;
  }
  return { keys: new Set(order), active: selection.active ?? order[0], anchor: order[0] };
}

/**
 * Drops hidden entries. Only what hides the active one gets selected, as it takes over from it.
 * @param shownFor the entry itself, or for a hidden one the entry that hides it.
 */
export function hideKeys(selection: Selection, shownFor: (key: number) => number): Selection {
  const keys = new Set([...selection.keys].filter((key) => shownFor(key) === key));
  const active = selection.active === null ? null : shownFor(selection.active);
  const anchor = selection.anchor === null ? null : shownFor(selection.anchor);
  if (keys.size === selection.keys.size && anchor === selection.anchor) {
    return selection;
  }
  if (active !== null && active !== selection.active) {
    keys.add(active);
  }
  return { keys, active, anchor };
}
