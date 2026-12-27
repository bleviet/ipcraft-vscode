import * as vscode from 'vscode';
import { showError, showStatus, showWarning } from '../../../../providers/waveform/notifications';

/** How VS Code finds links in a notification (`linkedText.ts`). */
const LINK = /\[([^\]]+)\]\(((?:https?:\/\/|command:|file:)[^)\s]+)(?: (["'])(.+?)(\3))?\)/i;

describe('notifications', () => {
  const shown = (text: string): string => {
    showError(text);
    const { calls } = (vscode.window.showErrorMessage as jest.Mock).mock as { calls: string[][] };
    return calls[calls.length - 1][0];
  };

  it.each([
    '[a](command:x)',
    '[a](command:x "title")',
    "[a](https://x.org 'title')",
    '[a](HTTP://x.org)',
    '[a](file:///x)',
    '[[a]](command:x)',
    '[a]\u200b(command:x)',
    '[a]\u0000(command:x)',
    '[a\nb](command:x)',
    `${'x'.repeat(5000)}[a](command:x)`,
    `[a](command:x)${'x'.repeat(5000)}`,
    `[${'a'.repeat(5000)}](command:x)`,
  ])('has no link in %j', (text) => {
    expect(shown(text)).not.toMatch(LINK);
    expect(shown(text)).not.toContain('](');
  });

  it('leaves other text as it is', () => {
    const text = 'a b.yml: rows[3].radix: must be one of hex (Größe 😀)';
    expect(shown(text)).toBe(text);
  });

  it('has one line and keeps the start and the end of long text', () => {
    expect(shown('line 1:\r\n\t  a\u202eb')).toBe('line 1: a b');
    const text = shown(`start ${'x'.repeat(5000)} end`);
    expect(text).toMatch(/^start x+\.\.\.x+ end$/);
    expect(text.length).toBeLessThanOrEqual(410);
  });

  it('treats warnings and the status bar alike', async () => {
    (vscode.window.showWarningMessage as jest.Mock).mockResolvedValue('Yes');
    expect(await showWarning('[a](command:x)', { modal: true }, 'Yes')).toBe('Yes');
    expect(vscode.window.showWarningMessage).toHaveBeenCalledWith(
      '[a] (command:x)',
      { modal: true },
      'Yes'
    );
    showStatus('saved to $(sync~spin).yml');
    expect(vscode.window.setStatusBarMessage).toHaveBeenCalledWith(
      'saved to \\$(sync~spin).yml',
      expect.any(Number)
    );
  });
});
