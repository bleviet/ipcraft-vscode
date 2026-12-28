import * as path from 'path';
import * as vscode from 'vscode';

const uriOf = (fsPath: string, scheme = 'file') =>
  ({
    scheme,
    fsPath,
    toString: () => `${scheme}://${fsPath}`,
  }) as vscode.Uri;

/** Files in memory for `workspace.fs`, in the workspace folder `/ws`, and its workspace state. */
export function mockWorkspaceFiles() {
  const files = new Map<string, string>();
  const state = new Map<string, unknown>();
  /** Paths for which reading or writing fails. */
  const locked = new Set<string>();
  const access = (fsPath: string) => {
    if (locked.has(fsPath)) {
      throw Object.assign(new Error('no permission'), { code: 'NoPermissions' });
    }
  };
  const { Uri, workspace } = vscode;
  (Uri.file as jest.Mock).mockImplementation((fsPath: string) => uriOf(fsPath));
  (Uri.parse as jest.Mock).mockImplementation((text: string) => {
    const [scheme, fsPath] = text.split('://');
    return uriOf(fsPath, scheme);
  });
  (Uri.joinPath as jest.Mock).mockImplementation((base: vscode.Uri, ...rest: string[]) =>
    uriOf(path.posix.join(base.fsPath, ...rest), base.scheme)
  );
  (workspace.getWorkspaceFolder as jest.Mock).mockImplementation((uri: vscode.Uri) =>
    uri.fsPath.startsWith('/ws/') ? { uri: uriOf('/ws') } : undefined
  );
  (workspace.asRelativePath as jest.Mock).mockImplementation((file: string | vscode.Uri) =>
    (typeof file === 'string' ? file : file.fsPath).replace(/^\/ws\//, '')
  );
  const { readFile, writeFile } = workspace.fs;
  (readFile as jest.Mock).mockImplementation(async ({ fsPath }: vscode.Uri) => {
    await Promise.resolve();
    access(fsPath);
    const text = files.get(fsPath);
    if (text === undefined) {
      throw Object.assign(new Error('no such file'), { code: 'FileNotFound' });
    }
    return new TextEncoder().encode(text);
  });
  (writeFile as jest.Mock).mockImplementation(
    async ({ fsPath }: vscode.Uri, content: Uint8Array) => {
      await Promise.resolve();
      access(fsPath);
      files.set(fsPath, new TextDecoder().decode(content));
    }
  );
  const memento = {
    get: (key: string, fallback: unknown) => state.get(key) ?? fallback,
    // As VS Code stores it: without what is undefined.
    update: (key: string, value: unknown) => {
      if (value === undefined) {
        state.delete(key);
      } else {
        state.set(key, JSON.parse(JSON.stringify(value)));
      }
      return Promise.resolve();
    },
  } as unknown as vscode.Memento;
  return { files, state, locked, memento, uriOf };
}
