/** The pick lists for the streams of the waveform viewer. All return undefined when dismissed. */

import * as vscode from 'vscode';
import type { FormatRef } from '../../services/packetFormat/streamFormats';
import { escapeIcons } from '../systemDiagram/pickCompareBase';
import type { WaveStream } from '../../shared/messages/waveform';
import { normalizePath } from '../../shared/packetFormat';
import type { FormatChoice } from './LayoutUnit';
import { showError } from './notifications';
import { formatsOfFile, type FormatCandidate } from './PacketFormatFiles';

type Item<T> = vscode.QuickPickItem & { value?: T };

const separator = (label: string): Item<never> => ({
  label,
  kind: vscode.QuickPickItemKind.Separator,
});

const formatItem = ({ file, name, description }: FormatCandidate): Item<FormatRef> => ({
  label: escapeIcons(name),
  description: escapeIcons(vscode.workspace.asRelativePath(file, false)),
  detail: description ? escapeIcons(description) : undefined,
  value: { file, name },
});

const streamName = ({ scope, prefix }: WaveStream): string =>
  prefix ? `${scope}.${prefix}` : scope;

/** The items in groups, each under a separator; empty groups are left out. */
function grouped<T>(groups: Array<[label: string, items: Array<Item<T>>]>): Array<Item<T>> {
  return groups.flatMap(([label, items]) => (items.length > 0 ? [separator(label), ...items] : []));
}

export interface FormatPick {
  stream: WaveStream;
  /** The fitting formats that an `.ip.yml` names. */
  named: FormatCandidate[];
  /** The other fitting formats of the workspace. */
  others: FormatCandidate[];
  /** Selects the fitting formats of a file the user browses to. */
  fitting: (candidates: FormatCandidate[]) => FormatCandidate[];
  /** Whether there is a choice that "Automatic" can remove. */
  hasChoice: boolean;
  waveform: vscode.Uri;
  /** The viewer closed meanwhile: show nothing more. */
  isCancelled: () => boolean;
}

export async function pickFormat(
  pick: FormatPick
): Promise<FormatChoice | 'automatic' | undefined> {
  const automatic: Item<'automatic'> = {
    label: 'Automatic',
    description: 'The format that an .ip.yml names for this stream',
    value: 'automatic',
  };
  const items = grouped<FormatChoice | 'automatic' | 'browse'>([
    ['Named by an .ip.yml', pick.named.map(formatItem)],
    ['Other formats that fit', pick.others.map(formatItem)],
    [
      'Other',
      [
        ...(pick.hasChoice ? [automatic] : []),
        { label: 'None', description: 'Show the data as it is', value: 'none' },
        { label: 'Browse...', value: 'browse' },
      ],
    ],
  ]);
  const picked = await vscode.window.showQuickPick(items, {
    title: `Packet format of ${streamName(pick.stream)}`,
    matchOnDescription: true,
  });
  if (picked?.value !== 'browse') {
    return picked?.value;
  }
  return pick.isCancelled() ? undefined : browse(pick);
}

async function browse({
  stream,
  fitting,
  waveform,
  isCancelled,
}: FormatPick): Promise<FormatRef | undefined> {
  const [uri] =
    (await vscode.window.showOpenDialog({
      canSelectMany: false,
      defaultUri: vscode.Uri.joinPath(waveform, '..'),
      filters: { 'Packet formats': ['yml', 'yaml'] },
    })) ?? [];
  if (!uri || isCancelled()) {
    return undefined;
  }
  const formats = fitting(formatsOfFile(normalizePath(uri.fsPath)));
  if (formats.length === 0) {
    showError(
      `${vscode.workspace.asRelativePath(uri, false)} is invalid or has no packet format for ${stream.bus} with ${stream.dataWidth} data bits.`
    );
    return undefined;
  }
  if (formats.length === 1) {
    return formats[0];
  }
  const picked = await vscode.window.showQuickPick(formats.map(formatItem), {
    title: `Packet format of ${streamName(stream)}`,
  });
  return picked?.value;
}

/** Whether the choice is also for the other streams like this one. */
export async function pickForAll(
  stream: WaveStream,
  others: number
): Promise<{ all: boolean } | undefined> {
  const items: Array<Item<{ all: boolean }>> = [
    { label: `Only ${escapeIcons(streamName(stream))}`, value: { all: false } },
    {
      label: `All ${others + 1} streams like this`,
      description: 'Same prefix, bus and data width',
      value: { all: true },
    },
  ];
  return (await vscode.window.showQuickPick(items, { title: 'Apply the packet format to' }))?.value;
}

export async function pickClock(
  stream: WaveStream,
  candidates: readonly string[]
): Promise<string | undefined> {
  const items = candidates.map((name): Item<string> => ({ label: escapeIcons(name), value: name }));
  return (await vscode.window.showQuickPick(items, { title: `Clock of ${streamName(stream)}` }))
    ?.value;
}
