import React, { useCallback, useEffect, useState } from 'react';
import type { NormalizedMemoryMap } from '../../../domain/internal.types';
import { selectorCandidates } from '../../../shared/registerSelector';
import ArraySelectorPicker from './ArraySelectorPicker';
import type { ArraySelectorMenuEntries, OutlineContextMenuTarget } from './OutlineContextMenu';
import { isArrayNode, type YamlPath } from './types';

/** The array the picker was opened for: its place and its row identity (`rowId`). */
interface PickerTarget {
  x: number;
  y: number;
  blockIndex: number;
  regIndex: number;
  rowId: string;
}

/**
 * The selector flow of the Outline's context menu: which array rows get the selector entries,
 * the picker those entries open, and the commit through `onArraySelectorChange`. The picker is
 * tied to the array's `rowId` (stable across reloads) and closes for good as soon as that array is
 * no longer at the place it was opened for, so a reload can never redirect it to another array.
 */
export function useArraySelectorMenu(
  memoryMap: NormalizedMemoryMap,
  onArraySelectorChange?: (arrayPath: YamlPath, selector: string | null) => void
) {
  const [pickerTarget, setPickerTarget] = useState<PickerTarget | null>(null);
  const closePicker = useCallback(() => setPickerTarget(null), []);

  const arrayAt = (blockIndex: number, regIndex: number) => {
    const block = memoryMap.addressBlocks?.[blockIndex];
    const node = block?.registers?.[regIndex];
    return block && isArrayNode(node) ? { block, array: node } : undefined;
  };
  const arrayPath = (blockIndex: number, regIndex: number): YamlPath => [
    'addressBlocks',
    blockIndex,
    'registers',
    regIndex,
  ];

  /** The menu entries for a top-level array that can be banked or already is; else undefined. */
  const entriesFor = (target: OutlineContextMenuTarget): ArraySelectorMenuEntries | undefined => {
    const { blockIndex, regIndex, parentRegIndex } = target;
    if (!onArraySelectorChange || regIndex === undefined || parentRegIndex !== undefined) {
      return undefined;
    }
    const found = arrayAt(blockIndex, regIndex);
    if (!found || ((found.array.count ?? 1) <= 1 && !found.array.selector)) {
      return undefined;
    }
    return {
      selector: found.array.selector,
      hasCandidates: selectorCandidates(found.block, found.array.count ?? 1).length > 0,
      onChoose: () =>
        setPickerTarget({
          x: target.x,
          y: target.y,
          blockIndex,
          regIndex,
          rowId: found.array.rowId,
        }),
      onRemove: () => onArraySelectorChange(arrayPath(blockIndex, regIndex), null),
    };
  };

  const candidate = pickerTarget && arrayAt(pickerTarget.blockIndex, pickerTarget.regIndex);
  const found = candidate?.array.rowId === pickerTarget?.rowId ? candidate : undefined;
  useEffect(() => {
    if (pickerTarget && !found) {
      setPickerTarget(null);
    }
  }, [pickerTarget, found]);

  const picker =
    pickerTarget && found && onArraySelectorChange ? (
      <ArraySelectorPicker
        position={pickerTarget}
        candidates={selectorCandidates(found.block, found.array.count ?? 1)}
        selector={found.array.selector}
        onChange={(selector) =>
          onArraySelectorChange(arrayPath(pickerTarget.blockIndex, pickerTarget.regIndex), selector)
        }
        onClose={closePicker}
      />
    ) : null;

  return { entriesFor, picker, isPickerOpen: picker !== null, closePicker };
}
