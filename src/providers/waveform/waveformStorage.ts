/**
 * How things about a waveform file are kept in the workspace state: under its path in the
 * workspace, with other files relative to its workspace folder where they are in it.
 */

import * as vscode from 'vscode';
import { joinPath, relativePath } from '../../shared/packetFormat';

export const storageKey = (name: string, waveform: vscode.Uri): string =>
  `ipcraft.waveform.${name}:${vscode.workspace.asRelativePath(waveform)}`;

const folderOf = (waveform: vscode.Uri): string | undefined =>
  vscode.workspace.getWorkspaceFolder(waveform)?.uri.fsPath;

/** For the workspace state. `file` is absolute with `/` separators. */
export function storedPath(waveform: vscode.Uri, file: string): string {
  const folder = folderOf(waveform);
  const relative = folder && relativePath(folder, file);
  return !relative || relative.startsWith('../') ? file : relative;
}

/** The absolute path of a stored one. */
export const pathFromStored = (waveform: vscode.Uri, stored: string): string =>
  joinPath(folderOf(waveform) ?? '', stored);
