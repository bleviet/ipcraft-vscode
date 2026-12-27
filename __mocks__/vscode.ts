/**
 * Mock VS Code API for testing
 */

// Create persistent mock output channel
const mockOutputChannel = {
  appendLine: jest.fn(),
  show: jest.fn(),
  dispose: jest.fn(),
};

export const window = {
  createOutputChannel: jest.fn(() => mockOutputChannel),
  showSaveDialog: jest.fn(),
  showErrorMessage: jest.fn(),
  showWarningMessage: jest.fn(),
  showInformationMessage: jest.fn(),
  showOpenDialog: jest.fn(),
  showInputBox: jest.fn(),
  showQuickPick: jest.fn(),
  setStatusBarMessage: jest.fn(),
  // `resetMocks: true` (config/jest.config.js) wipes any default implementation
  // before every test, so this is a bare stub — tests that need withProgress to
  // actually invoke its task must call `.mockImplementation(...)` themselves.
  withProgress: jest.fn(),
  showTextDocument: jest.fn(),
  onDidChangeActiveTextEditor: jest.fn(),
  activeTextEditor: undefined as { document: { fileName: string; uri: unknown } } | undefined,
  tabGroups: {
    all: [] as Array<{ tabs: Array<{ input: unknown }> }>,
    onDidChangeTabs: jest.fn(),
    activeTabGroup: {
      activeTab: undefined as { input: unknown } | undefined,
    },
  },
};

export enum ViewColumn {
  Active = -1,
  Beside = -2,
  One = 1,
}

export class TabInputText {
  constructor(public uri: { fsPath: string; toString(): string }) {}
}

export class TabInputTextDiff {
  constructor(
    public original: { fsPath: string },
    public modified: { fsPath: string }
  ) {}
}

export class TabInputCustom {
  constructor(
    public uri: { fsPath: string; toString(): string },
    public viewType: string
  ) {}
}

export class TabInputTextMerge {
  constructor(
    public base: unknown,
    public input1: unknown,
    public input2: unknown,
    public result: unknown
  ) {}
}

export const workspace = {
  isTrusted: true,
  onDidGrantWorkspaceTrust: jest.fn(() => ({ dispose: jest.fn() })),
  onDidChangeTextDocument: jest.fn(),
  onDidSaveTextDocument: jest.fn(),
  onDidChangeConfiguration: jest.fn(() => ({ dispose: jest.fn() })),
  onDidCloseTextDocument: jest.fn(),
  findFiles: jest.fn(),
  openTextDocument: jest.fn(),
  getWorkspaceFolder: jest.fn(),
  textDocuments: [] as Array<{ uri: { toString(): string }; getText(): string }>,
  createFileSystemWatcher: jest.fn(),
  applyEdit: jest.fn(),
  asRelativePath: jest.fn((path) => path.toString()),
  getConfiguration: jest.fn(() => ({
    get: jest.fn((_key: string, defaultValue?: unknown) => defaultValue),
  })),
  fs: {
    readFile: jest.fn(),
    writeFile: jest.fn(),
    stat: jest.fn(),
    createDirectory: jest.fn(),
  },
  workspaceFolders: undefined as undefined | Array<{ uri: { fsPath: string } }>,
};

export enum FileType {
  Unknown = 0,
  File = 1,
  Directory = 2,
  SymbolicLink = 64,
}

export enum ConfigurationTarget {
  Global = 1,
  Workspace = 2,
  WorkspaceFolder = 3,
}

export enum ProgressLocation {
  SourceControl = 1,
  Window = 10,
  Notification = 15,
}

export enum QuickPickItemKind {
  Separator = -1,
  Default = 0,
}

export const env = {
  clipboard: { writeText: jest.fn() },
};

export const extensions = {
  getExtension: jest.fn(),
};

export const commands = {
  executeCommand: jest.fn(),
  registerCommand: jest.fn((_command: string, handler: (...args: unknown[]) => unknown) => ({
    dispose: jest.fn(),
    handler,
  })),
};

export const Uri = {
  file: jest.fn((path: string) => ({ fsPath: path, toString: () => path })),
  parse: jest.fn(),
  from: jest.fn((parts: { scheme?: string; path?: string }) => ({
    scheme: parts.scheme,
    path: parts.path,
    toString: () => `${parts.scheme ?? ''}:${parts.path ?? ''}`,
  })),
  joinPath: jest.fn((...paths: unknown[]) => ({
    fsPath: paths.join('/'),
    toString: () => paths.join('/'),
  })),
};

export class RelativePattern {
  constructor(
    public base: unknown,
    public pattern: string
  ) {}
}

export class Range {
  constructor(
    public startLine: number,
    public startCharacter: number,
    public endLine: number,
    public endCharacter: number
  ) {}
}

export class WorkspaceEdit {
  replace = jest.fn();
}

/**
 * Minimal EventEmitter stub for tests of services that expose VS Code events
 * (e.g. WorkspaceBusDefinitionScanner.onDidScan). Real VS Code's EventEmitter
 * stores a listener list and fires on demand — this stub does the same.
 */
export class EventEmitter<T = unknown> {
  private listeners: Array<(e: T) => void> = [];

  get event(): (listener: (e: T) => void) => { dispose: () => void } {
    return (listener: (e: T) => void) => {
      this.listeners.push(listener);
      return {
        dispose: () => {
          this.listeners = this.listeners.filter((l) => l !== listener);
        },
      };
    };
  }

  fire(data: T): void {
    for (const listener of this.listeners) {
      listener(data);
    }
  }

  dispose(): void {
    this.listeners = [];
  }
}

export class Disposable {
  private disposeFn: () => void;
  constructor(disposeFn: () => void) {
    this.disposeFn = disposeFn;
  }
  dispose(): void {
    this.disposeFn();
  }
}

export class SemanticTokensLegend {
  constructor(
    public tokenTypes: string[],
    public tokenModifiers: string[] = []
  ) {}
}

/** Records every push so tests can assert the emitted tokens. */
export class SemanticTokensBuilder {
  pushes: Array<
    [line: number, char: number, length: number, tokenType: number, modifiers?: number]
  > = [];

  push(line: number, char: number, length: number, tokenType: number, modifiers?: number): void {
    this.pushes.push([line, char, length, tokenType, modifiers]);
  }

  build(): { resultId?: string; data: Uint32Array; pushes: SemanticTokensBuilder['pushes'] } {
    return { data: new Uint32Array(), pushes: this.pushes };
  }
}

export const languages = {
  registerDocumentSemanticTokensProvider: jest.fn(() => ({ dispose: jest.fn() })),
};
