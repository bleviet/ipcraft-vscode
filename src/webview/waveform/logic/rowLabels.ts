/** The letters that stand for the rows in view while the user picks one. */

/** The home row first, then the rows above and below it. */
const LETTERS = Array.from('asdfghjklqwertyuiopzxcvbnm');

/**
 * Labels for `count` rows, one letter each while the letters are enough. With more rows the last
 * letters start labels of two, so no label is the start of another. There are at most 676.
 */
export function labelTexts(count: number): string[] {
  const { length } = LETTERS;
  // A letter that starts others gives up its own label, so it adds one less than the alphabet.
  const starts = Math.min(Math.max(Math.ceil((count - length) / (length - 1)), 0), length);
  const single = LETTERS.slice(0, length - starts);
  const double = LETTERS.slice(length - starts).flatMap((start) =>
    LETTERS.map((letter) => start + letter)
  );
  return [...single, ...double].slice(0, count);
}

/** A row with its label. */
export interface RowLabel {
  /** Key of the row. */
  key: number;
  index: number;
  /** Where its name starts, in pixels. */
  nameStart: number;
  text: string;
}

/** The labels that match after another letter; none when it fits no label. */
export function matchingLabels(
  labels: readonly RowLabel[],
  typed: string,
  key: string
): RowLabel[] {
  const start = typed + key.toLowerCase();
  return labels.filter(({ text }) => text.startsWith(start));
}
