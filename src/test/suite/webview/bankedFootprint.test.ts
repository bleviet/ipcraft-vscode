/**
 * Every webview layout consumer sizes a banked register array (one with a `selector`) as one
 * `stride` window, and a direct array as `count * stride`: LayoutEngine, RegisterRepacker,
 * calculateBlockSize and SpatialInsertionService all route through shared/registerSelector.
 */
import {
  recomputeBlockLayout,
  recomputeRegisterLayout,
  type LayoutRegister,
} from '../../../webview/algorithms/LayoutEngine';
import { repackRegistersForward } from '../../../webview/algorithms/RegisterRepacker';
import { calculateBlockSize } from '../../../webview/utils/blockSize';
import { SpatialInsertionService } from '../../../webview/services/SpatialInsertionService';

const reg = (name: string, offset = 0): LayoutRegister => ({ name, offset, size: 32 });
const channels = (selector?: string): LayoutRegister => ({
  name: 'CH',
  __kind: 'array',
  offset: 0,
  count: 4,
  stride: 16,
  size: 32,
  ...(selector ? { selector } : {}),
});

describe('LayoutEngine with a banked array', () => {
  it('packs the register after a banked array one window further, not count windows', () => {
    const banked = recomputeRegisterLayout([reg('SEL'), channels('SEL.INDEX'), reg('STATUS')]);
    expect(banked.map((r) => r.offset)).toEqual([0, 4, 20]);
    const direct = recomputeRegisterLayout([reg('SEL'), channels(), reg('STATUS')]);
    expect(direct.map((r) => r.offset)).toEqual([0, 4, 68]);
  });

  it('sizes a block by the banked window when placing the next block', () => {
    const blocks = recomputeBlockLayout([
      { name: 'A', baseAddress: 0, registers: [channels('SEL.INDEX')] },
      { name: 'B', baseAddress: 0, registers: [reg('R')] },
    ]);
    expect(blocks[1].baseAddress).toBe(16);
  });
});

describe('RegisterRepacker with a banked array', () => {
  it('repacks the registers after a banked array one window further', () => {
    const regs = [{ ...channels('SEL.INDEX'), offset: 0 }, reg('A', 100), reg('B', 200)];
    expect(repackRegistersForward(regs, 1).map((r) => r.offset)).toEqual([0, 16, 20]);
    const direct = [{ ...channels(), offset: 0 }, reg('A', 100), reg('B', 200)];
    expect(repackRegistersForward(direct, 1).map((r) => r.offset)).toEqual([0, 64, 68]);
  });
});

describe('calculateBlockSize with a banked array', () => {
  it('ends the block after the one window', () => {
    const array = { __kind: 'array', offset: 0x10, count: 4, stride: 16 };
    expect(calculateBlockSize({ registers: [array] })).toBe(0x10 + 64);
    expect(calculateBlockSize({ registers: [{ ...array, selector: 'SEL.INDEX' }] })).toBe(
      0x10 + 16
    );
  });

  it('reads count and stride given as text like the direct case does', () => {
    const array = { __kind: 'array', offset: 0, count: '4', stride: '16', selector: 'S.F' };
    expect(calculateBlockSize({ registers: [array] })).toBe(16);
  });
});

describe('SpatialInsertionService after a banked array', () => {
  it('inserts the next register one window after the banked array', () => {
    const registers = [
      { name: 'CH', offset: 0x10, description: '', __kind: 'array', count: 4, stride: 16 },
      { name: 'TAIL', offset: 0x50, description: '' },
    ];
    const added = (result: { items: Array<{ name: string; offset?: number }>; newIndex: number }) =>
      result.items[result.newIndex].offset;
    const direct = SpatialInsertionService.insertRegisterAfter(registers, 0);
    expect(added(direct)).toBe(0x50);

    const banked = SpatialInsertionService.insertRegisterAfter(
      [{ ...registers[0], selector: 'SEL.INDEX' }, registers[1]],
      0
    );
    expect(added(banked)).toBe(0x20);
  });
});
