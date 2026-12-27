import { movedText } from '../../../../webview/waveform/logic/movedText';
import { entryKey, type WaveEntry } from '../../../../webview/waveform/logic/rowEntries';
import {
  createRowList,
  EMPTY_ROW_LIST,
  reduceRowList,
  type RowList,
} from '../../../../webview/waveform/logic/rowList';
import { EMPTY_SELECTION } from '../../../../webview/waveform/logic/selection';

const signal = (varIndex: number): WaveEntry => ({ kind: 'signal', varIndex, radix: 'hex' });
const list: RowList = {
  ...EMPTY_ROW_LIST,
  ...createRowList(
    [
      signal(0),
      {
        ...{ kind: 'group', id: 1, name: 'Bus', origin: null, isCollapsed: false },
        members: [signal(1), signal(2), signal(3)],
      },
    ],
    EMPTY_SELECTION
  ),
};
const textAt = (...keys: number[]): string =>
  movedText(
    keys.reduce(
      (each, key, at) =>
        reduceRowList(each, at === 0 ? { type: 'select', key } : { type: 'activate', key }),
      list
    ),
    (entry) => (entry.kind === 'group' ? entry.name : `${entryKey(entry)}`)
  );

it('says where the active row is', () => {
  expect(textAt(2)).toBe('Moved to position 2 of 3 in Bus');
  expect(textAt(0)).toBe('Moved to position 1 of 2');
  expect(textAt()).toBe('');
});

it('says where a selected group is when a row in it is the active one', () => {
  expect(textAt(-1, 3)).toBe('Moved to position 2 of 2');
});
