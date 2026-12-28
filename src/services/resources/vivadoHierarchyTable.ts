/**
 * Reader for the "Utilization by Hierarchy" table of `report_utilization
 * -hierarchical`. The tree is encoded in the Instance cell (two leading spaces
 * per level). A `(name)` row is the logic of its parent cell itself when it has
 * the parent's name, else a child block that Vivado lists only by its own logic.
 * Cells read `48`, or `48(0.12%)` with `-hierarchical_percentages`. Columns are
 * taken from the header row by text. The table ends at its closing border: more
 * reports can follow in the same file (`-append`).
 */

import type { ParsedTable, ReportNode } from './reportTree';

const NON_NUMERIC_COLUMNS = ['Instance', 'Module', 'PR Attribute'];
const SELF_ROW = /^\((.*)\)$/;

function splitCells(line: string): string[] {
  return line.slice(line.indexOf('|') + 1, line.lastIndexOf('|')).split('|');
}

function toNumber(cell: string): number {
  const value = Number(
    cell
      .trim()
      .replace(/\([\d.]+%\)$/, '')
      .replace(/,/g, '')
  );
  return Number.isNaN(value) ? 0 : value;
}

/** Depth of an Instance cell: one padding space, then two spaces per level. */
function depthOf(cell: string): number {
  const indent = cell.length - cell.trimStart().length;
  return Math.max(0, Math.floor((indent - 1) / 2));
}

export function parseVivadoHierarchy(text: string): ParsedTable {
  const lines = text.split(/\r?\n/);
  const isRow = (line: string) => line.trimStart().startsWith('|');
  const headerAt = lines.findIndex((line) => {
    if (!isRow(line)) {
      return false;
    }
    const names = splitCells(line).map((cell) => cell.trim());
    return names.includes('Instance') && names.includes('Module');
  });
  const empty: ParsedTable = { columns: [], root: { name: '', total: [], children: [] } };
  if (headerAt < 0) {
    return empty;
  }
  const header = splitCells(lines[headerAt]).map((cell) => cell.trim());
  const instanceAt = header.indexOf('Instance');
  const moduleAt = header.indexOf('Module');
  const numericAt = header
    .map((name, index) => ({ name, index }))
    .filter(({ name }) => !NON_NUMERIC_COLUMNS.includes(name));

  let root: ReportNode | undefined;
  const stack: ReportNode[] = [];
  for (const line of lines.slice(headerAt + 1)) {
    if (!isRow(line)) {
      if (root) {
        break;
      }
      continue;
    }
    const cells = splitCells(line);
    const name = cells[instanceAt]?.trim();
    if (!name) {
      continue;
    }
    const values = numericAt.map(({ index }) => toNumber(cells[index] ?? ''));
    const depth = depthOf(cells[instanceAt]);
    const ownLogicOf = SELF_ROW.exec(name)?.[1];
    const parent = stack[depth - 1];
    if (ownLogicOf !== undefined && (!parent || ownLogicOf === parent.name)) {
      if (parent) {
        parent.self = values;
      }
      continue;
    }
    const node: ReportNode = {
      name: ownLogicOf ?? name,
      module: cells[moduleAt]?.trim() || undefined,
      total: values,
      ...(ownLogicOf !== undefined && { self: values }),
      children: [],
    };
    if (depth === 0) {
      root ??= node;
    } else if (parent) {
      parent.children.push(node);
    } else {
      continue;
    }
    stack.length = depth;
    stack[depth] = node;
  }
  if (!root) {
    return empty;
  }
  return { columns: numericAt.map(({ name }) => name), root };
}
