import { labelTexts, matchingLabels } from '../../../../webview/waveform/logic/rowLabels';

describe('labelTexts', () => {
  it('uses single letters while they are enough, the home row first', () => {
    expect(labelTexts(0)).toEqual([]);
    expect(labelTexts(3)).toEqual(['a', 's', 'd']);
    const all = labelTexts(26);
    expect(all.slice(0, 9).join('')).toBe('asdfghjkl');
    expect([...all].sort().join('')).toBe('abcdefghijklmnopqrstuvwxyz');
  });

  it('gives only as many rows two letters as needed', () => {
    const labels = labelTexts(27);
    expect(labels.slice(0, 25).every((label) => label.length === 1)).toBe(true);
    expect(labels.slice(25)).toEqual(['ma', 'ms']);
    expect(labelTexts(51).filter((label) => label.length === 1)).toHaveLength(25);
    expect(labelTexts(52).filter((label) => label.length === 1)).toHaveLength(24);
  });

  it('labels every row, and no label is the start of another', () => {
    for (let count = 0; count <= 676; count++) {
      const labels = labelTexts(count);
      expect(labels).toHaveLength(count);
      expect(new Set(labels).size).toBe(count);
      const singles = new Set(labels.filter((label) => label.length === 1));
      const doubles = labels.filter((label) => label.length === 2);
      expect(singles.size + doubles.length).toBe(count);
      expect(doubles.some((label) => singles.has(label[0]))).toBe(false);
    }
  });
});

describe('matchingLabels', () => {
  const labels = ['a', 'ma', 'ms'].map((text, index) => ({
    key: index,
    index,
    nameStart: 8,
    text,
  }));
  const match = (typed: string, key: string): string[] =>
    matchingLabels(labels, typed, key).map(({ text }) => text);

  it('narrows the labels letter by letter, in any case', () => {
    expect(match('', 'a')).toEqual(['a']);
    expect(match('', 'M')).toEqual(['ma', 'ms']);
    expect(match('m', 's')).toEqual(['ms']);
    expect(match('m', 'x')).toEqual([]);
    expect(match('', 'Escape')).toEqual([]);
    expect(match('m', 'ArrowDown')).toEqual([]);
  });
});
