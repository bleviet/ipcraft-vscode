/**
 * Outline context menu (right-click and the kebab button on a row): which items each kind of row
 * offers, the arguments they report, and when the menu closes.
 */
import React from 'react';
import { fireEvent, render, screen, within } from '@testing-library/react';
import '@testing-library/jest-dom';
import Outline from '../../../webview/components/OutlinePanel';
import { normalizeMemoryMap } from '../../../domain/parse';

const map = normalizeMemoryMap({
  name: 'M',
  addressBlocks: [
    {
      name: 'REGS',
      baseAddress: 0,
      registers: [
        { name: 'CTRL', offset: 0 },
        { name: 'STATUS', offset: 4 },
        {
          name: 'CH',
          offset: 0x10,
          count: 2,
          stride: 16,
          registers: [{ name: 'GAIN', offset: 0 }],
        },
      ],
    },
  ],
});

function setup() {
  const onRegisterAction = jest.fn();
  const onBlockAction = jest.fn();
  render(
    <Outline
      memoryMap={map}
      selectedId={null}
      onSelect={jest.fn()}
      onRegisterAction={onRegisterAction}
      onBlockAction={onBlockAction}
    />
  );
  return { onRegisterAction, onBlockAction };
}

const row = (id: string) => document.querySelector(`[data-outline-id="${id}"]`) as HTMLElement;
const labels = () =>
  Array.from(document.querySelectorAll('.fixed.z-\\[200\\] button')).map((b) =>
    b.textContent?.trim()
  );
const item = (name: string, nth = 0) => screen.getAllByRole('button', { name })[nth];

describe('Outline context menu', () => {
  it('offers block insertions and delete on an address block', () => {
    const { onBlockAction } = setup();
    fireEvent.contextMenu(row('block-0'));
    expect(labels()).toEqual(['Address Block', 'RAM', 'Address Block', 'RAM', 'Delete']);

    fireEvent.click(item('Address Block', 0));
    expect(onBlockAction).toHaveBeenLastCalledWith(0, 'insertBefore', 'block');
    expect(labels()).toEqual([]);

    fireEvent.contextMenu(row('block-0'));
    fireEvent.click(item('RAM', 1));
    expect(onBlockAction).toHaveBeenLastCalledWith(0, 'insertAfter', 'ram');

    fireEvent.contextMenu(row('block-0'));
    fireEvent.click(item('Delete'));
    expect(onBlockAction).toHaveBeenLastCalledWith(0, 'delete');
  });

  it('offers register, flat array and nested array on a top-level register', () => {
    const { onRegisterAction } = setup();
    fireEvent.contextMenu(row('block-0-reg-1'));
    expect(labels()).toEqual([
      'Register',
      'Flat Array',
      'Nested Array',
      'Register',
      'Flat Array',
      'Nested Array',
      'Delete',
    ]);

    fireEvent.click(item('Flat Array', 0));
    expect(onRegisterAction).toHaveBeenLastCalledWith(0, 1, 'insertBefore', 'flat-array');
    fireEvent.contextMenu(row('block-0-reg-1'));
    fireEvent.click(item('Nested Array', 1));
    expect(onRegisterAction).toHaveBeenLastCalledWith(0, 1, 'insertAfter', 'array');
    fireEvent.contextMenu(row('block-0-reg-1'));
    fireEvent.click(item('Register', 0));
    expect(onRegisterAction).toHaveBeenLastCalledWith(0, 1, 'insertBefore', 'register');
    fireEvent.contextMenu(row('block-0-reg-1'));
    fireEvent.click(item('Delete'));
    expect(onRegisterAction).toHaveBeenLastCalledWith(0, 1, 'delete');
  });

  it('offers the same items on a top-level array, from right-click and from the kebab', () => {
    const { onRegisterAction } = setup();
    const expected = [
      'Register',
      'Flat Array',
      'Nested Array',
      'Register',
      'Flat Array',
      'Nested Array',
      'Delete',
    ];
    fireEvent.contextMenu(row('block-0-arrreg-2'));
    expect(labels()).toEqual(expected);
    fireEvent.click(item('Delete'));
    expect(onRegisterAction).toHaveBeenLastCalledWith(0, 2, 'delete');

    fireEvent.click(
      within(row('block-0-arrreg-2')).getByRole('button', { name: 'More Actions...' })
    );
    expect(labels()).toEqual(expected);
    fireEvent.click(item('Register', 1));
    expect(onRegisterAction).toHaveBeenLastCalledWith(0, 2, 'insertAfter', 'register');
  });

  it('offers only Insert Register on an array element', () => {
    const { onRegisterAction } = setup();
    fireEvent.contextMenu(row('block-0-arrreg-2-el-0'));
    expect(labels()).toEqual(['Insert Register']);
    fireEvent.click(item('Insert Register'));
    expect(onRegisterAction).toHaveBeenCalledWith(0, undefined, 'insertAfter', 'register', 2);
    expect(labels()).toEqual([]);
  });

  it('offers register insertions and delete on a register inside an array', () => {
    const { onRegisterAction } = setup();
    fireEvent.contextMenu(row('block-0-arrreg-2-el-0-reg-0'));
    expect(labels()).toEqual(['Register', 'Register', 'Delete']);
    fireEvent.click(item('Register', 0));
    expect(onRegisterAction).toHaveBeenLastCalledWith(0, 0, 'insertBefore', 'register', 2);
    fireEvent.contextMenu(row('block-0-arrreg-2-el-0-reg-0'));
    fireEvent.click(item('Register', 1));
    expect(onRegisterAction).toHaveBeenLastCalledWith(0, 0, 'insertAfter', 'register', 2);
    fireEvent.contextMenu(row('block-0-arrreg-2-el-0-reg-0'));
    fireEvent.click(item('Delete'));
    expect(onRegisterAction).toHaveBeenLastCalledWith(0, 0, 'delete', undefined, 2);
  });

  it('closes on Escape and on a pointer press outside, not on a press inside', () => {
    setup();
    fireEvent.contextMenu(row('block-0-reg-1'));
    const menuItem = item('Delete');
    fireEvent.pointerDown(menuItem);
    expect(labels()).not.toEqual([]);
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(labels()).toEqual([]);

    fireEvent.contextMenu(row('block-0-reg-1'));
    fireEvent.pointerDown(document.body);
    expect(labels()).toEqual([]);
  });

  it('opens no menu without the matching action callback', () => {
    render(<Outline memoryMap={map} selectedId={null} onSelect={jest.fn()} />);
    fireEvent.contextMenu(row('block-0-reg-1'));
    expect(labels()).toEqual([]);
  });
});
