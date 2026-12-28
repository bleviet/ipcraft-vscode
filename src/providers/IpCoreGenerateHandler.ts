import * as path from 'path';
import * as vscode from 'vscode';
import * as YAML from 'yaml';
import { updateFileSets } from '../services/FileSetUpdater';
import { TemplateLoader } from '../generator/TemplateLoader';
import { IpCoreScaffolder } from '../generator/IpCoreScaffolder';
import { Logger } from '../utils/Logger';
import { DocumentManager } from '../services/DocumentManager';
import { legacyVendorToTargets } from '../utils/migrateIpCore';
import { readGenerationIndentation, readRegisterArrayStyle } from '../generator/generationSettings';
import { CONFIG_KEY_IPCRAFT_GENERATE } from '../utils/configKeys';
import { relativePosixPath } from '../utils/fsHelpers';

import { ResourceRoots } from '../services/ResourceRoots';
import { requireWorkspaceTrust } from '../utils/workspaceTrust';
import { ensureRegisterSetsReleased } from '../services/versioning/RegisterSetReleaseService';

export interface GenerateOptionsMessage {
  vendorFiles?: 'none' | 'altera' | 'xilinx' | 'both';
  includeTestbench?: boolean;
  includeRegfile?: boolean;
  includeVhdl?: boolean;
}

export interface GenerateRequestMessage {
  options?: GenerateOptionsMessage;
}

type FileSet = {
  name?: string;
  description?: string;
  files?: { path: string; type: string }[];
};

interface HandleGenerateOptions {
  logger: Logger;
  resourceRoots: ResourceRoots;
  documentManager: DocumentManager;
  document: vscode.TextDocument;
  webview: vscode.Webview;
  message: GenerateRequestMessage;
  refreshWebview: () => Promise<void>;
}

export async function handleGenerateRequest({
  logger,
  resourceRoots,
  documentManager,
  document,
  webview,
  message,
  refreshWebview,
}: HandleGenerateOptions): Promise<void> {
  if (!(await requireWorkspaceTrust())) {
    void webview.postMessage({
      type: 'generateResult',
      success: false,
      error: 'Generation is disabled in Restricted Mode.',
    });
    return;
  }

  logger.info('Generate request received', message.options);

  const baseDir = path.dirname(document.uri.fsPath);

  const folderUris = await vscode.window.showOpenDialog({
    canSelectFiles: false,
    canSelectFolders: true,
    canSelectMany: false,
    openLabel: 'Select Output Folder',
    title: 'Select Output Directory for Generated Files',
    defaultUri: vscode.Uri.file(baseDir),
  });

  if (!folderUris || folderUris.length === 0) {
    void webview.postMessage({
      type: 'generateResult',
      success: false,
      error: 'No output directory selected',
    });
    return;
  }

  const outputBaseDir = folderUris[0].fsPath;

  // Register-set versioning may prompt and edit the core and its memory maps, so it runs before
  // the core text is read for generation.
  if (!(await ensureRegisterSetsReleased(document.uri)).proceed) {
    void webview.postMessage({
      type: 'generateResult',
      success: false,
      error: 'Generation cancelled: register-set versioning was not completed',
    });
    return;
  }
  const sourceRevision = document.getText();

  const generator = new IpCoreScaffolder(
    logger,
    new TemplateLoader(logger, resourceRoots.templatesDir),
    resourceRoots
  );
  const result = await generator.generateAll(document.uri.fsPath, outputBaseDir, {
    workspaceIndentation: readGenerationIndentation(
      vscode.workspace.getConfiguration(CONFIG_KEY_IPCRAFT_GENERATE)
    ),
    registerArrayStyle: readRegisterArrayStyle(
      vscode.workspace.getConfiguration(CONFIG_KEY_IPCRAFT_GENERATE)
    ),
    targets: legacyVendorToTargets(message.options?.vendorFiles ?? 'none'),
    includeTestbench: message.options?.includeTestbench !== false,
    includeRegs: message.options?.includeRegfile !== false,
    includeVhdl: message.options?.includeVhdl !== false,
    updateYaml: false,
    sourceText: sourceRevision,
  });

  if (!result.success) {
    void webview.postMessage({
      type: 'generateResult',
      success: false,
      error: result.error ?? 'Generation failed',
      issues: result.issues,
      sourceRevision,
    });
    return;
  }

  const writtenFiles = result.files ? Object.keys(result.files) : [];
  logger.info(`Generated ${writtenFiles.length} files to ${outputBaseDir}`);

  void webview.postMessage({
    type: 'generateResult',
    success: true,
    files: writtenFiles,
    sourceRevision,
  });

  const action = await vscode.window.showInformationMessage(
    `Generated ${writtenFiles.length} files to ${outputBaseDir}`,
    'Open Folder'
  );

  if (action === 'Open Folder') {
    await vscode.commands.executeCommand('revealFileInOS', vscode.Uri.file(outputBaseDir));
  }

  try {
    const doc = YAML.parseDocument(document.getText());

    const yamlRelativeFiles = writtenFiles.map((f) => {
      const absolutePath = path.join(outputBaseDir, f);
      return relativePosixPath(baseDir, absolutePath);
    });

    const currentData = doc.toJSON() as Record<string, unknown>;
    const fileSets: FileSet[] = Array.isArray(currentData.fileSets)
      ? (currentData.fileSets as FileSet[])
      : [];

    const updatedFileSets = updateFileSets(fileSets, yamlRelativeFiles) as FileSet[];
    doc.setIn(['fileSets'], updatedFileSets);

    const newText = doc.toString();
    const updateResult = await documentManager.updateDocument(document, newText);
    if (updateResult.type !== 'rejected') {
      logger.info('Updated file sets with generated files');
      await refreshWebview();
    } else {
      logger.error('Failed to apply document edit for file sets');
    }
  } catch (error) {
    logger.error('Error updating file sets', error as Error);
  }
}
