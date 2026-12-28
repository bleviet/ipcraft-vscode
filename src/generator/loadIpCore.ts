import * as fs from 'fs/promises';
import * as path from 'path';
import * as yaml from 'js-yaml';
import { YamlValidator } from '../services/YamlValidator';
import type { ResourceRoots } from '../services/ResourceRoots';
import { normalizeParameterDataType } from '../parser/paramDataType';
import { normalizeIpCoreData } from './registerProcessor';
import type { IpCoreData } from './types';
import { schemaIssuesFromValidation } from '../shared/schemaIssues';
import type { IpcraftIssue } from '../shared/issues';
import { readIpCoreFormatVersion } from '../shared/ipCoreFormat';

const validator = new YamlValidator();

export class IpCoreSchemaValidationError extends Error {
  constructor(
    message: string,
    readonly issues: readonly IpcraftIssue[]
  ) {
    super(message);
    this.name = 'IpCoreSchemaValidationError';
  }
}

/**
 * Load, canonicalise, and schema-validate an .ip.yml file into normalized IpCoreData.
 * Shared by IpCoreScaffolder and HdlCrossCheckCommands so both start from the exact same
 * validated, normalized data.
 */
export async function loadIpCoreData(
  inputPath: string,
  resourceRoots: ResourceRoots,
  sourceText?: string
): Promise<IpCoreData> {
  const content = sourceText ?? (await fs.readFile(inputPath, 'utf8'));
  const parsed = yaml.load(content);
  if (!parsed || typeof parsed !== 'object') {
    throw new Error('Invalid IP core YAML');
  }
  // Check the file format version first so a newer file reports the version problem,
  // not a schema enum error.
  const version = readIpCoreFormatVersion(parsed as Record<string, unknown>);
  if (!version.ok) {
    throw new Error(version.message);
  }
  // Canonicalise HDL parameter types (e.g. `positive` -> `natural`) so that
  // hand-written specs validate and the generator emits a valid HDL generic
  // type. Importers already normalise; this covers the direct-YAML path.
  const params = (parsed as Record<string, unknown>).parameters;
  if (Array.isArray(params)) {
    for (const p of params) {
      if (p && typeof p === 'object' && 'dataType' in p) {
        const param = p as Record<string, unknown>;
        param.dataType = normalizeParameterDataType(param.dataType as string | undefined);
      }
    }
  }
  const schemaPath = path.join(resourceRoots.schemasDir, 'ip_core.schema.json');
  const schemaResult = validator.validateAgainstSchema(parsed, schemaPath);
  if (!schemaResult.valid) {
    throw new IpCoreSchemaValidationError(
      `IP core YAML schema validation failed: ${schemaResult.error}`,
      schemaIssuesFromValidation(schemaResult)
    );
  }
  const data = normalizeIpCoreData(parsed as Record<string, unknown>);
  // Files saved on Windows by earlier versions have "\" in fileSets paths. Generated paths use
  // "/", and a managed: false entry protects the user's file only when both are equal.
  const { fileSets } = data as { fileSets?: { files?: { path?: string }[] }[] };
  for (const file of (fileSets ?? []).flatMap((fileSet) => fileSet.files ?? [])) {
    file.path = file.path?.replace(/\\/g, '/');
  }
  return data;
}
