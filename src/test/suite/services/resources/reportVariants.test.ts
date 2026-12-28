/**
 * Reproduction of "the _hier.rpt is not parsed correctly": the forms of a report that a plain
 * `report_utilization -hierarchical` on a routed 7-series design, or a Cyclone V compilation with
 * Quartus Prime Lite, does not show.
 *
 * `vivado/stages` (Vivado 2024.2) and `quartus/cyclone_iv` (Quartus Prime Lite 21.1) are real tool
 * output, the latter trimmed. `quartus/pro` and the inline tables are written by hand in the layout
 * of public reports (Quartus Prime Pro 17.1 to 26.1; Vivado 2019.1 to 2026.1).
 */

import { parseQuartusEntities } from '../../../../services/resources/quartusEntityTable';
import { recognizeReport } from '../../../../services/resources/reportKind';
import type { ReportNode } from '../../../../services/resources/reportTree';
import {
  buildMetricLayout,
  readQuartusCapacity,
} from '../../../../services/resources/resourceMetrics';
import { parseVivadoHierarchy } from '../../../../services/resources/vivadoHierarchyTable';
import { quartusFixture, vivadoFixture } from './fixtures';

const names = (node: ReportNode): string[] => [node.name, ...node.children.flatMap(names)];

describe('Vivado hierarchical report variants', () => {
  it.each([
    ['opt_hier.rpt', 'Optimized', 'synth'],
    ['postplace_physopt_hier.rpt', 'Physopt postPlace', 'placed'],
    ['postroute_physopt_hier.rpt', 'Physopt postRoute', 'routed'],
  ])('recognizes %s (Design State: %s)', (file, _state, stage) => {
    expect(recognizeReport(vivadoFixture(file, 'stages'))).toMatchObject({
      recognized: true,
      kind: 'vivado-hierarchical',
      stage,
    });
  });

  it('recognizes a report whose Command line was removed', () => {
    const text = vivadoFixture('routed_pct_hier.rpt', 'stages').replace(/^\| Command .*\r?\n/m, '');
    expect(recognizeReport(text)).toMatchObject({ recognized: true, kind: 'vivado-hierarchical' });
  });

  it('takes a report without a Command line and without a hierarchy section as flat', () => {
    const text = vivadoFixture('routed_flat.rpt').replace(/^\| Command .*\r?\n/m, '');
    expect(recognizeReport(text)).toMatchObject({ recognized: true, kind: 'vivado-flat' });
  });

  it('refuses another report without a Command line', () => {
    const text = vivadoFixture('sys_wrapper_timing_summary_routed.rpt').replace(
      /^\| Command .*\r?\n/m,
      ''
    );
    expect(text).not.toContain('report_timing_summary');
    expect(recognizeReport(text)).toMatchObject({ recognized: false, reason: 'unknown' });
  });

  it('reads the counts of -hierarchical_percentages cells such as 48(0.12%)', () => {
    const { columns, root } = parseVivadoHierarchy(vivadoFixture('routed_pct_hier.rpt', 'stages'));
    expect(root.total[columns.indexOf('Total LUTs')]).toBe(25);
    expect(root.total[columns.indexOf('FFs')]).toBe(48);
  });

  it('keeps a block that has only a (name) row, apart from the logic of its parent', () => {
    const { root } = parseVivadoHierarchy(
      [
        '| Instance  | Module | Total LUTs | FFs |',
        '| top       |  (top) |         97 | 180 |',
        '|   (top)   |  (top) |          1 |   4 |',
        '|   (u_cro) |    cro |         76 | 140 |',
        '|   u_ctrl  |   ctrl |         20 |  36 |',
      ].join('\n')
    );
    expect(root.self).toEqual([1, 4]);
    expect(root.children.map((c) => [c.name, c.module, c.total, c.self])).toEqual([
      ['u_cro', 'cro', [76, 140], [76, 140]],
      ['u_ctrl', 'ctrl', [20, 36], undefined],
    ]);
  });

  it('ends the hierarchy at the end of its table when more reports are appended', () => {
    const { root } = parseVivadoHierarchy(vivadoFixture('routed_append_hier.rpt', 'stages'));
    expect(names(root)).toEqual(['top', 'u_core', 'u_accum', 'u_counter']);
  });

  it('does not take the PR Attribute text column of a DFX design for a figure', () => {
    const { columns } = parseVivadoHierarchy(
      [
        '| Instance | Module | PR Attribute | Total PPLOCs | Total LUTs |',
        '| top      |  (top) |            - |           10 |         25 |',
      ].join('\n')
    );
    expect(columns).toEqual(['Total PPLOCs', 'Total LUTs']);
  });

  it('shows the DSP48 Blocks column of older versions as the DSP figure', () => {
    const { metrics } = buildMetricLayout('vivado', 'routed', ['Total LUTs', 'DSP48 Blocks']);
    expect(metrics.filter((m) => m.primary).map((m) => m.key)).toEqual(['lut', 'dsp']);
  });
});

