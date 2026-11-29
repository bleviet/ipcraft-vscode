import React from 'react';
import { fireEvent, render, screen, within } from '@testing-library/react';
import '@testing-library/jest-dom';
import ArraySelectorMarker from '../../../webview/components/outline/ArraySelectorMarker';
import Outline from '../../../webview/components/OutlinePanel';
import { VersionRefIssuesProvider } from '../../../webview/hooks/useVersionRefIssuesContext';
import { VersionContextProvider } from '../../../webview/hooks/useVersionContext';
import { normalizeMemoryMap } from '../../../domain/parse';

const ARRAY_PATH = ['addressBlocks', 0, 'registers', 1];
const SEL_REG = {
  name: 'SEL',
  offset: 0,
  fields: [{ name: 'INDEX', bits: '[3:0]', access: 'read-write' }],
};

function mapWith(array: Record<string, unknown>, ...before: Array<Record<string, unknown>>) {
  return normalizeMemoryMap({
    name: 'M',
    addressBlocks: [
      {
        name: 'REGS',
        baseAddress: 0x100,
        registers: [
          SEL_REG,
          {
            name: 'CH',
            offset: 0x10,
            stride: 16,
            registers: [{ name: 'GAIN', offset: 0 }],
            ...array,
          },
          ...before,
        ],
      },
    ],
  });
}

const direct = mapWith({ count: 4 });
const banked = mapWith({ count: 4, selector: 'SEL.INDEX' });

const row = (id: string) => document.querySelector(`[data-outline-id="${id}"]`) as HTMLElement;
const menuLabels = () =>
  Array.from(document.querySelectorAll('.fixed.z-\\[200\\] button')).map((b) =>
    b.textContent?.trim()
  );
const hasSelectorEntries = () => menuLabels().filter((l) => /Selector/.test(l ?? ''));

function setup(map = direct, extra: Record<string, jest.Mock> = {}) {
  const props = {
    onSelect: jest.fn(),
    onRename: jest.fn(),
    onRegisterAction: jest.fn(),
    onBlockAction: jest.fn(),
    onArraySelectorChange: jest.fn(),
    ...extra,
  };
  render(<Outline memoryMap={map} selectedId="block-0-arrreg-1" {...props} />);
  return props;
}

describe('ArraySelectorMarker', () => {
  it('shows the selector with an explanatory tooltip, and is not interactive', () => {
    render(<ArraySelectorMarker selector="SEL.INDEX" issues={[]} />);
    const marker = screen.getByTestId('array-selector-marker');
    expect(marker).toHaveTextContent('⇄ SEL.INDEX');
    expect(marker.title).toBe('Banked: one address window, instance chosen by SEL.INDEX');
    expect(marker.tagName).not.toBe('BUTTON');
    expect(marker).not.toHaveAttribute('tabindex');
  });

  it('turns red and shows the first message of its issues', () => {
    const issues = [
      {
        severity: 'error' as const,
        code: 'selector.register',
        path: [],
        message: 'No such register',
      },
      { severity: 'error' as const, code: 'selector.field', path: [], message: 'Second' },
    ];
    render(<ArraySelectorMarker selector="GONE.FIELD" issues={issues} />);
    const marker = screen.getByTestId('array-selector-marker');
    expect(marker.title).toBe('No such register');
    expect(marker.style.color).toBe('var(--vscode-errorForeground)');
  });
});

