/** The choices for the streams as a layout file has them: with the files relative to it. */

import type * as vscode from 'vscode';
import { formatKey } from '../../services/packetFormat/streamFormats';
import {
  dirname,
  joinPath,
  normalizePath,
  relativePath,
  splitPacketFormatRef,
} from '../../shared/packetFormat';
import type { LayoutStream } from '../../shared/waveLayout';
import type { StreamChoice } from './LayoutUnit';

const folderOf = (layout: vscode.Uri): string => dirname(normalizePath(layout.fsPath));

/** Absolute if there is no way from the layout to the file. */
function pathFromLayout(layout: vscode.Uri, file: string): string {
  const folder = folderOf(layout);
  const [from, to] = [folder, file].map((p) => /^[a-z]:/i.exec(p)?.[0].toLowerCase());
  return layout.scheme === 'file' && from === to ? relativePath(folder, file) : file;
}

export function toLayoutStream(choice: StreamChoice, layout: vscode.Uri): LayoutStream {
  const { scope, prefix, format, clock } = choice;
  if (format === undefined || format === 'none') {
    return { scope, prefix, format, clock };
  }
  const file = pathFromLayout(layout, format.file);
  return { scope, prefix, format: formatKey({ file, name: format.name }), clock };
}

export function toChoice(stream: LayoutStream, layout: vscode.Uri): StreamChoice {
  const { scope, prefix, format, clock } = stream;
  if (format === undefined || format === 'none') {
    return { scope, prefix, format, clock };
  }
  // The format was checked when the layout was read.
  const { file, format: name } = splitPacketFormatRef(format)!;
  return { scope, prefix, format: { file: joinPath(folderOf(layout), file), name }, clock };
}
