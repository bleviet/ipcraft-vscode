import * as vscode from 'vscode';
import { applyPathEdits, type PathEdit } from '../../yamledit';

/**
 * Replaces the full text of `document` in ONE WorkspaceEdit (the same host write pattern as the
 * spec upgrade command, which keeps open custom editors in sync through the document change).
 * Returns false when `newText` equals the current text; throws if the editor rejects it.
 */
export async function replaceDocumentText(
  document: vscode.TextDocument,
  newText: string
): Promise<boolean> {
  if (newText === document.getText()) {
    return false;
  }
  const lastLine = document.lineAt(Math.max(0, document.lineCount - 1));
  const edit = new vscode.WorkspaceEdit();
  edit.replace(
    document.uri,
    new vscode.Range(0, 0, lastLine.lineNumber, lastLine.text.length),
    newText
  );
  if (!(await vscode.workspace.applyEdit(edit))) {
    throw new Error(`The editor rejected the edit of ${document.uri.fsPath}.`);
  }
  return true;
}

/**
 * Applies `edits` to `document` as ONE format-preserving whole-text replacement.
 * Returns false when the edits change nothing; throws if the editor rejects it.
 */
export async function applyDocumentPathEdits(
  document: vscode.TextDocument,
  edits: PathEdit[]
): Promise<boolean> {
  return replaceDocumentText(document, applyPathEdits(document.getText(), edits));
}

export async function saveDocument(document: vscode.TextDocument): Promise<void> {
  if (!(await document.save())) {
    throw new Error(`${document.uri.fsPath} could not be saved.`);
  }
}
