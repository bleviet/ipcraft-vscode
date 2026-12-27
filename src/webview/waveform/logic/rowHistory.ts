/** Undo and redo of what the user changes in the rows. */

import { restoreRows, type RowState } from './restoredRows';
import { entryKey, forEachEntry } from './rowEntries';
import { EMPTY_ROW_LIST, reduceRowList, type RowList, type RowListAction } from './rowList';

export type RowHistoryAction = RowListAction | { type: 'undo' } | { type: 'redo' };

/** A change of the rows. Its two states share all entries that are the same. */
interface Step {
  before: RowState;
  after: RowState;
}

export interface RowHistory {
  list: RowList;
  steps: readonly Step[];
  /** The number of steps that are done; those after them can be redone. */
  position: number;
  /** The name being edited is the first one of what the last step made, and belongs to it. */
  isNaming: boolean;
}

export const EMPTY_ROW_HISTORY: RowHistory = {
  list: EMPTY_ROW_LIST,
  steps: [],
  position: 0,
  isNaming: false,
};

const MAX_STEPS = 100;

/** The actions that are a step when they change the entries. */
const STEP_ACTIONS: ReadonlySet<RowHistoryAction['type']> = new Set([
  'add',
  'remove',
  'setRadix',
  'group',
  'ungroup',
  'insertDivider',
  'rename',
]);

export function canUndo({ position }: RowHistory): boolean {
  return position > 0;
}

export function canRedo({ steps, position }: RowHistory): boolean {
  return position < steps.length;
}

export function reduceRowHistory(history: RowHistory, action: RowHistoryAction): RowHistory {
  const { list, steps, position } = history;
  if (action.type === 'undo') {
    return canUndo(history) ? goTo(history, position - 1, steps[position - 1], 'before') : history;
  }
  if (action.type === 'redo') {
    return canRedo(history) ? goTo(history, position + 1, steps[position], 'after') : history;
  }
  const next = reduceRowList(list, action);
  if (next === list) {
    return history;
  }
  if (!isStep(list, next, action)) {
    const isNaming =
      history.isNaming &&
      next.renaming !== null &&
      action.type !== 'startRename' &&
      action.type !== 'group';
    return { ...history, list: next, isNaming };
  }
  const isFirstName = history.isNaming && action.type === 'rename';
  const before = isFirstName ? steps[position - 1].before : stateOf(list);
  const done = steps.slice(0, isFirstName ? position - 1 : position);
  const kept = [...done, { before, after: stateOf(next) }].slice(-MAX_STEPS);
  return { list: next, steps: kept, position: kept.length, isNaming: next.renaming !== null };
}

function stateOf({ entries, selection, packets }: RowList): RowState {
  return { entries, selection, packets };
}

function isStep(list: RowList, next: RowList, action: RowListAction): boolean {
  if (next.entries === list.entries || !STEP_ACTIONS.has(action.type)) {
    return false;
  }
  if (action.type !== 'add') {
    return true;
  }
  // It selects the first new signal, or one that is shown, for which it only opens groups.
  let isShown = false;
  forEachEntry(list.entries, (entry) => {
    isShown ||= entryKey(entry) === next.selection.active;
  });
  return !isShown;
}

/** Gives the rows of one side of a step, coming from its other side. */
function goTo(
  history: RowHistory,
  position: number,
  step: Step,
  side: 'before' | 'after'
): RowHistory {
  const from = side === 'before' ? step.after : step.before;
  const list = restoreRows(history.list, from, step[side]);
  return { ...history, list, position, isNaming: false };
}
