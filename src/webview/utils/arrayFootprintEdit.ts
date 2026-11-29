import { recomputeRegisterLayout } from '../algorithms/LayoutEngine';
import type { LayoutRegister } from '../algorithms/LayoutEngine';
import { YamlPathResolver } from '../services/YamlPathResolver';
import { YamlService } from '../services/YamlService';
import { serializeValue } from '../../domain/serialize';
import type { YamlPath } from '../types/editor';

/** The properties of a register array that change how many address bytes it occupies. */
export type ArrayFootprintKey = 'count' | 'stride' | 'selector';

/** Effective register width (bits) of a block-like object. */
export function blockRegWidth(block: Record<string, unknown> | undefined): number {
  const raw = block?.defaultRegWidth;
  return typeof raw === 'number' && raw > 0 ? raw : 32;
}

/**
 * Writes `key` on the register array at `arrayPath` (relative to the memory map root, like a
 * selection path) and re-stamps the offsets of every register in the array's container (the block,
 * or the parent array of a nested array), because the footprint changed. The write, the layout
 * pass and the schema sanitize land in one `applyPathEdits`, so the caller sends one update.
 * `selector: null` (or an empty string) removes the key.
 *
 * Returns the new document text, or null when the array or its container cannot be resolved.
 */
export function applyArrayFootprintEdit(
  rawText: string,
  arrayPath: YamlPath,
  key: ArrayFootprintKey,
  value: unknown
): string | null {
  const rootObj = YamlService.safeParse(rawText);
  if (!rootObj) {
    return null;
  }
  const { root, selectionRootPath } = YamlPathResolver.getMapRootInfo(rootObj);
  // Stamp the new value onto the parsed array node so the layout engine accounts for the
  // updated footprint.
  const arrayNode = YamlPathResolver.getAtPath(root, [...selectionRootPath, ...arrayPath]) as
    | Record<string, unknown>
    | undefined;
  if (!arrayNode) {
    return null;
  }
  if (key === 'selector' && (value === null || value === '')) {
    delete arrayNode.selector;
  } else {
    arrayNode[key] = value;
  }

  // The container (block for top-level arrays, parent array for nested ones) holds the sibling
  // registers needing offset repack.
  const containerPath = [...selectionRootPath, ...arrayPath.slice(0, -2)];
  const container = YamlPathResolver.getAtPath(root, containerPath) as
    | Record<string, unknown>
    | undefined;
  if (!container || !Array.isArray(container.registers)) {
    return null;
  }
  const width = blockRegWidth(container);
  const laidOut = recomputeRegisterLayout(container.registers as LayoutRegister[], width);
  const sanitizedRegs = laidOut.map(
    (r) => serializeValue(r as Record<string, unknown>, width) as Record<string, unknown>
  );
  return YamlService.applyPathEdits(rawText, [
    { path: [...containerPath, 'registers'], value: sanitizedRegs },
  ]);
}
