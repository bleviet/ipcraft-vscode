/**
 * Reader for the "... Resource Utilization by Entity" table of a Quartus
 * `.map.rpt`, `.syn.rpt` (Quartus Prime Pro) or `.fit.rpt`. Cells read `total (self)`
 * or just `total`. The tree comes from the Full Hierarchy Name column. Quartus II and
 * Quartus Prime Standard and Lite write `|top|sys:u0|sys_pio_0:pio_0`, whose components
 * are `entity:instance`; the top component has no colon. Quartus Prime Pro writes `|` for
 * the top and `u0|pio_0` below it: plain instance names, with the entity in its own column.
 */

import type { ParsedTable, ReportNode } from './reportTree';

const STAGE_TITLES = [
  'Fitter Resource Utilization by Entity',
  'Analysis & Synthesis Resource Utilization by Entity',
];
/** Synthesis writes these instead: an incremental compilation, and Quartus Prime Pro. */
const PARTITION_TITLES = [
  'Partition for Top-Level Resource Utilization by Entity',
  'Partition "root_partition" Resource Utilization by Entity',
];
const NODE_COLUMN = 'Compilation Hierarchy Node';
const PATH_COLUMN = 'Full Hierarchy Name';
const ENTITY_COLUMN = 'Entity Name';
const NON_NUMERIC_COLUMNS = [NODE_COLUMN, PATH_COLUMN, ENTITY_COLUMN, 'Library Name'];

function splitCells(line: string): string[] {
  return line
    .trim()
    .replace(/^;/, '')
    .replace(/;$/, '')
    .split(';')
    .map((cell) => cell.trim());
}

/** The title row of the entity table of the whole design: a row whose only cell is one of the titles. */
export function findEntityTitle(lines: string[]): { index: number; name: string } | undefined {
  for (const titles of [STAGE_TITLES, PARTITION_TITLES]) {
    const index = lines.findIndex(
      (line) => line.startsWith(';') && titles.includes(splitCells(line).join(';'))
    );
    if (index >= 0) {
      return { index, name: splitCells(lines[index])[0] };
    }
  }
  return undefined;
}

/** `120.5 (6.4)` is total 120.5 and self 6.4; `65536` is a total with no self figure. */
function parseCell(cell: string): { total: number; self?: number } {
  const m = /^(-?[\d,.]+)(?:\s*\(\s*(-?[\d,.]+)\s*\))?$/.exec(cell);
  const toNumber = (s: string) => Number(s.replace(/,/g, ''));
  if (!m) {
    return { total: 0 };
  }
  return m[2] === undefined
    ? { total: toNumber(m[1]) }
    : { total: toNumber(m[1]), self: toNumber(m[2]) };
}

interface Place extends Pick<ReportNode, 'name' | 'module'> {
  /** The path of the parent row; absent for the top row. */
  parent?: string;
}

/** What a Full Hierarchy Name says about its row; `entity` is the Entity Name cell. */
function placeOf(path: string, entity: string): Place {
  if (path === '|') {
    return { name: entity, module: entity };
  }
  const cut = path.lastIndexOf('|');
  const component = path.slice(cut + 1);
  if (!path.startsWith('|')) {
    // Quartus Prime Pro. A colon is part of the name: `\gen:0:u_x` is a VHDL generate label.
    return { name: component, module: entity, parent: cut < 0 ? '|' : path.slice(0, cut) };
  }
  if (cut === 0) {
    return { name: component, module: component };
  }
  const colon = component.indexOf(':');
  return {
    name: component.slice(colon + 1),
    module: colon < 0 ? component : component.slice(0, colon),
    parent: path.slice(0, cut),
  };
}

export function parseQuartusEntities(text: string): ParsedTable {
  const lines = text.split(/\r?\n/);
  const title = findEntityTitle(lines);
  const empty: ParsedTable = { columns: [], root: { name: '', total: [], children: [] } };
  if (!title) {
    return empty;
  }
  const headerAt = lines.findIndex(
    (line, index) => index > title.index && splitCells(line).includes(NODE_COLUMN)
  );
  if (headerAt < 0) {
    return empty;
  }
  const header = splitCells(lines[headerAt]);
  const pathAt = header.indexOf(PATH_COLUMN);
  const entityAt = header.indexOf(ENTITY_COLUMN);
  const numericAt = header
    .map((name, index) => ({ name, index }))
    .filter(({ name }) => !NON_NUMERIC_COLUMNS.includes(name));
  if (pathAt < 0) {
    return empty;
  }

  let root: ReportNode | undefined;
  const byPath = new Map<string, ReportNode>();
  for (const line of lines.slice(headerAt + 1)) {
    if (!line.startsWith(';')) {
      if (line.startsWith('+') && root) {
        break;
      }
      continue;
    }
    const cells = splitCells(line);
    const path = cells[pathAt];
    if (!path) {
      continue;
    }
    const { name, module, parent } = placeOf(path, cells[entityAt]);
    const parsed = numericAt.map(({ index }) => parseCell(cells[index] ?? ''));
    const node: ReportNode = {
      name,
      module,
      total: parsed.map((p) => p.total),
      children: [],
    };
    if (parsed.some((p) => p.self !== undefined)) {
      node.self = parsed.map((p) => p.self ?? null);
    }
    byPath.set(path, node);
    if (parent === undefined) {
      root ??= node;
      continue;
    }
    byPath.get(parent)?.children.push(node);
  }
  if (!root) {
    return empty;
  }
  return { columns: numericAt.map(({ name }) => name), root };
}
