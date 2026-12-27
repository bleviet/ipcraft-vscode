/** What the signal tree says about the entries whose signals are in the wave window. */

import type { WaveHierarchy } from '../../../shared/messages/waveform';
import { NOT_IN_RUN } from './nextRun';
import { forEachEntry, type WaveEntry } from './rowEntries';
import type { SignalTree, TreeNode } from './signalTree';

export interface ShownMark {
  /** False for a module with only some of its signals in the waves. */
  isAll: boolean;
  text: string;
}

export type MarkOf = (node: Pick<TreeNode, 'kind' | 'index'>) => ShownMark | undefined;

/** Adds to the count of each scope those of all scopes below it. */
function addBelow(counts: Uint32Array, { scopes }: WaveHierarchy): Uint32Array {
  // A parent precedes its children, so going backward finishes a scope before its parent.
  for (let index = scopes.length - 1; index >= 0; index--) {
    const { parent } = scopes[index];
    if (parent !== -1) {
      counts[parent] += counts[index];
    }
  }
  return counts;
}

function scopeMark(shown: number, total: number): ShownMark | undefined {
  if (shown === 0) {
    return undefined;
  }
  if (shown < total) {
    return { isAll: false, text: `${shown} of ${total} signals in the waves` };
  }
  const text = total === 1 ? 'Its signal is in the waves' : `All ${total} signals in the waves`;
  return { isAll: true, text };
}

const SHOWN: ShownMark = { isAll: true, text: 'In the waves' };

/** Makes the function that looks at the entries of the wave window, for one tree. */
export function createShownMarks({
  hierarchy,
  vars: varsIn,
}: SignalTree): (entries: readonly WaveEntry[]) => MarkOf {
  const { scopes, vars } = hierarchy;
  const totals = addBelow(
    Uint32Array.from(scopes, (_, index) => varsIn[index].length),
    hierarchy
  );
  return (entries) => {
    const isShown = new Uint8Array(vars.length);
    const counts = new Uint32Array(scopes.length);
    forEachEntry(entries, (entry) => {
      if (entry.kind !== 'signal' || isShown[entry.varIndex]) {
        return;
      }
      const { scope, signalId } = vars[entry.varIndex];
      if (signalId !== NOT_IN_RUN) {
        isShown[entry.varIndex] = 1;
        if (scope !== -1) {
          counts[scope]++;
        }
      }
    });
    addBelow(counts, hierarchy);
    return ({ kind, index }) => {
      if (kind === 'scope') {
        return scopeMark(counts[index], totals[index]);
      }
      return isShown[index] ? SHOWN : undefined;
    };
  };
}
