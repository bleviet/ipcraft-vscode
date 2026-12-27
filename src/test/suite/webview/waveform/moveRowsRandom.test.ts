/** Random moves of rows, beside a model that is as simple as possible. */

import type { WaveStreamFormat } from '../../../../shared/messages/waveform';
import { createRowMoves } from '../../../../webview/waveform/logic/dropPlace';
import type { Place } from '../../../../webview/waveform/logic/moveEntries';
import {
  entryKey,
  forEachEntry,
  membersOf,
  type WaveEntry,
} from '../../../../webview/waveform/logic/rowEntries';
import { nameIndent, ROW_HEIGHT } from '../../../../webview/waveform/logic/rowGeometry';
import type { RowHistoryAction } from '../../../../webview/waveform/logic/rowHistory';
import { act, add, load, openPage, save, setFormats, type LayoutPage } from './layoutPage';
import { field, format, packetFormat, section } from './packetData';
import { file } from './runFiles';
import { showEntries } from './showEntries';

const stream = (name: string): string[] =>
  ['aclk', 's_tdata[15:0]', 's_tvalid', 's_tready'].map((each) => `tb.${name}.${each}`);
const design = file(...stream('u0'), ...stream('u1'), 'tb.a', 'tb.b', 'tb.c', 'tb.d');
const HEADER = field('header', 0, 8, {
  fields: [field('low', 0, 4, { fields: [field('bit', 0, 1)] }), field('high', 4, 4)],
});
const formatOf = (index: number): WaveStreamFormat => ({
  stream: index,
  format: packetFormat(
    format(section('all', { tdata: [HEADER, field('body', 8, 4), field('crc', 12, 4)] })),
    index + 1
  ),
});

interface Node {
  key: number;
  kind: WaveEntry['kind'];
  members: Node[];
}
const modelOf = (entries: readonly WaveEntry[]): Node[] =>
  entries.map((entry) => ({
    key: entryKey(entry),
    kind: entry.kind,
    members: modelOf(membersOf(entry)),
  }));

/** Marks the new place, takes the moved nodes out, puts them at the mark, and clears up. */
function moveInModel(roots: Node[], moved: ReadonlySet<number>, { parent, before }: Place): Node[] {
  const root: Node = { key: NaN, kind: 'group', members: roots };
  const mark: Node = { key: NaN, kind: 'signal', members: [] };
  const all = (node: Node): Node[] => [node, ...node.members.flatMap(all)];
  const target = parent === null ? root : all(root).find(({ key }) => key === parent)!;
  const at = target.members.findIndex(({ key }) => key === before);
  target.members.splice(before === null ? target.members.length : at, 0, mark);
  const block = all(root).filter(({ key }) => moved.has(key));
  for (const node of all(root)) {
    node.members = node.members.filter((member) => !block.includes(member));
  }
  for (const node of all(root)) {
    const index = node.members.indexOf(mark);
    if (index !== -1) {
      node.members.splice(index, 1, ...block);
    }
  }
  const hasWave = ({ kind, members }: Node): boolean =>
    kind === 'group' ? members.some(hasWave) : kind !== 'divider';
  const clear = (nodes: Node[]): Node[] =>
    nodes
      .filter((node) => node.kind !== 'group' || hasWave(node))
      .map((node) => ({ ...node, members: clear(node.members) }));
  return clear(root.members);
}

/**
 * What must be true of the rows, whatever the user moves. Gives the rows in fields that they do not
 * come from: only grouping brings them there.
 */
function checkRules(entries: readonly WaveEntry[]): string[] {
  const foreign: string[] = [];
  const check = (members: readonly WaveEntry[], data?: WaveEntry, around?: WaveEntry): void => {
    for (const entry of members) {
      const isPacketRow = entry.kind === 'packet' || entry.kind === 'field';
      if (entry.kind === 'signal' || (isPacketRow && !data)) {
        expect(data).toBeUndefined();
        expect(isPacketRow).toBe(false);
      }
      if (isPacketRow && data?.kind === 'signal') {
        expect(entry.stream).toBe(data.source!.stream);
      }
      if (isPacketRow && around?.kind === 'field') {
        const path = entry.kind === 'field' ? entry.field.path : 'packet';
        if (!path.startsWith(`${around.field.path}.`)) {
          foreign.push(`${entry.stream} ${path} in ${around.field.path}`);
        }
      }
      const inner = entry.kind === 'field' ? entry : around;
      check(membersOf(entry), entry.kind === 'signal' ? entry : data, inner);
    }
  };
  check(entries);
  return foreign;
}

const keysIn = (entries: readonly WaveEntry[]): number[] => {
  const keys: number[] = [];
  forEachEntry(entries, (entry) => keys.push(entryKey(entry)));
  return keys;
};

/** The number of entries with others in them. */
const parentsIn = (entries: readonly WaveEntry[]): number => {
  let count = 0;
  forEachEntry(entries, (entry) => (count += membersOf(entry).length > 0 ? 1 : 0));
  return count;
};

