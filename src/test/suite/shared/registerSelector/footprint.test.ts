import {
  addressInstances,
  arrayFootprint,
  instanceOffset,
  isBankedArray,
} from '../../../../shared/registerSelector/footprint';
import { parseSelectorRef } from '../../../../shared/registerSelector/selectorRef';

describe('register array footprint', () => {
  it('a direct array occupies one window per instance', () => {
    const array = { count: 12, stride: 16 };
    expect(isBankedArray(array)).toBe(false);
    expect(addressInstances(array)).toBe(12);
    expect(arrayFootprint(array, 4)).toBe(192);
  });

  it('a banked array occupies one window', () => {
    const array = { count: 12, stride: 16, selector: 'SEL.INDEX' };
    expect(isBankedArray(array)).toBe(true);
    expect(addressInstances(array)).toBe(1);
    expect(arrayFootprint(array, 4)).toBe(16);
  });

  it('a register without count or stride uses the fallback stride once', () => {
    expect(addressInstances({})).toBe(1);
    expect(arrayFootprint({}, 4)).toBe(4);
    expect(arrayFootprint({ count: 3 }, 4)).toBe(12);
  });

  it('ignores an empty or null selector and a selector on a non-array', () => {
    expect(isBankedArray({ count: 4, stride: 4, selector: '' })).toBe(false);
    expect(isBankedArray({ count: 4, stride: 4, selector: null })).toBe(false);
    expect(isBankedArray({ count: 1, stride: 4, selector: 'S.F' })).toBe(false);
    expect(addressInstances({ count: 1, selector: 'S.F' })).toBe(1);
  });
});

describe('parseSelectorRef', () => {
  it('splits REGISTER.FIELD', () => {
    expect(parseSelectorRef('CHANNEL_SEL.INDEX')).toEqual({
      register: 'CHANNEL_SEL',
      field: 'INDEX',
    });
  });

  it.each(['SEL', 'SEL.', '.F', 'A.B.C', '1A.B', 'A B.C', ''])('rejects %p', (text) => {
    expect(parseSelectorRef(text)).toBeNull();
  });
});

describe('instanceOffset', () => {
  it('places direct instances one stride apart', () => {
    const array = { count: 4, stride: 16 };
    expect([0, 1, 3].map((i) => instanceOffset(array, i, 4))).toEqual([0, 16, 48]);
  });

  it('puts every instance of a banked array at the one window', () => {
    const array = { count: 4, stride: 16, selector: 'SEL.INDEX' };
    expect([0, 1, 3].map((i) => instanceOffset(array, i, 4))).toEqual([0, 0, 0]);
  });

  it('uses the fallback stride for an array without one', () => {
    expect(instanceOffset({ count: 4 }, 2, 4)).toBe(8);
  });
});
