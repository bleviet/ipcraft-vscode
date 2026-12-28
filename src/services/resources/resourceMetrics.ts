/**
 * Resource vocabulary: turns the numeric columns of a parsed report table into
 * {@link ResourceMetric}s (the four primary metrics of the vendor first, then
 * every other column as written) and projects a row's values onto them. Columns
 * are found by header text, never by position; a figure whose column has another
 * name in some device families or versions takes the first name present. Also
 * reads device capacity.
 */

import type { ResourceMetric, ResourceStage, ResourceVendor } from '../../domain/resourceUsage';
import { readVivadoFlatRow } from './vivadoFlatTable';
import { VIVADO_ROW_LABELS, type VivadoPrimaryKey } from './vivadoRowLabels';

/** Units available on the device, keyed by {@link ResourceMetric.key}. */
export type CapacityTable = Partial<Record<string, number>>;

export interface MetricLayout {
  metrics: ResourceMetric[];
  /** Maps the values of one table row (aligned with the columns) to the metric vector. */
  project: (values: number[]) => number[];
  /** Like `project` for self figures: a metric is `null` when any column it adds up is `null`. */
  projectSelf: (values: Array<number | null>) => Array<number | null>;
}

interface PrimarySpec {
  key: string;
  label: string;
  /** The columns that add up to the metric: the header texts (the first one present is read) and the weight. */
  columns: Array<[names: string[], weight: number]>;
}

const single = (key: string, label: string, names: string[]): PrimarySpec => ({
  key,
  label,
  columns: [[names, 1]],
});

/** The Vivado primaries; `key` also names the figure's row labels in a flat report. */
const VIVADO_PRIMARY: Array<PrimarySpec & { key: VivadoPrimaryKey }> = [
  { key: 'lut', label: 'LUTs', columns: [[['Total LUTs'], 1]] },
  { key: 'ff', label: 'FFs', columns: [[['FFs'], 1]] },
  {
    key: 'bram',
    label: 'BRAM',
    columns: [
      [['RAMB36'], 1],
      [['RAMB18'], 0.5],
    ],
  },
  { key: 'dsp', label: 'DSPs', columns: [[['DSP Blocks', 'DSP48 Blocks'], 1]] },
];

function quartusPrimary(stage: ResourceStage, columns: string[]): PrimarySpec[] {
  /** The first figure that has a column in this report: device families name them differently. */
  const firstPresent = (...specs: PrimarySpec[]): PrimarySpec[] =>
    specs
      .filter((spec) => spec.columns.some(([names]) => names.some((n) => columns.includes(n))))
      .slice(0, 1);
  const registers = single('reg', 'Registers', ['Dedicated Logic Registers', 'LC Registers']);
  const logicCells = single('le', 'Logic Cells', ['Logic Cells']);
  const dsp = firstPresent(
    single('dsp', 'DSP Blocks', ['DSP Blocks', 'DSP Blocks needed [=A-B]']),
    single('dsp', 'DSP Elements', ['DSP Elements', 'DSP 18-bit Elements'])
  );
  if (stage === 'fit') {
    const ram = columns.find((name) => /^M\d+Ks$/.test(name));
    return [
      ...firstPresent(
        single('alm', 'ALMs', ['ALMs needed [=A-B+C]', 'ALMs']),
        logicCells,
        single('alut', 'ALUTs', ['LC Combinationals'])
      ),
      registers,
      ...(ram ? [single('ram', ram, [ram])] : []),
      ...dsp,
    ];
  }
  return [
    ...firstPresent(
      single('alut', 'ALUTs', ['Combinational ALUTs', 'LC Combinationals']),
      logicCells
    ),
    registers,
    single('memBits', 'Block Memory Bits', ['Block Memory Bits', 'Memory Bits']),
    ...dsp,
  ];
}

/** Metrics of the four flat Vivado rows (an out-of-context IP report). */
export function vivadoFlatMetrics(capacity?: CapacityTable): ResourceMetric[] {
  return VIVADO_PRIMARY.map(({ key, label }) => ({
    key,
    label,
    primary: true,
    ...(capacity?.[key] !== undefined && { capacity: capacity[key] }),
  }));
}

/** Used units, aligned with {@link vivadoFlatMetrics}, and the capacity of a flat Vivado report. */
export function readVivadoFlat(text: string): { used: number[]; capacity: CapacityTable } {
  const capacity: CapacityTable = {};
  const used = VIVADO_PRIMARY.map(({ key }) => {
    const found = readVivadoFlatRow(text, VIVADO_ROW_LABELS[key]);
    if (found?.available !== undefined) {
      capacity[key] = found.available;
    }
    return found?.used ?? 0;
  });
  return { used, capacity };
}

/** Capacity from a Quartus `.fit.summary`; registers have none. The DSP row depends on the device family. */
export function readQuartusCapacity(summary: string): CapacityTable {
  const capacity: CapacityTable = {};
  for (const [key, label] of [
    ['alm', 'Logic utilization \\(in ALMs\\)'],
    ['le', 'Total logic elements'],
    ['ram', 'Total RAM Blocks'],
    ['dsp', 'Total DSP Blocks'],
    ['dsp', 'Embedded Multiplier 9-bit elements'],
    ['dsp', 'DSP block 18-bit elements'],
  ]) {
    const m = new RegExp(`^${label}\\s*:\\s*[\\d,]+\\s*/\\s*([\\d,]+)`, 'm').exec(summary);
    if (m) {
      capacity[key] ??= Number(m[1].replace(/,/g, ''));
    }
  }
  return capacity;
}

export function buildMetricLayout(
  vendor: ResourceVendor,
  stage: ResourceStage,
  columns: string[],
  capacity?: CapacityTable
): MetricLayout {
  const specs: PrimarySpec[] =
    vendor === 'vivado' ? VIVADO_PRIMARY : quartusPrimary(stage, columns);
  const metrics: ResourceMetric[] = [];
  const sources: Array<Array<{ index: number; weight: number }>> = [];
  const used = new Set<number>();
  for (const spec of specs) {
    const parts = spec.columns
      .map(([names, weight]) => ({
        index: columns.indexOf(names.find((name) => columns.includes(name)) ?? ''),
        weight,
      }))
      .filter(({ index }) => index >= 0);
    if (parts.length === 0) {
      continue;
    }
    parts.forEach(({ index }) => used.add(index));
    sources.push(parts);
    metrics.push({
      key: spec.key,
      label: spec.label,
      primary: true,
      ...(capacity?.[spec.key] !== undefined && { capacity: capacity[spec.key] }),
    });
  }
  columns.forEach((name, index) => {
    if (!used.has(index)) {
      sources.push([{ index, weight: 1 }]);
      metrics.push({ key: name, label: name, primary: false });
    }
  });
  return {
    metrics,
    project: (values) =>
      sources.map((parts) =>
        parts.reduce((sum, { index, weight }) => sum + (values[index] ?? 0) * weight, 0)
      ),
    projectSelf: (values) =>
      sources.map((parts) =>
        parts.some(({ index }) => values[index] === null || values[index] === undefined)
          ? null
          : parts.reduce((sum, { index, weight }) => sum + (values[index] as number) * weight, 0)
      ),
  };
}
