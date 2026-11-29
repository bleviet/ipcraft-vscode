import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import '@testing-library/jest-dom';
import ArraySelectorChip from '../../../webview/components/outline/ArraySelectorChip';
import Outline from '../../../webview/components/OutlinePanel';
import { VersionRefIssuesProvider } from '../../../webview/hooks/useVersionRefIssuesContext';
import { VersionContextProvider } from '../../../webview/hooks/useVersionContext';
import { normalizeMemoryMap } from '../../../domain/parse';

const noIssues: never[] = [];

describe('ArraySelectorChip', () => {
  it('shows a muted affordance for an address-indexed array', () => {
    render(
      <ArraySelectorChip
        selector={undefined}
        candidates={['SEL.INDEX']}
        issues={noIssues}
        onChange={jest.fn()}
      />
    );
    const chip = screen.getByTestId('array-selector-chip');
    expect(chip).toHaveTextContent('+ sel');
    expect(chip.title).toMatch(/Address-indexed: one window per instance/);
  });

  it('shows the selector of a banked array with an explanatory tooltip', () => {
    render(
      <ArraySelectorChip
        selector="SEL.INDEX"
        candidates={['SEL.INDEX']}
        issues={noIssues}
        onChange={jest.fn()}
      />
    );
    const chip = screen.getByTestId('array-selector-chip');
    expect(chip).toHaveTextContent('sel: SEL.INDEX');
    expect(chip.title).toBe('Banked: one address window, instance chosen by SEL.INDEX');
  });

  it('opens the picker with none and the candidates, and commits the picked one', () => {
    const onChange = jest.fn();
    render(
      <ArraySelectorChip
        selector={undefined}
        candidates={['SEL.INDEX', 'OTHER.IDX']}
        issues={noIssues}
        onChange={onChange}
      />
    );
    fireEvent.click(screen.getByTestId('array-selector-chip'));
    expect(screen.getByText('-- none (address-indexed) --')).toBeInTheDocument();
    expect(screen.getByText('OTHER.IDX')).toBeInTheDocument();

    fireEvent.click(screen.getByText('SEL.INDEX'));
    expect(onChange).toHaveBeenCalledTimes(1);
    expect(onChange).toHaveBeenCalledWith('SEL.INDEX');
    expect(screen.queryByText('OTHER.IDX')).not.toBeInTheDocument();
  });

  it('clears the selector with the none entry', () => {
    const onChange = jest.fn();
    render(
      <ArraySelectorChip
        selector="SEL.INDEX"
        candidates={['SEL.INDEX']}
        issues={noIssues}
        onChange={onChange}
      />
    );
    fireEvent.click(screen.getByTestId('array-selector-chip'));
    fireEvent.click(screen.getByText('-- none (address-indexed) --'));
    expect(onChange).toHaveBeenCalledWith(null);
  });

  it('does not commit when the current choice is picked again', () => {
    const onChange = jest.fn();
    render(
      <ArraySelectorChip
        selector="SEL.INDEX"
        candidates={['SEL.INDEX']}
        issues={noIssues}
        onChange={onChange}
      />
    );
    fireEvent.click(screen.getByTestId('array-selector-chip'));
    fireEvent.click(screen.getByText('SEL.INDEX'));
    expect(onChange).not.toHaveBeenCalled();
  });

  it('keeps a stale selector in the picker as the selected option so it can be cleared', () => {
    render(
      <ArraySelectorChip
        selector="GONE.FIELD"
        candidates={['SEL.INDEX']}
        issues={noIssues}
        onChange={jest.fn()}
      />
    );
    fireEvent.click(screen.getByTestId('array-selector-chip'));
    const stale = screen.getByText('GONE.FIELD (invalid)').closest('button') as HTMLElement;
    expect(stale.querySelector('.codicon-check')?.className).not.toMatch(/opacity-0/);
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
    render(
      <ArraySelectorChip
        selector="GONE.FIELD"
        candidates={[]}
        issues={issues}
        onChange={jest.fn()}
      />
    );
    const chip = screen.getByTestId('array-selector-chip');
    expect(chip.title).toBe('No such register');
    expect(chip.style.color).toBe('var(--vscode-errorForeground)');
    expect(chip).toHaveAttribute('aria-invalid', 'true');
  });

  it('keeps its clicks, double clicks and Enter from reaching the row', () => {
    const onRowClick = jest.fn();
    const onRowDoubleClick = jest.fn();
    const onRowKeyDown = jest.fn();
    render(
      <div onClick={onRowClick} onDoubleClick={onRowDoubleClick} onKeyDown={onRowKeyDown}>
        <ArraySelectorChip
          selector={undefined}
          candidates={['SEL.INDEX']}
          issues={noIssues}
          onChange={jest.fn()}
        />
      </div>
    );
    const chip = screen.getByTestId('array-selector-chip');
    fireEvent.keyDown(chip, { key: 'Enter' });
    fireEvent.keyDown(chip, { key: ' ' });
    fireEvent.click(chip);
    fireEvent.doubleClick(chip);
    fireEvent.click(screen.getByText('SEL.INDEX'));
    expect(onRowClick).not.toHaveBeenCalled();
    expect(onRowDoubleClick).not.toHaveBeenCalled();
    expect(onRowKeyDown).not.toHaveBeenCalled();
  });

  it('lets navigation keys reach the tree', () => {
    const onRowKeyDown = jest.fn();
    render(
      <div onKeyDown={onRowKeyDown}>
        <ArraySelectorChip
          selector={undefined}
          candidates={[]}
          issues={noIssues}
          onChange={jest.fn()}
        />
      </div>
    );
    fireEvent.keyDown(screen.getByTestId('array-selector-chip'), { key: 'ArrowDown' });
    expect(onRowKeyDown).toHaveBeenCalledTimes(1);
  });
});

