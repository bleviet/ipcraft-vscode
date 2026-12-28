/** Finds variables whose path has the letters of a query in order, with gaps, the best first. */

import type { WaveHierarchy } from '../../../shared/messages/waveform';

// What a letter counts by its place. The other two together do not make up for the name.
const FOUND = 1;
const IN_NAME = 12;
const AT_WORD_START = 4;
const NEXT_TO_PREVIOUS = 3;
const MOST_PER_LETTER = FOUND + IN_NAME + AT_WORD_START + NEXT_TO_PREVIOUS;

/** Longer queries find nothing; the time grows with their length. */
const MAX_LETTERS = 100;

/** Longer names count as this long. */
const MAX_NAME_LENGTH = 4095;

const DOT = '.'.charCodeAt(0);

const isCapital = (code: number): boolean => code >= 65 && code <= 90;
/** Characters outside ASCII count as small letters. */
const isSmall = (code: number): boolean => (code >= 97 && code <= 122) || code > 127;

/** After anything but a letter, or at a capital after a small letter. */
function isWordStart(name: string, at: number): boolean {
  // NaN at the start of the name, which a dot or nothing precedes.
  const before = name.charCodeAt(at - 1);
  return isSmall(before) ? isCapital(name.charCodeAt(at)) : !isCapital(before);
}

/** The ratings of the ways to find the first 1, 2, ... letters of a query in a part of a path. */
interface Progress {
  /** The best by the number of letters found; 0 where they are not all there. */
  best: number[];
  /** The same with the last of these letters at the end of the part. */
  atEnd: number[];
}

type Reader = (
  progress: Progress,
  start: Progress,
  name: string,
  lowerName: string,
  points: number
) => void;

/**
 * Makes the function that sets `progress` to that at the end of `name`, which follows the part of
 * `start`: nothing, or scopes and a dot. A letter found in the name counts `points`.
 */
function createReader(letters: string): Reader {
  const { length } = letters;
  // For each character the numbers of letters that end with it, the highest first.
  const countsByCode = new Map<number, number[]>();
  for (let count = length; count > 0; count--) {
    const code = letters.charCodeAt(count - 1);
    countsByCode.set(code, [...(countsByCode.get(code) ?? []), count]);
  }
  // Most characters are not in the query. Finding that out here keeps the search fast.
  const isInQuery = new Uint8Array(0x10000);
  countsByCode.forEach((_, code) => (isInQuery[code] = 1));
  const none: number[] = [];

  return ({ best, atEnd }, start, name, lowerName, points) => {
    for (let count = 0; count <= length; count++) {
      best[count] = start.best[count];
      atEnd[count] = start.atEnd[count];
    }
    let previous = countsByCode.get(DOT) ?? none;
    for (let at = 0; at < lowerName.length; at++) {
      const code = lowerName.charCodeAt(at);
      const counts = isInQuery[code] === 1 ? countsByCode.get(code)! : none;
      if (counts !== none) {
        const place = points + (isWordStart(name, at) ? AT_WORD_START : 0);
        // The highest first, so that each builds on one letter fewer before this character.
        for (const count of counts) {
          const isPossible = count === 1 || best[count - 1] > 0;
          const adjacent = atEnd[count - 1] > 0 ? atEnd[count - 1] + NEXT_TO_PREVIOUS : 0;
          atEnd[count] = isPossible ? Math.max(best[count - 1], adjacent) + place : 0;
          best[count] = Math.max(best[count], atEnd[count]);
        }
      }
      if (previous !== counts) {
        for (const count of previous) {
          atEnd[count] = 0;
        }
      }
      previous = counts;
    }
  };
}

function hasInOrder(path: string, letters: string): boolean {
  let at = -1;
  for (const letter of letters) {
    at = path.indexOf(letter, at + 1);
    if (at === -1) {
      return false;
    }
  }
  return true;
}

/**
 * Makes the search. It gives the indices of the variables whose path has the letters of a query,
 * without its spaces, in order: the best first, equally good ones in the order of the file.
 * `paths` are the lowercase full paths of the variables.
 */
export function createFuzzySearch(
  { scopes, vars }: WaveHierarchy,
  paths: readonly string[]
): (query: string) => number[] {
  const lowerVars = vars.map(({ name }) => name.toLowerCase());

  return (query) => {
    const letters = query.toLowerCase().replace(/\s+/g, '');
    if (letters.length > MAX_LETTERS) {
      return [];
    }
    const readName = createReader(letters);
    const createProgress = (): Progress => ({
      best: new Array<number>(letters.length + 1).fill(0),
      atEnd: new Array<number>(letters.length + 1).fill(0),
    });
    const atStart = createProgress();

    // The variables of a scope share its path, so that is read once, for the first match in it.
    const inScopes = new Map<number, Progress>([[-1, atStart]]);
    const progressIn = (scope: number): Progress => {
      let found = inScopes.get(scope);
      if (!found) {
        const { name, parent } = scopes[scope];
        found = createProgress();
        readName(found, progressIn(parent), `${name}.`, `${name.toLowerCase()}.`, FOUND);
        inScopes.set(scope, found);
      }
      return found;
    };

    const most = letters.length * MOST_PER_LETTER;
    // One number per match, so that sorting does not call back: rating, name length, index.
    const ranks: number[] = [];
    const progress = createProgress();
    vars.forEach(({ name, scope }, index) => {
      // Much faster than the rating, and most paths end here.
      if (!hasInOrder(paths[index], letters)) {
        return;
      }
      readName(progress, progressIn(scope), name, lowerVars[index], FOUND + IN_NAME);
      const rating = progress.best[letters.length];
      if (rating > 0) {
        const length = Math.min(name.length, MAX_NAME_LENGTH);
        ranks.push(((most - rating) * (MAX_NAME_LENGTH + 1) + length) * vars.length + index);
      }
    });
    return Array.from(Float64Array.from(ranks).sort(), (rank) => rank % vars.length);
  };
}