describe('Outline: selector marker on an array row', () => {
  it('shows nothing extra on an address-indexed array', () => {
    render(<Outline memoryMap={direct} selectedId={null} onSelect={jest.fn()} />);
    expect(screen.queryByTestId('array-selector-marker')).not.toBeInTheDocument();
    expect(row('block-0-arrreg-1')).toHaveTextContent('CH@ 0x110\u00d74\u00b716B');
  });

  it('shows the selector on a banked array, also on a count-1 array', () => {
    const { unmount } = render(
      <Outline memoryMap={banked} selectedId={null} onSelect={jest.fn()} />
    );
    expect(screen.getByTestId('array-selector-marker')).toHaveTextContent('⇄ SEL.INDEX');
    unmount();
    render(
      <Outline
        memoryMap={mapWith({ count: 1, selector: 'SEL.INDEX' })}
        selectedId={null}
        onSelect={jest.fn()}
      />
    );
    expect(screen.getByTestId('array-selector-marker')).toHaveTextContent('⇄ SEL.INDEX');
  });

  it('turns the marker red with the validation message when the selector is wrong', () => {
    const bad = mapWith({ count: 4, selector: 'GONE.FIELD' });
    render(
      <VersionContextProvider>
        <VersionRefIssuesProvider memoryMap={bad}>
          <Outline memoryMap={bad} selectedId={null} onSelect={jest.fn()} />
        </VersionRefIssuesProvider>
      </VersionContextProvider>
    );
    const marker = screen.getByTestId('array-selector-marker');
    expect(marker.title).toMatch(/Selector register GONE does not exist/);
    expect(marker.style.color).toBe('var(--vscode-errorForeground)');
  });

  it('shows every instance at the one window with its selector value', () => {
    render(<Outline memoryMap={banked} selectedId={null} onSelect={jest.fn()} />);
    expect(row('block-0-arrreg-1-el-0')).toHaveTextContent('@ 0x110 (sel = 0)');
    expect(row('block-0-arrreg-1-el-3')).toHaveTextContent('@ 0x110 (sel = 3)');
  });

  it('puts direct instances one stride apart and has no selector text', () => {
    render(<Outline memoryMap={direct} selectedId={null} onSelect={jest.fn()} />);
    expect(row('block-0-arrreg-1-el-3')).toHaveTextContent('@ 0x140');
    expect(screen.queryByText(/sel =/)).not.toBeInTheDocument();
  });
});

