/**
 * The packet formats of the workspace and the `.ip.yml` files that assign them to interfaces:
 * searched once, then kept up to date by file events.
 */

import * as vscode from 'vscode';
import {
  readFromDisk,
  resolvePacketFormatRef as resolveFromDisk,
} from '../../services/packetFormat/refInfo';
import {
  assignmentsOf,
  formatKey,
  type FormatRef,
  type StreamAssignment,
} from '../../services/packetFormat/streamFormats';
import type { NormalizedBusLibrary } from '../../shared/busContracts';
import {
  basename,
  candidatesOfFile,
  dirname,
  normalizePath,
  resolvePacketFormatRef,
  type PacketFormatRefInfo,
} from '../../shared/packetFormat';
import { Logger } from '../../utils/Logger';

/** A format to choose from. */
export interface FormatCandidate extends FormatRef {
  description: string;
  dataWidth: number;
  busTypes: string[];
}

const FORMAT_SUFFIX = '.pkt.yml';
const IP_SUFFIX = '.ip.yml';
/** Saving a file or changing the branch gives several events. */
const SETTLE_MS = 100;

/** The formats a file defines; empty when it is invalid. */
export const formatsOfFile = (file: string): FormatCandidate[] =>
  candidatesOfFile(file, file, readFromDisk).map((candidate) => ({ ...candidate, file }));

export class PacketFormatFiles implements vscode.Disposable {
  private readonly logger = new Logger('PacketFormatFiles');
  private readonly formatFiles = new Set<string>();
  /** By `.ip.yml`. */
  private readonly assignmentsByFile = new Map<string, StreamAssignment[]>();
  private readonly workspaceWatchers: vscode.Disposable[];
  /** Files used that the workspace watchers miss, by path. */
  private readonly otherWatchers = new Map<string, vscode.Disposable>();
  private searched = false;
  private settling: NodeJS.Timeout | undefined;

  constructor(
    private readonly library: NormalizedBusLibrary,
    /** A file changed after the search. */
    private readonly onChange: () => void
  ) {
    this.workspaceWatchers = [
      this.watch(
        `**/*${FORMAT_SUFFIX}`,
        (file) => this.formatFiles.add(file),
        (file) => this.formatFiles.delete(file)
      ),
      this.watch(
        `**/*${IP_SUFFIX}`,
        (file) => this.readIpFile(file),
        (file) => this.assignmentsByFile.delete(file)
      ),
    ];
  }

  async search(): Promise<void> {
    const [formatFiles, ipFiles] = await Promise.all(
      [FORMAT_SUFFIX, IP_SUFFIX].map((suffix) =>
        vscode.workspace.findFiles(`**/*${suffix}`, '**/node_modules/**')
      )
    );
    formatFiles.forEach((uri) => this.formatFiles.add(normalizePath(uri.fsPath)));
    ipFiles.forEach((uri) => this.readIpFile(normalizePath(uri.fsPath)));
    this.searched = true;
  }

  get assignments(): StreamAssignment[] {
    return [...this.assignmentsByFile.keys()]
      .sort()
      .flatMap((ipFile) => this.assignmentsByFile.get(ipFile) ?? []);
  }

  /**
   * The valid formats: those that an `.ip.yml` names, wherever they are, and the others of the
   * workspace. Reads the files.
   */
  candidates(): { named: FormatCandidate[]; others: FormatCandidate[] } {
    const refs = new Map(this.assignments.map((ref) => [formatKey(ref), ref]));
    const named = [...refs].flatMap(([key, { file, name }]) => {
      const { format } = resolveFromDisk(key, '');
      return format ? [{ ...format, file, name }] : [];
    });
    const all = [...this.formatFiles].sort().flatMap(formatsOfFile);
    return { named, others: all.filter((candidate) => !refs.has(formatKey(candidate))) };
  }

  /** Resolves a format from disk, and watches the files it consists of. */
  resolve(ref: FormatRef): PacketFormatRefInfo {
    return resolvePacketFormatRef(formatKey(ref), '', (file) => {
      this.watchUsed(file);
      return readFromDisk(file);
    });
  }

  dispose(): void {
    clearTimeout(this.settling);
    [...this.workspaceWatchers, ...this.otherWatchers.values()].forEach((w) => {
      w.dispose();
    });
  }

  private readIpFile(ipFile: string): void {
    const text = readFromDisk(ipFile);
    if (!text?.includes('packetFormatRef')) {
      this.assignmentsByFile.delete(ipFile);
      return;
    }
    try {
      this.assignmentsByFile.set(ipFile, assignmentsOf(text, ipFile, this.library));
    } catch (error) {
      // Probably being edited: what it said before still holds.
      this.logger.warn(`Cannot read the packet formats of ${ipFile}`, error);
    }
  }

  private watchUsed(file: string): void {
    const uri = vscode.Uri.file(file);
    const isWatched =
      this.otherWatchers.has(file) ||
      (file.endsWith(FORMAT_SUFFIX) && vscode.workspace.getWorkspaceFolder(uri) !== undefined);
    if (!isWatched) {
      const pattern = new vscode.RelativePattern(vscode.Uri.file(dirname(file)), basename(file));
      const ignore = () => undefined;
      this.otherWatchers.set(file, this.watch(pattern, ignore, ignore));
    }
  }

  private watch(
    pattern: vscode.GlobPattern,
    onWritten: (file: string) => void,
    onDeleted: (file: string) => void
  ): vscode.Disposable {
    const watcher = vscode.workspace.createFileSystemWatcher(pattern);
    const then = (update: (file: string) => void) => (uri: vscode.Uri) => {
      update(normalizePath(uri.fsPath));
      this.changed();
    };
    watcher.onDidCreate(then(onWritten));
    watcher.onDidChange(then(onWritten));
    watcher.onDidDelete(then(onDeleted));
    return watcher;
  }

  private changed(): void {
    if (this.searched) {
      clearTimeout(this.settling);
      this.settling = setTimeout(this.onChange, SETTLE_MS);
    }
  }
}
