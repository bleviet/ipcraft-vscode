import { normalizeMemoryMap } from '../../../domain/parse';
import { buildVisibleSelections } from '../../../webview/components/outline/buildVisibleSelections';
import { arrayRegisterId, blockId, ROOT_ID } from '../../../webview/components/outline/outlineIds';

function selectionsOf(selector?: string) {
  const memoryMap = normalizeMemoryMap({
    name: 'M',
    addressBlocks: [
      {
        name: 'REGS',
        baseAddress: 0x100,
        registers: [
          {
            name: 'CH',
            offset: 0x10,
            count: 3,
            stride: 16,
            ...(selector ? { selector } : {}),
            registers: [{ name: 'GAIN', offset: 4 }],
          },
        ],
      },
    ],
  });
  return buildVisibleSelections({
    memoryMap,
    memoryMapName: 'M',
    expanded: new Set([ROOT_ID, blockId(0), arrayRegisterId(0, 0)]),
    filteredBlocks: memoryMap.addressBlocks.map((block, index) => ({ block, index })),
  });
}

const gainAddresses = (selector?: string) =>
  selectionsOf(selector)
    .filter((s) => s.type === 'register')
    .map((s) => s.meta?.absoluteAddress);

describe('buildVisibleSelections array instances', () => {
  it('places direct instances one stride apart', () => {
    expect(gainAddresses()).toEqual([0x114, 0x124, 0x134]);
  });

  it('places every instance of a banked array at the one window', () => {
    expect(gainAddresses('SEL.INDEX')).toEqual([0x114, 0x114, 0x114]);
  });
});