describe('Quartus entity report variants', () => {
  it('reads a Quartus Prime Pro fitter report, whose top row has the path "|"', () => {
    const { columns, root } = parseQuartusEntities(quartusFixture('top.fit.rpt', 'pro'));
    expect(root).toMatchObject({ name: 'top', module: 'top' });
    expect(root.total[columns.indexOf('ALMs needed [=A-B+C]')]).toBeCloseTo(24.5);
    expect(root.children).toMatchObject([
      {
        name: 'u_core',
        module: 'core',
        children: [
          { name: 'u_accum', module: 'accum' },
          { name: 'u_counter', module: 'counter' },
        ],
      },
    ]);
  });

  it('keeps the colons of a VHDL generate label in a Quartus Prime Pro path', () => {
    const text = quartusFixture('top.fit.rpt', 'pro').replace(/u_accum/g, '\\gen:0:u_x');
    const { root } = parseQuartusEntities(text);
    expect(root.children[0].children).toMatchObject([
      { name: '\\gen:0:u_x', module: 'accum' },
      { name: 'u_counter', module: 'counter' },
    ]);
  });

  it.each([
    '; Report Resource Utilization by Entity to ASCII ; On ; On ;',
    '; Partition "auto_fab_0" Resource Utilization by Entity ;',
  ])('does not take the row %s for the title of the entity table', (row) => {
    const text = quartusFixture('top.syn.rpt', 'pro');
    const other = text.replace(/^; Partition "root_partition".*$/m, row);
    expect(recognizeReport(other)).toMatchObject({
      recognized: false,
      reason: 'no-entity-table',
    });
    expect(parseQuartusEntities(other).columns).toEqual([]);
    expect(parseQuartusEntities(`${row}\n${text}`)).toEqual(parseQuartusEntities(text));
  });

  it('shows the "DSP Blocks needed [=A-B]" column of Quartus Prime Pro as the DSP figure', () => {
    const { metrics } = buildMetricLayout('quartus', 'fit', ['DSP Blocks needed [=A-B]']);
    expect(metrics[0]).toMatchObject({ key: 'dsp', primary: true });
  });

  it('recognizes a Quartus Prime Pro synthesis report (.syn.rpt)', () => {
    expect(recognizeReport(quartusFixture('top.syn.rpt', 'pro'))).toMatchObject({
      recognized: true,
      kind: 'quartus-entity',
      stage: 'synth',
    });
  });

  it('reads the revision of a .syn.rpt from its Revision Name row', () => {
    const text = quartusFixture('top.syn.rpt', 'pro');
    expect(recognizeReport(`${text}\n; Revision Name ; rev_a ;\n`)).toMatchObject({
      revision: 'rev_a',
    });
    expect(recognizeReport(text)).toMatchObject({ revision: undefined });
  });

  it('recognizes the entity table of an incremental compilation', () => {
    const text = quartusFixture('top.map.rpt', 'cyclone_iv').replace(
      'Analysis & Synthesis Resource Utilization by Entity',
      'Partition for Top-Level Resource Utilization by Entity'
    );
    expect(recognizeReport(text)).toMatchObject({ recognized: true, stage: 'synth' });
  });

  it.each(['Quartus II Version 9.1', 'Quartus II 64-Bit Version 13.1.0'])(
    'reads the tool version of %s',
    (line) => {
      const text = quartusFixture('top.fit.rpt', 'cyclone_iv').replace(/^Quartus Prime.*$/m, line);
      expect(recognizeReport(text)).toMatchObject({
        recognized: true,
        toolVersion: line.split('Version ')[1],
      });
    }
  );

  it.each([
    ['top.fit.rpt', 'fit', ['Logic Cells', 'Dedicated Logic Registers', 'M9Ks', 'DSP Elements']],
    [
      'top.map.rpt',
      'synth',
      ['Combinational ALUTs', 'Dedicated Logic Registers', 'Memory Bits', 'DSP Elements'],
    ],
  ] as const)(
    'has a primary figure for each resource of a Cyclone IV E %s',
    (file, stage, want) => {
      const { columns } = parseQuartusEntities(quartusFixture(file, 'cyclone_iv'));
      const { metrics } = buildMetricLayout('quartus', stage, columns);
      const secondary = metrics.filter((m) => !m.primary).map((m) => m.key);
      expect(want.filter((name) => secondary.includes(name))).toEqual([]);
    }
  );

  it.each([
    ['fit', ['ALMs', 'Logic Cells', 'LC Combinationals'], ['alm', 'ALMs']],
    ['fit', ['Logic Cells', 'LC Combinationals'], ['le', 'Logic Cells']],
    ['fit', ['LC Combinationals'], ['alut', 'ALUTs']],
    ['synth', ['Logic Cells', 'LC Combinationals'], ['alut', 'ALUTs']],
    ['synth', ['Logic Cells'], ['le', 'Logic Cells']],
    ['fit', ['LC Registers'], ['reg', 'Registers']],
    ['fit', ['DSP 18-bit Elements'], ['dsp', 'DSP Elements']],
  ] as const)('at %s, reads one figure from the columns %j', (stage, columns, want) => {
    const { metrics } = buildMetricLayout('quartus', stage, [...columns]);
    expect(metrics.filter((m) => m.primary).map((m) => [m.key, m.label])).toEqual([want]);
  });

  it.each([
    ['Total DSP Blocks : 1 / 87 ( 1 % )\nDSP block 18-bit elements : 2 / 174 ( 1 % )', 87],
    ['Embedded Multiplier 9-bit elements : 0 / 30 ( 0 % )', 30],
    ['DSP block 18-bit elements : 4 / 1,288 ( < 1 % )', 1288],
  ])('reads the DSP capacity of %j', (summary, dsp) => {
    expect(readQuartusCapacity(summary)).toEqual({ dsp });
  });

  it('reads the capacity in logic elements of a Cyclone IV E .fit.summary', () => {
    expect(
      Object.values(readQuartusCapacity(quartusFixture('top.fit.summary', 'cyclone_iv')))
    ).toContain(6272);
  });
});