describe('Outline: selector chip on an array row', () => {
  const map = normalizeMemoryMap({
    name: 'M',
    addressBlocks: [
      {
        name: 'REGS',
        baseAddress: 0x100,
        registers: [
          {
            name: 'SEL',
            offset: 0,
            fields: [{ name: 'INDEX', bits: '[3:0]', access: 'read-write' }],
          },
          {
            name: 'CH',
            offset: 0x10,
            count: 4,
            stride: 16,
            selector: 'SEL.INDEX',
            registers: [{ name: 'GAIN', offset: 0 }],
          },
        ],
      },
    ],
  });

  it('shows the selector, lists the candidates and reports the array path on change', () => {
    const onArraySelectorChange = jest.fn();
    render(
      <Outline
        memoryMap={map}
        selectedId={null}
        onSelect={jest.fn()}
        onArraySelectorChange={onArraySelectorChange}
      />
    );
    const chip = screen.getByTestId('array-selector-chip');
    expect(chip).toHaveTextContent('sel: SEL.INDEX');

    fireEvent.click(chip);
    fireEvent.click(screen.getByText('-- none (address-indexed) --'));
    expect(onArraySelectorChange).toHaveBeenCalledWith(['addressBlocks', 0, 'registers', 1], null);
  });

  it('shows every instance at the one window with its selector value', () => {
    render(<Outline memoryMap={map} selectedId={null} onSelect={jest.fn()} />);
    expect(screen.getByText(/CH\[0\]/).closest('[data-outline-id]')).toHaveTextContent(
      '@ 0x110 (sel = 0)'
    );
    expect(screen.getByText(/CH\[3\]/).closest('[data-outline-id]')).toHaveTextContent(
      '@ 0x110 (sel = 3)'
    );
  });

  it('puts direct instances one stride apart and has no selector text', () => {
    const direct = normalizeMemoryMap({
      name: 'M',
      addressBlocks: [
        {
          name: 'REGS',
          baseAddress: 0x100,
          registers: [
            {
              name: 'CH',
              offset: 0x10,
              count: 4,
              stride: 16,
              registers: [{ name: 'GAIN', offset: 0 }],
            },
          ],
        },
      ],
    });
    render(<Outline memoryMap={direct} selectedId={null} onSelect={jest.fn()} />);
    expect(screen.getByText(/CH\[3\]/).closest('[data-outline-id]')).toHaveTextContent('@ 0x140');
    expect(screen.queryByText(/sel =/)).not.toBeInTheDocument();
  });

  it('offers no chip on a count-1 array, but keeps a selector already set there visible', () => {
    const single = (selector?: string) =>
      normalizeMemoryMap({
        name: 'M',
        addressBlocks: [
          {
            name: 'REGS',
            baseAddress: 0,
            registers: [
              {
                name: 'SEL',
                offset: 0,
                fields: [{ name: 'INDEX', bits: '[3:0]', access: 'read-write' }],
              },
              {
                name: 'CH',
                offset: 0x10,
                count: 1,
                stride: 16,
                ...(selector ? { selector } : {}),
                registers: [{ name: 'GAIN', offset: 0 }],
              },
            ],
          },
        ],
      });
    const { unmount } = render(
      <Outline
        memoryMap={single()}
        selectedId={null}
        onSelect={jest.fn()}
        onArraySelectorChange={jest.fn()}
      />
    );
    expect(screen.queryByTestId('array-selector-chip')).not.toBeInTheDocument();
    unmount();

    render(
      <Outline
        memoryMap={single('SEL.INDEX')}
        selectedId={null}
        onSelect={jest.fn()}
        onArraySelectorChange={jest.fn()}
      />
    );
    expect(screen.getByTestId('array-selector-chip')).toHaveTextContent('sel: SEL.INDEX');
  });

  it('turns the chip red with the validation message when the selector is wrong', () => {
    const bad = normalizeMemoryMap({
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
              selector: 'GONE.FIELD',
              registers: [{ name: 'GAIN', offset: 0 }],
            },
          ],
        },
      ],
    });
    render(
      <VersionContextProvider>
        <VersionRefIssuesProvider memoryMap={bad}>
          <Outline
            memoryMap={bad}
            selectedId={null}
            onSelect={jest.fn()}
            onArraySelectorChange={jest.fn()}
          />
        </VersionRefIssuesProvider>
      </VersionContextProvider>
    );
    const chip = screen.getByTestId('array-selector-chip');
    expect(chip.title).toMatch(/Selector register GONE does not exist/);
    expect(chip.style.color).toBe('var(--vscode-errorForeground)');
  });
});