describe('Outline context menu: selector entries', () => {
  it('offers Set Selector on a direct array with count > 1', () => {
    setup(direct);
    fireEvent.contextMenu(row('block-0-arrreg-1'));
    expect(hasSelectorEntries()).toEqual(['Set Selector...']);
  });

  it('offers Change and Remove Selector on a banked array, before Delete', () => {
    setup(banked);
    fireEvent.contextMenu(row('block-0-arrreg-1'));
    expect(hasSelectorEntries()).toEqual(['Change Selector...', 'Remove Selector']);
    expect(menuLabels().slice(-3)).toEqual(['Change Selector...', 'Remove Selector', 'Delete']);
  });

  it('offers the same entries from the kebab button', () => {
    setup(banked);
    fireEvent.click(
      within(row('block-0-arrreg-1')).getByRole('button', { name: 'More Actions...' })
    );
    expect(hasSelectorEntries()).toEqual(['Change Selector...', 'Remove Selector']);
  });

  it('offers none on a count-1 array without a selector, but keeps Change/Remove with one', () => {
    const { unmount } = render(
      <Outline
        memoryMap={mapWith({ count: 1 })}
        selectedId={null}
        onSelect={jest.fn()}
        onRegisterAction={jest.fn()}
        onArraySelectorChange={jest.fn()}
      />
    );
    fireEvent.contextMenu(row('block-0-arrreg-1'));
    expect(hasSelectorEntries()).toEqual([]);
    unmount();

    setup(mapWith({ count: 1, selector: 'SEL.INDEX' }));
    fireEvent.contextMenu(row('block-0-arrreg-1'));
    expect(hasSelectorEntries()).toEqual(['Change Selector...', 'Remove Selector']);
  });

  it('offers none on a plain register, a block, an element or a nested register', () => {
    setup(banked);
    fireEvent.contextMenu(row('block-0-reg-0'));
    expect(hasSelectorEntries()).toEqual([]);
    fireEvent.contextMenu(row('block-0'));
    expect(hasSelectorEntries()).toEqual([]);
    fireEvent.contextMenu(row('block-0-arrreg-1-el-0'));
    expect(hasSelectorEntries()).toEqual([]);
    fireEvent.contextMenu(row('block-0-arrreg-1-el-0-reg-0'));
    expect(hasSelectorEntries()).toEqual([]);
  });

  it('offers none without onArraySelectorChange', () => {
    render(
      <Outline
        memoryMap={direct}
        selectedId={null}
        onSelect={jest.fn()}
        onRegisterAction={jest.fn()}
      />
    );
    fireEvent.contextMenu(row('block-0-arrreg-1'));
    expect(hasSelectorEntries()).toEqual([]);
  });

  it('disables Set Selector with the reason when no field can be the selector', () => {
    const noField = normalizeMemoryMap({
      name: 'M',
      addressBlocks: [
        {
          name: 'REGS',
          baseAddress: 0,
          registers: [
            {
              name: 'CH',
              offset: 0,
              count: 4,
              stride: 16,
              registers: [{ name: 'GAIN', offset: 0 }],
            },
          ],
        },
      ],
    });
    const { onArraySelectorChange } = setup(noField);
    fireEvent.contextMenu(row('block-0-arrreg-0'));
    const set = screen.getByRole('button', { name: 'Set Selector...' });
    expect(set).toBeDisabled();
    expect(screen.getAllByText(/No read-write field in a plain register/).length).toBeGreaterThan(
      0
    );
    fireEvent.click(set);
    expect(onArraySelectorChange).not.toHaveBeenCalled();
  });

  it('closes the menu and opens the picker with the candidates, then commits the pick', () => {
    const { onArraySelectorChange } = setup(direct);
    fireEvent.contextMenu(row('block-0-arrreg-1'));
    fireEvent.click(screen.getByRole('button', { name: 'Set Selector...' }));
    expect(menuLabels().filter((l) => l === 'Delete')).toEqual([]);
    expect(screen.getByRole('button', { name: 'SEL.INDEX' })).toBeInTheDocument();
    expect(screen.queryByText(/none/)).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'SEL.INDEX' }));
    expect(onArraySelectorChange).toHaveBeenCalledTimes(1);
    expect(onArraySelectorChange).toHaveBeenCalledWith(ARRAY_PATH, 'SEL.INDEX');
    expect(screen.queryByRole('button', { name: 'SEL.INDEX' })).not.toBeInTheDocument();
  });

  it('does not commit when the current selector is picked again', () => {
    const { onArraySelectorChange } = setup(banked);
    fireEvent.contextMenu(row('block-0-arrreg-1'));
    fireEvent.click(screen.getByRole('button', { name: 'Change Selector...' }));
    fireEvent.click(screen.getByRole('button', { name: 'SEL.INDEX' }));
    expect(onArraySelectorChange).not.toHaveBeenCalled();
  });

  it('lists a stale selector as invalid and selected', () => {
    setup(mapWith({ count: 4, selector: 'GONE.FIELD' }));
    fireEvent.contextMenu(row('block-0-arrreg-1'));
    fireEvent.click(screen.getByRole('button', { name: 'Change Selector...' }));
    const stale = screen.getByText('GONE.FIELD (invalid)').closest('button') as HTMLElement;
    expect(stale.querySelector('.codicon-check')?.className).not.toMatch(/opacity-0/);
  });

  it('commits null from Remove Selector and closes the menu', () => {
    const { onArraySelectorChange } = setup(banked);
    fireEvent.contextMenu(row('block-0-arrreg-1'));
    fireEvent.click(screen.getByRole('button', { name: 'Remove Selector' }));
    expect(onArraySelectorChange).toHaveBeenCalledTimes(1);
    expect(onArraySelectorChange).toHaveBeenCalledWith(ARRAY_PATH, null);
    expect(menuLabels()).toEqual([]);
  });
});

