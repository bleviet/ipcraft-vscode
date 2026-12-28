/**
 * The entry of a menu that the letters typed so far find; -1 without one. It starts at the active
 * one, and after it for a first letter. The same letter again goes to the next with it.
 */
export function findByLetters(labels: readonly string[], typed: string, active: number): number {
  const search = (text: string, from: number): number => {
    const wanted = text.toLowerCase();
    for (let step = 0; step < labels.length; step++) {
      const at = (Math.max(from, 0) + step) % labels.length;
      if (labels[at].toLowerCase().startsWith(wanted)) {
        return at;
      }
    }
    return -1;
  };
  const found = search(typed, typed.length === 1 ? active + 1 : active);
  const isRepeated = [...typed].every((letter) => letter === typed[0]);
  return found === -1 && isRepeated ? search(typed[0], active + 1) : found;
}