describe('Outline: keyboard while the selector picker is open', () => {
  const map = normalizeMemoryMap({
    name: 'M',
    addressBlocks: [
      {
        name: 'REGS',
        baseAddress: 0,
        registers: [
          {
            name: 'SEL',
            offset: 0,
            fields: [{ name: 'INDEX', bits: '[3:0]', access: 'read-write' }],
          },
          {
            name: 'CH',
            offset: 0x10,
            count: 4,
            stride: 16,
            registers: [{ name: 'GAIN', offset: 0 }],
          },
        ],
      },
    ],
  });

  function setup() {
    const onSelect = jest.fn();
    const onRegisterAction = jest.fn();
    const onRename = jest.fn();
    const onArraySelectorChange = jest.fn();
    render(
      <Outline
        memoryMap={map}
        selectedId="block-0-arrreg-1"
        onSelect={onSelect}
        onRename={onRename}
        onRegisterAction={onRegisterAction}
        onArraySelectorChange={onArraySelectorChange}
      />
    );
    const chip = screen.getByTestId('array-selector-chip');
    chip.focus();
    return { chip, onSelect, onRegisterAction, onRename, onArraySelectorChange };
  }

  it('lets the picker take ArrowDown and Enter without the tree seeing them', () => {
    const { chip, onSelect, onRegisterAction, onArraySelectorChange } = setup();
    fireEvent.click(chip);
    onSelect.mockClear();
    fireEvent.keyDown(chip, { key: 'ArrowDown' });
    fireEvent.keyDown(chip, { key: 'Enter' });
    expect(onArraySelectorChange).toHaveBeenCalledWith(
      ['addressBlocks', 0, 'registers', 1],
      'SEL.INDEX'
    );
    expect(onSelect).not.toHaveBeenCalled();
    expect(onRegisterAction).not.toHaveBeenCalled();
    expect(screen.queryByText('-- none (address-indexed) --')).not.toBeInTheDocument();
  });

  it.each(['d', 'Delete', 'j', 'k', 'o', 'e', 'ArrowUp', 'ArrowRight'])(
    'keeps %s away from the tree while the picker is open',
    (key) => {
      const { chip, onSelect, onRegisterAction, onRename } = setup();
      fireEvent.click(chip);
      onSelect.mockClear();
      fireEvent.keyDown(chip, { key });
      expect(onSelect).not.toHaveBeenCalled();
      expect(onRegisterAction).not.toHaveBeenCalled();
      expect(onRename).not.toHaveBeenCalled();
    }
  );

  it('closes the picker with Escape', () => {
    const { chip } = setup();
    fireEvent.click(chip);
    fireEvent.keyDown(chip, { key: 'Escape' });
    expect(screen.queryByText('-- none (address-indexed) --')).not.toBeInTheDocument();
  });

  it('with the picker closed, Enter opens it without the tree acting, and arrows reach the tree', () => {
    const { chip, onSelect } = setup();
    fireEvent.keyDown(chip, { key: 'ArrowDown' });
    expect(onSelect).toHaveBeenCalledTimes(1);
    onSelect.mockClear();
    fireEvent.keyDown(chip, { key: 'Enter' });
    expect(onSelect).not.toHaveBeenCalled();
  });
});
