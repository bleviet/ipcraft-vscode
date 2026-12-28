/**
 * Recognizes a resource report from its text alone (a downloaded file may have
 * any name): vendor, stage, whether it is hierarchical, and the header data worth
 * showing. Anything unusable comes back as a refusal with a one-sentence message
 * for the user. The Host and Command header lines hold private paths and are
 * never returned.
 */

import type { ResourceStage, ResourceVendor } from '../../domain/resourceUsage';
import { findEntityTitle } from './quartusEntityTable';

export type ReportKind = 'vivado-hierarchical' | 'vivado-flat' | 'quartus-entity';

export interface RecognizedReport {
  recognized: true;
  kind: ReportKind;
  vendor: ResourceVendor;
  stage: ResourceStage;
  toolVersion?: string;
  /** As written in the report. */
  date?: string;
  design?: string;
  device?: string;
  /** Quartus: the revision name. */
  revision?: string;
}

export type RefusalReason = 'not-utilization' | 'no-entity-table' | 'summary-only' | 'unknown';

export interface RefusedReport {
  recognized: false;
  reason: RefusalReason;
  message: string;
}

const refuse = (reason: RefusalReason, message: string): RefusedReport => ({
  recognized: false,
  reason,
  message,
});

/** The title of every utilization report, right below its header. */
const VIVADO_TITLE = /^Utilization Design Information\s*$/m;
const VIVADO_HIERARCHY_SECTION = /^\d+\. Utilization by Hierarchy\s*$/m;

/** `| Key : value` lines of the header block, which ends at the first blank line. */
function readVivadoHeader(lines: string[]): Map<string, string> | undefined {
  const header = new Map<string, string>();
  for (const line of lines) {
    if (line.trim() === '') {
      if (header.size > 0) {
        break;
      }
      continue;
    }
    const m = /^\|\s*([A-Za-z][A-Za-z ]*?)\s*:\s*(.*?)\s*$/.exec(line);
    if (m) {
      header.set(m[1], m[2]);
    }
  }
  return header.has('Tool Version') ? header : undefined;
}

/** `command` is absent in a report whose Command line was removed, for example to hide its paths. */
function recognizeVivado(
  header: Map<string, string>,
  command: string | undefined,
  text: string
): RecognizedReport | RefusedReport {
  const commandName = command?.split(/\s+/)[0];
  if (commandName !== undefined && commandName !== 'report_utilization') {
    return refuse(
      'not-utilization',
      `This is the output of ${commandName || 'another command'}, not a utilization report.`
    );
  }
  const state = header.get('Design State') ?? '';
  const stage: ResourceStage | undefined = /\b(synthesized|optimized)\b/i.test(state)
    ? 'synth'
    : /\b(placed|postplace)\b/i.test(state)
      ? 'placed'
      : /\b(routed|postroute)\b/i.test(state)
        ? 'routed'
        : undefined;
  if (!stage) {
    return refuse(
      'unknown',
      `The design state "${state}" of this utilization report is not one of Synthesized, Optimized, Placed or Routed.`
    );
  }
  const hierarchical =
    command === undefined ? VIVADO_HIERARCHY_SECTION.test(text) : /\s-hierarchical\b/.test(command);
  return {
    recognized: true,
    kind: hierarchical ? 'vivado-hierarchical' : 'vivado-flat',
    vendor: 'vivado',
    stage,
    toolVersion: header.get('Tool Version'),
    date: header.get('Date'),
    design: header.get('Design'),
    device: header.get('Device'),
  };
}

function recognizeQuartus(lines: string[], firstLine: string): RecognizedReport | RefusedReport {
  const m = /^(Fitter|Analysis & Synthesis|Timing Analyzer) report for (.+?)\s*$/.exec(firstLine);
  // Quartus Prime Pro (`.syn.rpt`) names the revision only in a table.
  const report = m?.[1] ?? /^(Synthesis) report\s*$/.exec(firstLine)?.[1];
  if (!report) {
    return refuse('unknown', 'This file is not a Vivado or Quartus utilization report.');
  }
  if (report === 'Timing Analyzer') {
    return refuse('not-utilization', 'This is a Timing Analyzer report, not a utilization report.');
  }
  const fitter = report === 'Fitter';
  if (findEntityTitle(lines)?.name.startsWith('Fitter') !== fitter) {
    return refuse(
      'no-entity-table',
      `This ${report} report has no "Resource Utilization by Entity" table, so it has no per-block numbers.`
    );
  }
  const nonEmpty = lines.filter((line) => line.trim() !== '');
  const version = nonEmpty
    .slice(0, 6)
    .map((line) => /^Quartus (?:Prime|II(?: (?:32|64)-[Bb]it)?) Version (.+?)\s*$/.exec(line)?.[1])
    .find((value) => value !== undefined);
  return {
    recognized: true,
    kind: 'quartus-entity',
    vendor: 'quartus',
    stage: fitter ? 'fit' : 'synth',
    toolVersion: version,
    date: nonEmpty[1]?.trim() || undefined,
    revision:
      m?.[2] ??
      lines
        .map((line) => /^;\s*Revision Name\s*;\s*(.+?)\s*;/.exec(line)?.[1])
        .find((value) => value !== undefined),
  };
}

export function recognizeReport(text: string): RecognizedReport | RefusedReport {
  const lines = text.split(/\r?\n/);
  const firstLine = lines.find((line) => line.trim() !== '') ?? '';
  if (/^Fitter Status\s*:/.test(firstLine)) {
    return refuse(
      'summary-only',
      'This is the Fitter summary, which has no per-block numbers. Open the .fit.rpt file of the same compilation instead.'
    );
  }
  const vivado = readVivadoHeader(lines.slice(0, 40));
  const command = vivado?.get('Command');
  if (vivado && (command !== undefined || VIVADO_TITLE.test(text))) {
    return recognizeVivado(vivado, command, text);
  }
  return recognizeQuartus(lines, firstLine.trim());
}
