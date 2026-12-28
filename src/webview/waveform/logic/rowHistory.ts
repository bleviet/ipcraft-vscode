/** Undo and redo of what the user changes in the rows. */

import { withLayout, type LoadedLayout } from './layoutEntries';
import { replaceRows, restoreExpectingRows, restoreRows, type RowState } from './restoredRows';
import { entryKey, forEachEntry } from './rowEntries';
import { EMPTY_ROW_LIST, reduceRowList, type RowList, type RowListAction } from './rowList';

/** Replaces all rows by those of a layout. */
type LoadAction = { type: 'load' } & LoadedLayout;

export type RowHistoryAction =
  | RowListAction
  | LoadAction
  | { type: 'undo' }
  | { type: 'redo' }
  /** The user is asked for a packet format, which then replaces another with its rows. */
  | { type: 'pickFormat' };

/** A change of the rows. Its two states share all entries that are the same. */
interface Step {
  before: StepState;
  after: StepState;
}

type StepState = RowState & Pick<RowHistory, 'load'>;

export interface RowHistory {
  list: RowList;
  /** The number of the load that the rows come from; 0 for those before any load. */
  load: number;
  steps: readonly Step[];
  /** The number of steps that are done; those after them can be redone. */
  position: number;
  /** The name being edited is the first one of what the last step made, and belongs to it. */
  isNaming: boolean;
  /** The last step moved rows by a key, and nothing has changed since. */
  isMoving: boolean;
  /**
   * After an undo or redo of a load: the formats of the layout can still come, also after late
   * ones of the other layout, and the rows for them wait.
   */
  isExpecting: boolean;
}

export const EMPTY_ROW_HISTORY: RowHistory = {
  list: EMPTY_ROW_LIST,
  load: 0,
  steps: [],
  position: 0,
  isNaming: false,
  isMoving: false,
  isExpecting: false,
};

/** The history of a file that opens with a layout, which is no step. */
export function historyWithLayout({ load, entries }: LoadedLayout): RowHistory {
  return { ...EMPTY_ROW_HISTORY, load, list: withLayout(EMPTY_ROW_LIST, entries) };
}

const MAX_STEPS = 100;

/** The actions that are a step when they change the entries. */
const STEP_ACTIONS: ReadonlySet<RowHistoryAction['type']> = new Set([
  'add',
  'addAt',
  'remove',
  'setRadix',
  'setColor',
  'setClock',
  'group',
  'ungroup',
  'insertDivider',
  'drop',
  'moveRows',
  'rename',
  'load',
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
  if (action.type === 'pickFormat') {
    return { ...history, isExpecting: false };
  }
  const next = nextList(history, action);
  if (next === list) {
    return history;
  }
  if (!isStep(list, next, action)) {
    const isNaming =
      history.isNaming &&
      next.renaming !== null &&
      action.type !== 'startRename' &&
      action.type !== 'group';
    return { ...history, list: next, isNaming, isMoving: false };
  }
  const load = action.type === 'load' ? action.load : history.load;
  const isOfLastStep =
    (history.isNaming && action.type === 'rename') ||
    (history.isMoving && action.type === 'moveRows' && action.isRepeat);
  const before = isOfLastStep ? steps[position - 1].before : stateOf(list, history.load);
  const done = steps.slice(0, isOfLastStep ? position - 1 : position);
  const kept = [...done, { before, after: stateOf(next, load) }].slice(-MAX_STEPS);
  return {
    list: next,
    load,
    steps: kept,
    position: kept.length,
    isNaming: next.renaming !== null,
    isMoving: action.type === 'moveRows',
    isExpecting: history.isExpecting && action.type !== 'load',
  };
}

function nextList({ list, isExpecting }: RowHistory, action: RowListAction | LoadAction): RowList {
  switch (action.type) {
    case 'load':
      return withLayout(list, action.entries);
    case 'setPackets':
      return reduceRowList(list, { ...action, isExpecting });
    default:
      return reduceRowList(list, action);
  }
}

function stateOf({ entries, selection, packets }: RowList, load: number): StepState {
  return { entries, selection, packets, load };
}

function isStep(list: RowList, next: RowList, action: RowListAction | LoadAction): boolean {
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
  const { list, isExpecting } = history;
  const otherSide = side === 'before' ? 'after' : 'before';
  const [from, target] = [step[otherSide], step[side]];
  if (from.load !== target.load) {
    // The way back leads to the layout as it is now, with what has changed in it and is no step.
    const left = { ...step, [otherSide]: stateOf(list, from.load) };
    const steps = history.steps.map((each) => (each === step ? left : each));
    const { load } = target;
    const next = replaceRows(list, target);
    const flags = { isNaming: false, isMoving: false, isExpecting: true };
    return { list: next, load, steps, position, ...flags };
  }
  const restore = isExpecting ? restoreExpectingRows : restoreRows;
  const restored = restore(list, from, target);
  return { ...history, list: restored, position, isNaming: false, isMoving: false };
}