it('moves random rows as the model does, and undo brings them back', () => {
  let seed = 7;
  const random = (limit: number): number => {
    seed = (seed * 48271) % 2147483647;
    return seed % limit;
  };
  const counts = { drops: 0, refused: 0, steps: 0, returns: 0, hidden: 0, vanished: 0 };

  for (let round = 0; round < 60; round++) {
    let page: LayoutPage = setFormats(openPage(design), formatOf(0), formatOf(1));
    page = add(page, /./);
    const list = () => page.history.list;
    const click = (more = {}): RowHistoryAction => ({
      type: 'click',
      key: list().keys[random(list().keys.length)],
      modifiers: { shiftKey: false, ctrlKey: false, metaKey: false, ...more },
    });
    const select = (): void => {
      page = act(page, click());
      for (let more = random(4) - 1; more > 0; more--) {
        page = act(page, click(random(2) ? { ctrlKey: true } : { shiftKey: true }));
      }
    };

    for (let turn = 0; turn < 25; turn++) {
      const what = random(8);
      if (what === 0) {
        select();
        page = act(page, { type: 'group' }, { type: 'rename', name: `G${turn}` });
        page = random(2) ? act(page, { type: 'collapse', isCollapsed: true }) : page;
        continue;
      }
      if (what === 1) {
        page = act(page, click(), { type: 'insertDivider' }, { type: 'rename', name: `D${turn}` });
        continue;
      }
      if (what === 2) {
        page = act(page, click(), { type: 'collapse' });
        continue;
      }
      select();
      const { entries, keys, rows, selection } = list();
      if (selection.keys.size === 0) {
        continue;
      }
      const before = page;
      const moves = createRowMoves(list(), selection.keys);
      const moved = new Set(moves.moved.map(entryKey));

      if (what < 6) {
        const x = nameIndent(random(5)) + random(16) - 8;
        const closed = rows.findIndex(
          ({ entry }) =>
            entry.kind === 'group' && entry.isCollapsed && !selection.keys.has(entryKey(entry))
        );
        const row =
          closed !== -1 && random(3) === 0
            ? closed + 0.5
            : random((rows.length + 1) * ROW_HEIGHT) / ROW_HEIGHT;
        const place = moves.placeAt(x, row * ROW_HEIGHT);
        if (!place) {
          counts.refused++;
          continue;
        }
        page = act(page, { type: 'drop', keys: new Set(selection.keys), place });
        counts.drops++;
        const after = list();
        expect(modelOf(after.entries)).toEqual(moveInModel(modelOf(entries), moved, place));

        // It is where the line was, at its level.
        const landed = after.keys.indexOf(entryKey(moves.moved[0]));
        if (landed === -1) {
          counts.hidden++;
          expect(after.selection.keys).toEqual(new Set([place.parent]));
        } else {
          const above = keys.filter(
            (key, index) => index < place.line && !moves.isMoved(index) && after.keys.includes(key)
          );
          expect(landed).toBe(above.length);
          const vanished = keys.length - after.keys.length;
          counts.vanished += vanished > 0 ? 1 : 0;
          expect(after.rows[landed].depth).toBe(place.depth);
          moved.forEach((key) => expect(after.selection.keys.has(key)).toBe(true));
        }
      } else {
        const direction = random(2) ? 1 : -1;
        page = act(page, { type: 'moveRows', direction, isRepeat: false });
        if (list() === before.history.list) {
          continue;
        }
        counts.steps++;
        // A field without rows left in it is one without sub-fields, which nothing gets into.
        const isComplete = parentsIn(list().entries) === parentsIn(entries);
        const order = keysIn(entries);
        const block = keysIn(moves.moved);
        const start = order.indexOf(block[0]);
        const isBlock = block.every((key, index) => order[start + index] === key);
        const siblings = new Set(
          moves.moved.map((entry) => rows[keys.indexOf(entryKey(entry))].depth)
        );
        if (isComplete && isBlock && siblings.size === 1) {
          const back: RowHistoryAction = {
            type: 'moveRows',
            direction: direction === 1 ? -1 : 1,
            isRepeat: false,
          };
          expect(showEntries(act(page, back).history.list.entries)).toEqual(showEntries(entries));
          counts.returns++;
        }
      }

      const after = list();
      expect(checkRules(entries)).toEqual(expect.arrayContaining(checkRules(after.entries)));
      const undone = act(page, { type: 'undo' });
      expect(undone.history.list.entries).toBe(entries);
      expect(undone.history.list.selection).toEqual(selection);
      expect(act(undone, { type: 'redo' }).history.list.entries).toBe(after.entries);
    }

    const saved = save(page);
    const again = load(setFormats(openPage(design), formatOf(0), formatOf(1)), saved);
    expect(showEntries(again.history.list.entries)).toEqual(showEntries(list().entries));
    expect(save(again)).toEqual(saved);
  }
  // Each kind of move has been there.
  Object.values(counts).forEach((count) => expect(count).toBeGreaterThan(10));
});
