/** The clocks of a run with their names. */

import type { WaveClock } from '../../../shared/messages/waveform';
import type { RunHierarchy } from './nextRun';
import { varLabel } from './rowView';

export interface RunClock {
  /** The variable that stands for the clock, with the index that it has in every run. */
  varIndex: number;
  signalId: number;
  /** In time steps. */
  period: number;
  /** Full path, as a layout names the clock. */
  path: string;
  /** As much of the path as tells it from the other clocks. */
  name: string;
}

/** The names from the outermost scope to the variable. */
function pathParts(hierarchy: RunHierarchy, varIndex: number): string[] {
  const { scopes, vars } = hierarchy;
  const parts = [varLabel(hierarchy, varIndex)];
  for (let scope = vars[varIndex].scope; scope !== -1; scope = scopes[scope].parent) {
    parts.unshift(scopes[scope].name);
  }
  return parts;
}

function uniqueNames(paths: readonly (readonly string[])[]): string[] {
  const names = paths.map((parts) => parts[parts.length - 1]);
  for (let count = 2, isDone = false; !isDone; count++) {
    const uses = new Map<string, number>();
    names.forEach((name) => uses.set(name, (uses.get(name) ?? 0) + 1));
    isDone = true;
    paths.forEach((parts, at) => {
      if (uses.get(names[at])! > 1 && parts.length >= count) {
        names[at] = parts.slice(-count).join('.');
        isDone = false;
      }
    });
  }
  return names;
}

/** The clocks of a message, whose variables have the indices of the file. */
export function readClocks(
  hierarchy: RunHierarchy,
  clocks: readonly WaveClock[]
): readonly RunClock[] {
  const { vars, varOrder } = hierarchy;
  const indices = clocks.map(({ varIndex }) => varOrder?.[varIndex] ?? varIndex);
  const paths = indices.map((varIndex) => pathParts(hierarchy, varIndex));
  const names = uniqueNames(paths);
  return clocks.map(({ period }, at) => ({
    varIndex: indices[at],
    signalId: vars[indices[at]].signalId,
    period,
    path: paths[at].join('.'),
    name: names[at],
  }));
}