describe('Outline: the picker belongs to the array it was opened for', () => {
  function openPickerOn(map = direct) {
    const props = {
      onSelect: jest.fn(),
      onRegisterAction: jest.fn(),
      onArraySelectorChange: jest.fn(),
    };
    const view = render(<Outline memoryMap={map} selectedId={null} {...props} />);
    fireEvent.contextMenu(row('block-0-arrreg-1'));
    fireEvent.click(screen.getByRole('button', { name: 'Set Selector...' }));
    expect(screen.getByRole('button', { name: 'SEL.INDEX' })).toBeInTheDocument();
    const rerender = (next: typeof direct) =>
      view.rerender(<Outline memoryMap={next} selectedId={null} {...props} />);
    return { ...props, rerender };
  }

  it('closes for good when the array disappears, even if it comes back', () => {
    const { rerender, onSelect, onArraySelectorChange } = openPickerOn();
    const without = normalizeMemoryMap({
      name: 'M',
      addressBlocks: [{ name: 'REGS', baseAddress: 0x100, registers: [SEL_REG] }],
    });
    rerender(without);
    expect(screen.queryByRole('button', { name: 'SEL.INDEX' })).not.toBeInTheDocument();

    rerender(direct);
    expect(screen.queryByRole('button', { name: 'SEL.INDEX' })).not.toBeInTheDocument();
    // The picker no longer owns the keyboard either.
    fireEvent.keyDown(screen.getByRole('tree'), { key: 'ArrowDown' });
    expect(onSelect).toHaveBeenCalledTimes(1);
    expect(onArraySelectorChange).not.toHaveBeenCalled();
  });

  it('closes without committing when another array took the index', () => {
    const { rerender, onArraySelectorChange } = openPickerOn();
    rerender(mapWith({ count: 4, name: 'OTHER' }));
    expect(screen.queryByRole('button', { name: 'SEL.INDEX' })).not.toBeInTheDocument();
    fireEvent.keyDown(document, { key: 'Enter' });
    expect(onArraySelectorChange).not.toHaveBeenCalled();
  });

  it('stays open across a reload that keeps the same array', () => {
    const props = {
      onSelect: jest.fn(),
      onRegisterAction: jest.fn(),
      onArraySelectorChange: jest.fn(),
    };
    const view = render(<Outline memoryMap={direct} selectedId={null} {...props} />);
    fireEvent.contextMenu(row('block-0-arrreg-1'));
    fireEvent.click(screen.getByRole('button', { name: 'Set Selector...' }));
    // Same array (same row), new object, as a reload that reconciles row ids produces.
    view.rerender(<Outline memoryMap={{ ...direct }} selectedId={null} {...props} />);
    expect(screen.getByRole('button', { name: 'SEL.INDEX' })).toBeInTheDocument();
  });
});

describe('Outline: a context menu does not open over the selector picker', () => {
  it('closes the picker when a row menu opens from the kebab', () => {
    setup(direct);
    fireEvent.contextMenu(row('block-0-arrreg-1'));
    fireEvent.click(screen.getByRole('button', { name: 'Set Selector...' }));
    expect(screen.getByRole('button', { name: 'SEL.INDEX' })).toBeInTheDocument();

    fireEvent.click(within(row('block-0-reg-0')).getByRole('button', { name: 'More Actions...' }));
    expect(screen.queryByRole('button', { name: 'SEL.INDEX' })).not.toBeInTheDocument();
    expect(menuLabels()).toContain('Delete');
  });

  it('closes the picker when an address block menu opens', () => {
    setup(direct);
    fireEvent.contextMenu(row('block-0-arrreg-1'));
    fireEvent.click(screen.getByRole('button', { name: 'Set Selector...' }));
    fireEvent.contextMenu(row('block-0'));
    expect(screen.queryByRole('button', { name: 'SEL.INDEX' })).not.toBeInTheDocument();
  });
});

describe('Outline: keyboard while the selector picker is open', () => {
  function openPicker() {
    const props = setup(direct);
    fireEvent.contextMenu(row('block-0-arrreg-1'));
    fireEvent.click(screen.getByRole('button', { name: 'Set Selector...' }));
    props.onSelect.mockClear();
    return props;
  }

  it('lets the picker take Enter without the tree seeing it', () => {
    const { onSelect, onRegisterAction, onArraySelectorChange } = openPicker();
    const tree = screen.getByRole('tree');
    fireEvent.keyDown(tree, { key: 'Enter' });
    expect(onArraySelectorChange).toHaveBeenCalledWith(ARRAY_PATH, 'SEL.INDEX');
    expect(onSelect).not.toHaveBeenCalled();
    expect(onRegisterAction).not.toHaveBeenCalled();
  });

  it.each(['d', 'Delete', 'j', 'k', 'o', 'e', 'ArrowDown', 'ArrowUp', 'ArrowRight'])(
    'keeps %s away from the tree while the picker is open',
    (key) => {
      const { onSelect, onRegisterAction, onRename } = openPicker();
      fireEvent.keyDown(screen.getByRole('tree'), { key });
      expect(onSelect).not.toHaveBeenCalled();
      expect(onRegisterAction).not.toHaveBeenCalled();
      expect(onRename).not.toHaveBeenCalled();
    }
  );

  it('closes the picker with Escape and gives the keys back to the tree', () => {
    const { onSelect } = openPicker();
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(screen.queryByRole('button', { name: 'SEL.INDEX' })).not.toBeInTheDocument();
    fireEvent.keyDown(screen.getByRole('tree'), { key: 'ArrowDown' });
    expect(onSelect).toHaveBeenCalledTimes(1);
  });
});
