import { LAYOUT_COLORS } from '../../../shared/waveLayout';
import { selectedColor } from '../logic/rowColors';
import type { RowList, RowListAction } from '../logic/rowList';
import type { ContextMenuItem } from './ContextMenu';

/** The entries of a context menu for the color of the selected waves. */
export function colorItems(
  { entries, selection }: RowList,
  dispatch: (action: RowListAction) => void
): ContextMenuItem[] {
  const { hasWave, hasColor, common } = selectedColor(entries, selection.keys);
  return [
    {
      label: 'Color',
      disabled: !hasWave,
      swatches: LAYOUT_COLORS.map((color) => ({
        color,
        isChecked: color === common,
        onSelect: () => dispatch({ type: 'setColor', color }),
      })),
    },
    {
      label: 'Clear color',
      disabled: !hasColor,
      onSelect: () => dispatch({ type: 'setColor' }),
    },
  ];
}
