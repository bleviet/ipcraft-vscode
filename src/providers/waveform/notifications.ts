/**
 * The messages of the waveform viewer. Their text can come from a file of somebody else, or be the
 * name of one: it must not become a link, which could run a command.
 */

import * as vscode from 'vscode';
import { escapeIcons } from '../systemDiagram/pickCompareBase';

const MAX_LENGTH = 400;
const STATUS_MS = 5000;

/** Leaves out the middle of a text that is too long. */
export function shorten(text: string, max: number): string {
  const half = Math.floor(max / 2);
  return text.length > max ? `${text.slice(0, half)}...${text.slice(-half)}` : text;
}

/** One line of sensible length, in which VS Code finds no `[label](target)`. */
function plainText(text: string): string {
  const line = text.replace(/[\s\p{Cc}\p{Cf}]+/gu, ' ');
  return shorten(line, MAX_LENGTH).replace(/\]\(/g, '] (');
}

export function showError(text: string): void {
  void vscode.window.showErrorMessage(plainText(text));
}

export function showWarning(
  text: string,
  options: vscode.MessageOptions = {},
  ...buttons: string[]
): Thenable<string | undefined> {
  return vscode.window.showWarningMessage(plainText(text), options, ...buttons);
}

export function showStatus(text: string): void {
  vscode.window.setStatusBarMessage(escapeIcons(plainText(text)), STATUS_MS);
}
