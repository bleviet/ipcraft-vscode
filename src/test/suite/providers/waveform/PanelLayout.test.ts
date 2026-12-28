/** @jest-environment node */
import * as yaml from 'js-yaml';
import * as vscode from 'vscode';
import { PanelLayout } from '../../../../providers/waveform/PanelLayout';
import { ShownLayout } from '../../../../providers/waveform/ShownLayout';
import type { FormatChoice, StreamName } from '../../../../providers/waveform/LayoutUnit';
import { LAYOUT_TIME_UNITS, type LayoutRow } from '../../../../shared/waveLayout';
import { mockWorkspaceFiles } from './workspaceFiles';

const rowsA: LayoutRow[] = [{ signal: 'tb.a' }];
const rowsB: LayoutRow[] = [{ signal: 'tb.b' }];
const textOf = (name: string) => `version: 1\nrows:\n  - signal: tb.${name}\n`;
const LAYOUT_KEY = 'ipcraft.waveform.layout:sim/run.fst';
const video = { scope: 'tb.u_video', prefix: 'axis' };
const audio = { scope: 'tb.u_audio', prefix: 'axis' };
const settled = () => new Promise((resolve) => setImmediate(resolve));

describe('PanelLayout', () => {
  const window = vscode.window as jest.Mocked<typeof vscode.window>;
  const showSaveDialog = window.showSaveDialog as jest.Mock;
  const showOpenDialog = window.showOpenDialog as jest.Mock;
  const showWarningMessage = window.showWarningMessage as jest.Mock;
  const showErrorMessage = window.showErrorMessage as jest.Mock;
  let ws: ReturnType<typeof mockWorkspaceFiles>;
  let hasRows: boolean;
  let events: unknown[];

  beforeEach(() => {
    ws = mockWorkspaceFiles();
    hasRows = true;
    events = [];
  });

  const panelFor = (waveform: string, shown: ShownLayout) =>
    new PanelLayout({
      waveform: ws.uriOf(waveform),
      shown,
      hasRows: () => hasRows,
      show: (rows, load) => events.push({ load, rows }),
      onChoicesReplaced: () => events.push('choices'),
    });
  /** Opens the waveform and returns the panel and the rows that the page gets. */
  const open = async (waveform = '/ws/sim/run.fst') => {
    const shown = new ShownLayout(ws.memento, ws.uriOf(waveform));
    const layout = panelFor(waveform, shown);
    const choices = {
      rememberFormat: (streams: StreamName[], format: FormatChoice | 'automatic') =>
        shown.choose(shown.unit, streams, { format }),
      rememberClock: (stream: StreamName, clock: string) =>
        shown.choose(shown.unit, [stream], { clock }),
      formatOf: (stream: StreamName) => shown.unit.formatOf(stream),
      clockOf: (stream: StreamName) => shown.unit.clockOf(stream),
      all: () => shown.unit.all(),
    };
    return { layout, shown, choices, rows: layout.useForOpening(await layout.readForOpening()) };
  };
  const pick = (dialog: jest.Mock, fsPath: string | undefined, scheme?: string) =>
    dialog.mockImplementationOnce(() => {
      const uri = fsPath && ws.uriOf(fsPath, scheme);
      return Promise.resolve(dialog === showOpenDialog && uri ? [uri] : uri);
    });
  /** A dialog that stays open until it is answered. */
  const hold = (dialog: jest.Mock) => {
    let answer!: (value: unknown) => void;
    dialog.mockImplementationOnce(() => new Promise((resolve) => (answer = resolve)));
    return (value: unknown) => answer(value);
  };
  const expectNoDialog = () => {
    [showSaveDialog, showOpenDialog, showWarningMessage, showErrorMessage].forEach((dialog) =>
      expect(dialog).not.toHaveBeenCalled()
    );
  };

  describe('the first save', () => {
    it('asks for the file, suggests the one beside the waveform and says where it is', async () => {
      const { layout, rows } = await open();
      expect(rows).toBeUndefined();
      pick(showSaveDialog, '/ws/sim/run.wave.yml');
      await layout.save(rowsA, false, 0);
      const { defaultUri } = (showSaveDialog.mock.calls as vscode.SaveDialogOptions[][])[0][0];
      expect(defaultUri?.fsPath).toBe('/ws/sim/run.wave.yml');
      expect(ws.files.get('/ws/sim/run.wave.yml')).toBe(textOf('a'));
      expect(window.setStatusBarMessage).toHaveBeenCalledWith(
        'Signal layout saved to sim/run.wave.yml',
        expect.any(Number)
      );
      expect(ws.state.get(LAYOUT_KEY)).toBe('sim/run.wave.yml');
    });

    it('does nothing when the dialog is dismissed, and the next one asks again', async () => {
      const { layout } = await open();
      pick(showSaveDialog, undefined);
      await layout.save(rowsA, false, 0);
      expect(ws.files.size).toBe(0);
      expect(ws.state.size).toBe(0);
      expect(window.setStatusBarMessage).not.toHaveBeenCalled();
      pick(showSaveDialog, '/ws/x.wave.yml');
      await layout.save(rowsA, false, 0);
      expect([...ws.files.keys()]).toEqual(['/ws/x.wave.yml']);
    });

    it('asks nothing of its own after the dialog, which asks for existing files itself', async () => {
      const { layout } = await open();
      ws.files.set('/ws/other.wave.yml', 'of somebody else');
      pick(showSaveDialog, '/ws/other.wave.yml');
      await layout.save(rowsA, false, 0);
      expect(ws.files.get('/ws/other.wave.yml')).toBe(textOf('a'));
      expect(showWarningMessage).not.toHaveBeenCalled();
    });
  });

  describe('a later save', () => {
    async function saved() {
      const { layout } = await open();
      pick(showSaveDialog, '/ws/sim/run.wave.yml');
      await layout.save(rowsA, false, 0);
      showSaveDialog.mockClear();
      return layout;
    }

    it('asks nothing', async () => {
      const layout = await saved();
      await layout.save(rowsB, false, 0);
      await layout.save(rowsA, false, 0);
      await layout.save(rowsB, false, 0);
      expect(ws.files.get('/ws/sim/run.wave.yml')).toBe(textOf('b'));
      expectNoDialog();
    });

    it('as a new file always asks, suggests the current one, and goes on with the new one', async () => {
      const layout = await saved();
      pick(showSaveDialog, '/ws/new.wave.yml');
      await layout.save(rowsB, true, 0);
      await layout.save(rowsB, false, 0);
      expect(showSaveDialog).toHaveBeenCalledTimes(1);
      expect(ws.files.get('/ws/sim/run.wave.yml')).toBe(textOf('a'));
      expect(ws.files.get('/ws/new.wave.yml')).toBe(textOf('b'));
      expect(ws.state.get(LAYOUT_KEY)).toBe('new.wave.yml');
      pick(showSaveDialog, undefined);
      await layout.save(rowsB, true, 0);
      const { defaultUri } = (showSaveDialog.mock.calls as vscode.SaveDialogOptions[][])[1][0];
      expect(defaultUri?.fsPath).toBe('/ws/new.wave.yml');
    });

    it('asks before it replaces what was edited meanwhile', async () => {
      const layout = await saved();
      ws.files.set('/ws/sim/run.wave.yml', 'edited');
      showWarningMessage.mockResolvedValueOnce(undefined);
      await layout.save(rowsB, false, 0);
      expect(ws.files.get('/ws/sim/run.wave.yml')).toBe('edited');
      expect(showWarningMessage).toHaveBeenCalledWith(
        'Replace sim/run.wave.yml?',
        expect.objectContaining({ modal: true }),
        'Overwrite'
      );
      showWarningMessage.mockResolvedValueOnce('Overwrite');
      await layout.save(rowsB, false, 0);
      expect(ws.files.get('/ws/sim/run.wave.yml')).toBe(textOf('b'));
      await layout.save(rowsA, false, 0);
      expect(showWarningMessage).toHaveBeenCalledTimes(2);
      expect(showSaveDialog).not.toHaveBeenCalled();
    });

    it('writes a file again that was deleted', async () => {
      const layout = await saved();
      ws.files.clear();
      await layout.save(rowsB, false, 0);
      expect(ws.files.get('/ws/sim/run.wave.yml')).toBe(textOf('b'));
      expectNoDialog();
    });

    it('that fails says why and keeps the file of before', async () => {
      const layout = await saved();
      ws.locked.add('/ws/locked.wave.yml');
      pick(showSaveDialog, '/ws/locked.wave.yml');
      await layout.save(rowsB, true, 0);
      expect(showErrorMessage).toHaveBeenCalledWith(
        'Cannot save the signal layout. locked.wave.yml: no permission'
      );
      expect(window.setStatusBarMessage).toHaveBeenCalledTimes(1);
      expect(ws.state.get(LAYOUT_KEY)).toBe('sim/run.wave.yml');
      await layout.save(rowsB, false, 0);
      expect(ws.files.get('/ws/sim/run.wave.yml')).toBe(textOf('b'));
    });

    it('comes after the one before, so the last rows are in the file', async () => {
      const layout = await saved();
      await Promise.all([layout.save(rowsB, false, 0), layout.save(rowsA, false, 0)]);
      expect(ws.files.get('/ws/sim/run.wave.yml')).toBe(textOf('a'));
      await Promise.all([layout.save(rowsA, false, 0), layout.save(rowsB, false, 0)]);
      expect(ws.files.get('/ws/sim/run.wave.yml')).toBe(textOf('b'));
      expectNoDialog();
    });
  });

  describe('while a dialog is open', () => {
    it.each([false, true])('a second save opens no other one (as new file: %s)', async (asNew) => {
      const { layout } = await open();
      const answer = hold(showSaveDialog);
      const first = layout.save(rowsA, asNew, 0);
      await settled();
      const second = layout.save(rowsB, asNew, 0);
      answer(ws.uriOf('/ws/x.wave.yml'));
      await Promise.all([first, second]);
      expect(showSaveDialog).toHaveBeenCalledTimes(1);
      // The plain save knows the file by then.
      expect(ws.files.get('/ws/x.wave.yml')).toBe(textOf(asNew ? 'a' : 'b'));
    });

    it('a second load opens no other one, but a load after a save does', async () => {
      const { layout } = await open();
      showSaveDialog.mockResolvedValue(undefined);
      showOpenDialog.mockResolvedValue(undefined);
      await Promise.all([layout.save(rowsA, false, 0), layout.load(), layout.load()]);
      expect(showSaveDialog).toHaveBeenCalledTimes(1);
      expect(showOpenDialog).toHaveBeenCalledTimes(1);
    });

    it('two saves at once open only one', async () => {
      const { layout } = await open();
      showSaveDialog.mockResolvedValue(undefined);
      await Promise.all([layout.save(rowsA, false, 0), layout.save(rowsA, false, 0)]);
      expect(showSaveDialog).toHaveBeenCalledTimes(1);
      await layout.save(rowsA, false, 0);
      expect(showSaveDialog).toHaveBeenCalledTimes(2);
    });

    it('a second save does not ask again whether to overwrite', async () => {
      ws.files.set('/ws/sim/run.wave.yml', textOf('a'));
      const { layout } = await open();
      ws.files.set('/ws/sim/run.wave.yml', 'edited');
      const answer = hold(showWarningMessage);
      const first = layout.save(rowsB, false, 0);
      await settled();
      const second = layout.save(rowsB, false, 0);
      answer(undefined);
      await Promise.all([first, second]);
      expect(showWarningMessage).toHaveBeenCalledTimes(1);
      expect(ws.files.get('/ws/sim/run.wave.yml')).toBe('edited');
    });

    it('the panel can close: a save goes on, a load does nothing', async () => {
      const { layout } = await open();
      const answerSave = hold(showSaveDialog);
      const save = layout.save(rowsA, false, 0);
      await settled();
      hasRows = false;
      answerSave(ws.uriOf('/ws/x.wave.yml'));
      await save;
      expect(ws.files.get('/ws/x.wave.yml')).toBe(textOf('a'));

      hasRows = true;
      const answerLoad = hold(showOpenDialog);
      const load = layout.load();
      await settled();
      hasRows = false;
      ws.files.set('/ws/y.wave.yml', textOf('b'));
      answerLoad([ws.uriOf('/ws/y.wave.yml')]);
      await load;
      expect(events).toEqual([]);
      expect(ws.state.get(LAYOUT_KEY)).toBe('x.wave.yml');
      expect(showErrorMessage).not.toHaveBeenCalled();
    });
  });

  describe('loading', () => {
    it('shows the rows, then the choices, and saves to this file from then on', async () => {
      ws.files.set('/ws/b.wave.yml', textOf('b'));
      const { layout } = await open();
      pick(showOpenDialog, '/ws/b.wave.yml');
      await layout.load();
      const { defaultUri } = (showOpenDialog.mock.calls as vscode.OpenDialogOptions[][])[0][0];
      expect(defaultUri?.fsPath).toBe('/ws/sim');
      expect(events).toEqual([{ load: 1, rows: rowsB }, 'choices']);
      expect(ws.state.get(LAYOUT_KEY)).toBe('b.wave.yml');
      showOpenDialog.mockClear();
      await layout.save(rowsA, false, 1);
      expect(ws.files.get('/ws/b.wave.yml')).toBe(textOf('a'));
      expectNoDialog();
    });

    it('does nothing when the dialog is dismissed', async () => {
      const { layout } = await open();
      pick(showOpenDialog, undefined);
      await layout.load();
      expect(events).toEqual([]);
      expect(ws.state.size).toBe(0);
    });

    it.each([
      ['version: 1\nrows:\n  - { signal: a, radix: octal }', 'rows[0].radix: must be one of'],
      ['version: 2', 'version 2 needs a newer version of IPCraft'],
      ['a: [', 'line '],
    ])('refuses %j with the reason, and changes nothing', async (text, reason) => {
      ws.files.set('/ws/sim/run.wave.yml', textOf('a'));
      ws.files.set('/ws/b.wave.yml', text);
      const { layout } = await open();
      pick(showOpenDialog, '/ws/b.wave.yml');
      await layout.load();
      expect(showErrorMessage).toHaveBeenCalledWith(
        expect.stringContaining(`Cannot load the signal layout. b.wave.yml: ${reason}`)
      );
      expect(events).toEqual([]);
      await layout.save(rowsB, false, 0);
      expect(ws.files.get('/ws/sim/run.wave.yml')).toBe(textOf('b'));
      expect(ws.files.get('/ws/b.wave.yml')).toBe(text);
    });

    it('says why a file cannot be read', async () => {
      ws.locked.add('/ws/b.wave.yml');
      const { layout } = await open();
      pick(showOpenDialog, '/ws/b.wave.yml');
      await layout.load();
      expect(showErrorMessage).toHaveBeenCalledWith(
        'Cannot load the signal layout. b.wave.yml: no permission'
      );
    });
  });

  describe('an opening', () => {
    it('takes the layout beside the waveform, for each file format of it', async () => {
      ws.files.set('/ws/sim/run.wave.yml', textOf('a'));
      expect((await open('/ws/sim/run.fst')).rows).toEqual(rowsA);
      const { layout, rows } = await open('/ws/sim/run.ghw');
      expect(rows).toEqual(rowsA);
      await layout.save(rowsB, false, 0);
      expect(ws.files.get('/ws/sim/run.wave.yml')).toBe(textOf('b'));
      expectNoDialog();
    });

    it('rather takes the one last saved or loaded for this waveform', async () => {
      ws.files.set('/ws/sim/run.wave.yml', textOf('a'));
      const { layout } = await open();
      pick(showSaveDialog, '/ws/x.wave.yml');
      await layout.save(rowsB, true, 0);
      expect((await open()).rows).toEqual(rowsB);
      expect((await open('/ws/sim/run.ghw')).rows).toEqual(rowsA);
      pick(showOpenDialog, '/ws/sim/run.wave.yml');
      await layout.load();
      expect((await open()).rows).toEqual(rowsA);
    });

    it.each([
      ['outside of the workspace', '/other/x.wave.yml', undefined],
      ['of another file system', '/remote/x.wave.yml', 'vscode-remote'],
    ])('remembers a file %s', async (_, fsPath, scheme) => {
      const { layout } = await open();
      pick(showSaveDialog, fsPath, scheme);
      await layout.save(rowsB, false, 0);
      const reopened = await open();
      expect(reopened.rows).toEqual(rowsB);
      await reopened.layout.save(rowsA, false, 0);
      const { calls } = (vscode.workspace.fs.writeFile as jest.Mock).mock as {
        calls: Array<[vscode.Uri]>;
      };
      expect(calls.map(([uri]) => uri.scheme)).toEqual([scheme ?? 'file', scheme ?? 'file']);
    });

    it('silently takes the one beside the waveform when the remembered one is gone', async () => {
      ws.state.set(LAYOUT_KEY, 'gone.wave.yml');
      expect((await open()).rows).toBeUndefined();
      ws.files.set('/ws/sim/run.wave.yml', textOf('a'));
      expect((await open()).rows).toEqual(rowsA);
      expectNoDialog();
    });

    it('goes on without a layout that is broken, and does not replace it unasked', async () => {
      ws.files.set('/ws/sim/run.wave.yml', 'version: 1\nrows: 3');
      const { layout, rows } = await open();
      expect(rows).toBeUndefined();
      expect(showWarningMessage).toHaveBeenCalledWith(
        'The waveform opens without its signal layout. sim/run.wave.yml: rows: must be a list',
        {}
      );
      showWarningMessage.mockClear();
      await layout.save(rowsA, false, 0);
      expect(showWarningMessage).toHaveBeenCalledTimes(1);
      expect(ws.files.get('/ws/sim/run.wave.yml')).toBe('version: 1\nrows: 3');
    });

    it('goes on without a layout that cannot be read', async () => {
      ws.locked.add('/ws/sim/run.wave.yml');
      expect((await open()).rows).toBeUndefined();
      expect(showWarningMessage).toHaveBeenCalledWith(
        'The waveform opens without its signal layout. sim/run.wave.yml: no permission',
        {}
      );
    });

    it('writes nothing', async () => {
      ws.files.set('/ws/sim/run.wave.yml', textOf('a'));
      await open();
      expect(vscode.workspace.fs.writeFile).not.toHaveBeenCalled();
      expect(ws.state.size).toBe(0);
    });
  });

  describe('rows of several files', () => {
    const OWN = '/ws/sim/run.wave.yml';
    const [B, C, X] = ['/ws/b.wave.yml', '/ws/c.wave.yml', '/ws/x.wave.yml'];
    const mine: LayoutRow[] = [{ signal: 'tb.mine' }];
    const content = (file: string) => ws.files.get(file)?.match(/tb\.(\w+)/)?.[1];
    beforeEach(() => {
      ws.files.set(B, textOf('b'));
      ws.files.set(C, textOf('c'));
    });
    const load = async (layout: PanelLayout, file: string) => {
      pick(showOpenDialog, file);
      await layout.load();
    };

    it('are saved to the file from before a load after its undo, and to it after the redo', async () => {
      ws.files.set(OWN, textOf('own'));
      const { layout } = await open();
      await load(layout, B);
      layout.showLoad(0);
      await layout.save(mine, false, 0);
      expect([OWN, B].map(content)).toEqual(['mine', 'b']);
      expect(ws.state.get(LAYOUT_KEY)).toBe('sim/run.wave.yml');
      layout.showLoad(1);
      await layout.save(rowsA, false, 1);
      expect([OWN, B].map(content)).toEqual(['mine', 'a']);
      expect(ws.state.get(LAYOUT_KEY)).toBe('b.wave.yml');
      expect(showSaveDialog).not.toHaveBeenCalled();
      expect(showWarningMessage).not.toHaveBeenCalled();
    });

    it('ask for a file after the undo when there was none', async () => {
      const { layout } = await open();
      await load(layout, B);
      pick(showSaveDialog, X);
      await layout.save(mine, false, 0);
      const { defaultUri } = (showSaveDialog.mock.calls as vscode.SaveDialogOptions[][])[0][0];
      expect(defaultUri?.fsPath).toBe(OWN);
      expect([X, B].map(content)).toEqual(['mine', 'b']);
      await layout.save(rowsA, false, 0);
      await layout.save(rowsB, false, 1);
      expect([X, B].map(content)).toEqual(['a', 'b']);
      expect(showSaveDialog).toHaveBeenCalledTimes(1);
    });

    it('go back through two loads', async () => {
      ws.files.set(OWN, textOf('own'));
      const { layout } = await open();
      await load(layout, B);
      await load(layout, C);
      await layout.save(mine, false, 1);
      expect([OWN, B, C].map(content)).toEqual(['own', 'mine', 'c']);
      await layout.save(mine, false, 0);
      expect([OWN, B, C].map(content)).toEqual(['mine', 'mine', 'c']);
      await layout.save(mine, false, 2);
      expect([OWN, B, C].map(content)).toEqual(['mine', 'mine', 'mine']);
    });

    it('get another file with "save as", without a change for the others', async () => {
      ws.files.set(OWN, textOf('own'));
      const { layout } = await open();
      await load(layout, B);
      pick(showSaveDialog, X);
      await layout.save(mine, true, 0);
      await layout.save(rowsA, false, 0);
      await layout.save(mine, false, 1);
      expect([OWN, B, X].map(content)).toEqual(['own', 'mine', 'a']);
    });

    it('go to their own file when the save was asked for before the load', async () => {
      ws.files.set(OWN, textOf('own'));
      const { layout } = await open();
      const answer = hold(showOpenDialog);
      const loading = layout.load();
      await settled();
      const save = layout.save(mine, false, 0);
      answer([ws.uriOf(B)]);
      await Promise.all([loading, save]);
      expect([OWN, B].map(content)).toEqual(['mine', 'b']);
    });

    it.each([
      ['dismissed', () => undefined],
      ['of a broken file', () => [ws.uriOf('/ws/broken.wave.yml')]],
    ])('can be saved for the first time after a load that was %s', async (_, uris) => {
      ws.files.set('/ws/broken.wave.yml', 'broken');
      const { layout } = await open();
      const answer = hold(showOpenDialog);
      const loading = layout.load();
      await settled();
      pick(showSaveDialog, X);
      const save = layout.save(mine, false, 0);
      answer(uris());
      await Promise.all([loading, save]);
      expect(content(X)).toBe('mine');
    });

    it('of one file that was loaded twice share what is known of it', async () => {
      const { layout } = await open();
      await load(layout, B);
      await load(layout, B);
      await layout.save(mine, false, 2);
      await layout.save(rowsA, false, 1);
      expect(content(B)).toBe('a');
      expect(showWarningMessage).not.toHaveBeenCalled();
      ws.files.set(B, textOf('edited'));
      await layout.save(mine, false, 2);
      expect(showWarningMessage).toHaveBeenCalledTimes(1);
      expect(content(B)).toBe('edited');
    });

    describe('as one unit with the formats and clocks', () => {
      const STATE = 'ipcraft.waveform.streams:sim/run.fst';
      const stream = (name: string, rest: string) =>
        `  - { scope: tb.${name}, prefix: axis, ${rest} }\n`;
      const own = `${textOf('own')}streams:\n${stream('u_video', 'format: a.pkt.yml#own, clock: tb.clk')}`;
      const other = `${textOf('b')}streams:\n${stream('u_video', 'format: a.pkt.yml#other')}`;
      const formatName = (choice: FormatChoice | undefined) =>
        typeof choice === 'object' ? choice.name : choice;
      const effective = ({ choices }: Awaited<ReturnType<typeof open>>) => [
        formatName(choices.formatOf(video)),
        choices.clockOf(video),
        formatName(choices.formatOf(audio)),
        choices.clockOf(audio),
      ];
      beforeEach(() => ws.files.set(OWN, own));

      it.each([
        ['names another format', other],
        ['names no stream', textOf('b')],
      ])('are complete again after the undo of a load that %s', async (_, text) => {
        ws.files.set(B, text);
        const page = await open();
        await page.choices.rememberFormat([audio], 'none');
        const before = effective(page);
        expect(before).toEqual(['own', 'tb.clk', 'none', undefined]);
        await load(page.layout, B);
        const loaded = effective(page);
        expect(loaded).toEqual([
          text === other ? 'other' : undefined,
          undefined,
          'none',
          undefined,
        ]);
        events = [];
        page.layout.showLoad(0);
        expect(events).toEqual(['choices']);
        expect(effective(page)).toEqual(before);
        await page.layout.save([{ signal: 'tb.own' }], false, 0);
        expect(yaml.load(ws.files.get(OWN)!)).toEqual({
          version: 1,
          rows: [{ signal: 'tb.own' }],
          streams: [
            { ...video, format: 'a.pkt.yml#own', clock: 'tb.clk' },
            { ...audio, format: 'none' },
          ],
        });
        expect(ws.files.get(B)).toBe(text);
        page.layout.showLoad(1);
        expect(effective(page)).toEqual(loaded);
      });

      it('get back a choice that the load has removed from the state', async () => {
        ws.files.set(B, other);
        const page = await open();
        await page.choices.rememberFormat([video], 'none');
        await load(page.layout, B);
        expect(effective(page)[0]).toBe('other');
        expect(ws.state.get(STATE)).toEqual({});
        page.layout.showLoad(0);
        expect(effective(page)[0]).toBe('none');
        expect(ws.state.get(STATE)).toEqual({ 'tb.u_video|axis': { format: 'none' } });
      });

      it('keep a choice to the one on show', async () => {
        ws.files.set(B, other);
        const page = await open();
        await load(page.layout, B);
        await page.choices.rememberClock(audio, 'tb.picked');
        page.layout.showLoad(0);
        expect(effective(page)[3]).toBeUndefined();
        page.layout.showLoad(1);
        expect(effective(page)[3]).toBe('tb.picked');
      });

      it('come back at the next opening as they were last on show', async () => {
        ws.files.set(B, other);
        const { layout, choices } = await open();
        await choices.rememberClock(audio, 'tb.mine');
        await load(layout, B);
        const reopened = await open();
        expect(reopened.rows).toEqual(rowsB);
        expect(effective(reopened)).toEqual(['other', undefined, undefined, 'tb.mine']);
        layout.showLoad(0);
        const undone = await open();
        expect(undone.rows).toEqual([{ signal: 'tb.own' }]);
        expect(effective(undone)).toEqual(['own', 'tb.clk', undefined, 'tb.mine']);
      });

      it('have no remembered file after the undo when there was none', async () => {
        ws.files.delete(OWN);
        const { layout } = await open();
        await load(layout, B);
        expect(ws.state.get(LAYOUT_KEY)).toBe('b.wave.yml');
        layout.showLoad(0);
        expect(ws.state.has(LAYOUT_KEY)).toBe(false);
        expect((await open()).rows).toBeUndefined();
      });

      it('are saved from behind a load with what belongs to them, and change nothing on show', async () => {
        ws.files.set(B, other);
        const page = await open();
        await page.choices.rememberFormat([video], 'none');
        const answer = hold(showOpenDialog);
        const loading = page.layout.load();
        await settled();
        const save = page.layout.save(mine, false, 0);
        answer([ws.uriOf(B)]);
        await loading;
        await page.choices.rememberClock(audio, 'tb.new');
        const state = new Map(ws.state);
        await save;
        expect(yaml.load(ws.files.get(OWN)!)).toEqual({
          version: 1,
          rows: mine,
          streams: [{ ...video, format: 'none', clock: 'tb.clk' }],
        });
        expect(ws.state).toEqual(state);
        expect(effective(page)).toEqual(['other', undefined, undefined, 'tb.new']);
        page.layout.showLoad(0);
        expect(ws.state.get(STATE)).toEqual({});
        expect(effective(page)).toEqual(['none', 'tb.clk', undefined, undefined]);
      });

      it('take a choice that comes after a switch into the one it was made in', async () => {
        ws.files.set(B, other);
        const page = await open();
        const { unit } = page.shown;
        await load(page.layout, B);
        const state = new Map(ws.state);
        await page.shown.choose(unit, [audio], { clock: 'tb.late' });
        expect(ws.state).toEqual(state);
        expect(effective(page)[3]).toBeUndefined();
        page.layout.showLoad(0);
        expect(effective(page)[3]).toBe('tb.late');
      });

      it('ignore a number that no load has', async () => {
        const page = await open();
        const before = effective(page);
        events = [];
        page.layout.showLoad(7);
        expect(events).toEqual([]);
        expect(effective(page)).toEqual(before);
        expect(ws.state.size).toBe(0);
        await page.layout.save(mine, false, 7);
        expect(showErrorMessage).toHaveBeenCalledTimes(1);
        expect(ws.files.get(OWN)).toBe(own);
      });

      it.each(Array.from({ length: 40 }, (_, seed) => seed))(
        'come back complete after any order of actions (%i)',
        async (seed) => {
          const all = (of: Awaited<ReturnType<typeof open>>) => [
            ...effective(of),
            of.shown.unit.settings.timeUnit,
            of.shown.unit.settings.clockDomains ?? false,
          ];
          // A small generator, so that each order can be repeated.
          let random = seed * 7919 + 1;
          const below = (count: number) => {
            random = (random * 48271) % 2147483647;
            return random % count;
          };
          const formats = ['none', 'automatic', { file: '/ws/f/a.pkt.yml', name: 'x' }] as const;
          const files = [OWN, B, C, X];
          ws.files.set(B, other);
          ws.files.set(X, `timeUnit: us\nclockDomains: true\n${textOf('x')}`);
          let page = await open();
          let steps = [{ load: 0, rows: page.rows ?? [] }];
          let at = 0;
          /** What was in effect when a load was last on show. */
          let left = new Map<number, unknown>();
          const go = (to: number) => {
            left.set(steps[at].load, all(page));
            if (steps[to].load !== steps[at].load) {
              page.layout.showLoad(steps[to].load);
              expect(all(page)).toEqual(left.get(steps[to].load));
            }
            at = to;
          };
          const push = (step: { load: number; rows: LayoutRow[] }) => {
            steps = [...steps.slice(0, at + 1), step];
            at++;
          };
          for (let i = 0; i < 40; i++) {
            const { load: shownLoad, rows } = steps[at];
            const target = below(2) ? video : audio;
            switch (below(10)) {
              case 0:
                push({ load: shownLoad, rows: [{ signal: `tb.edit${i}` }] });
                break;
              case 1:
                if (at > 0) {
                  go(at - 1);
                }
                break;
              case 2:
                if (at < steps.length - 1) {
                  go(at + 1);
                }
                break;
              case 3:
                await page.choices.rememberFormat([target], formats[below(3)]);
                break;
              case 4:
                await page.shown.chooseSetting('timeUnit', LAYOUT_TIME_UNITS[below(5)]);
                break;
              case 7:
                await page.shown.chooseSetting('clockDomains', below(2) === 0);
                break;
              case 5:
                await page.choices.rememberClock(target, `tb.clk${i}`);
                break;
              case 6: {
                left.set(shownLoad, all(page));
                await load(page.layout, files[below(4)]);
                push(events[events.length - 2] as { load: number; rows: LayoutRow[] });
                break;
              }
              default: {
                const others = new Map(ws.files);
                const asNewFile = below(3) === 0;
                const file = asNewFile ? files[below(4)] : page.shown.unit.file!.fsPath;
                if (asNewFile) {
                  pick(showSaveDialog, file);
                }
                const before = all(page);
                await page.layout.save(rows, asNewFile, shownLoad);
                expect(all(page)).toEqual(before);
                others.delete(file);
                others.forEach((text, name) => expect(ws.files.get(name)).toBe(text));
                const next = await open();
                expect(next.rows).toEqual(rows);
                expect(all(next)).toEqual(before);
                if (below(4) === 0) {
                  page = next;
                  steps = [{ load: 0, rows }];
                  at = 0;
                  left = new Map();
                }
              }
            }
          }
          expect(showWarningMessage).not.toHaveBeenCalled();
          expect(showErrorMessage).not.toHaveBeenCalled();
        }
      );
    });

    describe('after a reload of the page', () => {
      const reload = async (layout: PanelLayout) => {
        layout.onPageReady();
        return layout.useForOpening(await layout.readForOpening());
      };

      it('start with the file of that opening', async () => {
        ws.files.set(OWN, textOf('own'));
        const { layout } = await open();
        await load(layout, B);
        expect(await reload(layout)).toEqual(rowsB);
        await layout.save(mine, false, 0);
        expect([OWN, B].map(content)).toEqual(['own', 'mine']);
        await load(layout, C);
        expect(events).toContainEqual({ load: 2, rows: [{ signal: 'tb.c' }] });
        await layout.save(rowsA, false, 0);
        expect([OWN, B, C].map(content)).toEqual(['own', 'a', 'c']);
      });

      it('have no file when that opening had none', async () => {
        const { layout } = await open();
        await load(layout, B);
        ws.files.delete(B);
        await reload(layout);
        pick(showSaveDialog, X);
        await layout.save(mine, false, 0);
        expect([B, X].map(content)).toEqual([undefined, 'mine']);
      });

      it('leave a save of the old page to the file that it was for', async () => {
        ws.files.set(OWN, textOf('own'));
        const { layout, choices } = await open();
        await load(layout, B);
        await choices.rememberFormat([video], 'none');
        const answer = hold(showSaveDialog);
        const saveAs = layout.save(rowsA, true, 0);
        await settled();
        const save = layout.save(mine, false, 0);
        expect(await reload(layout)).toEqual(rowsB);
        answer(ws.uriOf(X));
        await Promise.all([saveAs, save]);
        expect([OWN, B, X].map(content)).toEqual(['own', 'b', 'mine']);
        // The new page has not read that file: its choices stay, and so does its own file.
        expect(choices.formatOf(video)).toBe('none');
        await layout.save(rowsA, false, 0);
        expect([OWN, B, X].map(content)).toEqual(['own', 'a', 'mine']);
      });

      it('do not silently replace what the old page saved after they were read', async () => {
        ws.files.set(OWN, textOf('own'));
        const { layout, choices } = await open();
        await choices.rememberFormat([video], 'none');
        let write!: () => void;
        (vscode.workspace.fs.writeFile as jest.Mock).mockImplementationOnce(async () => {
          await new Promise<void>((resolve) => (write = resolve));
          ws.files.set(OWN, textOf('mine'));
        });
        const save = layout.save(mine, false, 0);
        await settled();
        layout.onPageReady();
        const read = await layout.readForOpening();
        write();
        await save;
        expect(layout.useForOpening(read)).toEqual([{ signal: 'tb.own' }]);
        // Neither what was read nor the page has this choice from the file.
        expect(choices.formatOf(video)).toBe('none');
        await layout.save(rowsA, false, 0);
        expect(content(OWN)).toBe('mine');
        expect(showWarningMessage).toHaveBeenCalledTimes(1);
      });
    });
  });

  describe('text of the file in a message', () => {
    const LINK = /\]\(/;
    const messages = () =>
      [showErrorMessage, showWarningMessage].flatMap((show) =>
        (show.mock.calls as string[][]).map(([text]) => text)
      );

    it('is no link', async () => {
      const text = 'version: 1\nrows: !<x[Repair](command:workbench.action.reloadWindow)>\n  - a';
      ws.files.set('/ws/sim/run.wave.yml', text);
      const { layout } = await open();
      pick(showOpenDialog, '/ws/sim/run.wave.yml');
      await layout.load();
      expect(messages()).toHaveLength(2);
      messages().forEach((message) => {
        expect(message).toContain('sim/run.wave.yml: line ');
        expect(message).toContain('Repair');
        expect(message).not.toMatch(LINK);
      });
    });

    it('is no link in the name of the file', async () => {
      const file = '/ws/[Repair](command:x).wave.yml';
      ws.files.set(file, 'broken');
      const { layout } = await open();
      pick(showOpenDialog, file);
      await layout.load();
      pick(showSaveDialog, file);
      await layout.save(rowsA, false, 0);
      ws.files.set(file, 'edited');
      await layout.save(rowsA, false, 0);
      expect(messages()).toHaveLength(2);
      messages().forEach((message) => {
        expect(message).toContain('Repair');
        expect(message).not.toMatch(LINK);
      });
    });

    it('leaves the reason after a long name', async () => {
      const file = `/ws/${'deep/'.repeat(300)}x.wave.yml`;
      ws.files.set(file, 'version: 1\nrows: !<x>');
      const { layout } = await open();
      pick(showOpenDialog, file);
      await layout.load();
      expect(messages()[0]).toMatch(/x\.wave\.yml: line \d: unknown/);
      expect(messages()[0].length).toBeLessThan(400);
    });
  });

  describe('the time unit', () => {
    const FILE = '/ws/sim/run.wave.yml';
    const STATE = 'ipcraft.waveform.timeUnit:sim/run.fst';
    const withUnit = (unit: string) => textOf('a').replace('rows', `timeUnit: ${unit}\nrows`);
    const unitOf = ({ shown }: Awaited<ReturnType<typeof open>>) => shown.unit.settings.timeUnit;

    it('is remembered until it is saved, and then comes from the file', async () => {
      const page = await open();
      expect(unitOf(page)).toBeUndefined();
      await page.shown.chooseSetting('timeUnit', 'ps');
      expect(ws.state.get(STATE)).toBe('ps');
      expect(ws.files.size).toBe(0);
      expect(unitOf(await open())).toBe('ps');

      pick(showSaveDialog, FILE);
      await page.layout.save(rowsA, false, 0);
      expect(ws.files.get(FILE)).toBe(withUnit('ps'));
      expect(ws.state.has(STATE)).toBe(false);
      expect(unitOf(page)).toBe('ps');
      ws.files.set(FILE, withUnit('ns'));
      expect(unitOf(await open())).toBe('ns');
    });

    it('of the user goes before that of the file until the next save', async () => {
      ws.files.set(FILE, withUnit('ns'));
      await (await open()).shown.chooseSetting('timeUnit', 'ps');
      const page = await open();
      expect(unitOf(page)).toBe('ps');
      await page.layout.save(rowsA, false, 0);
      expect(ws.files.get(FILE)).toBe(withUnit('ps'));
    });

    it('chosen while the file is written stays', async () => {
      const { layout, shown } = await open();
      await shown.chooseSetting('timeUnit', 'ps');
      pick(showSaveDialog, FILE);
      (vscode.workspace.fs.writeFile as jest.Mock).mockImplementationOnce(() =>
        shown.chooseSetting('timeUnit', 'ns')
      );
      await layout.save(rowsA, false, 0);
      expect(shown.unit.settings.timeUnit).toBe('ns');
      expect(ws.state.get(STATE)).toBe('ns');
    });

    it.each([
      ['names one', withUnit('us'), 'us', undefined],
      ['names none', textOf('a'), 'ps', 'ps'],
    ])('goes with a load of a file that %s, and back', async (_, text, loaded, state) => {
      ws.files.set('/ws/b.wave.yml', text);
      const page = await open();
      await page.shown.chooseSetting('timeUnit', 'ps');
      pick(showOpenDialog, '/ws/b.wave.yml');
      await page.layout.load();
      expect(unitOf(page)).toBe(loaded);
      expect(ws.state.get(STATE)).toBe(state);
      await page.shown.chooseSetting('timeUnit', 'ms');
      page.layout.showLoad(0);
      expect(unitOf(page)).toBe('ps');
      expect(ws.state.get(STATE)).toBe('ps');
      page.layout.showLoad(1);
      expect(unitOf(page)).toBe('ms');
    });

    it('that was saved also stays when a file that names none is loaded', async () => {
      ws.files.set(FILE, withUnit('ps'));
      ws.files.set('/ws/b.wave.yml', textOf('a'));
      const page = await open();
      pick(showOpenDialog, '/ws/b.wave.yml');
      await page.layout.load();
      expect(unitOf(page)).toBe('ps');
      expect(ws.state.get(STATE)).toBe('ps');
      page.layout.showLoad(0);
      expect(unitOf(page)).toBe('ps');
      expect(ws.state.has(STATE)).toBe(false);
    });

    it('is there again after a reload of the page', async () => {
      ws.files.set(FILE, withUnit('ns'));
      const page = await open();
      const reload = async () => {
        page.layout.onPageReady();
        page.layout.useForOpening(await page.layout.readForOpening());
      };
      await reload();
      expect(unitOf(page)).toBe('ns');
      await page.shown.chooseSetting('timeUnit', 'ps');
      await reload();
      expect(unitOf(page)).toBe('ps');
    });
  });

  describe('the switch for the clock domains', () => {
    const FILE = '/ws/sim/run.wave.yml';
    const B = '/ws/b.wave.yml';
    const STATE = 'ipcraft.waveform.clockDomains:sim/run.fst';
    const on = textOf('a').replace('rows', 'clockDomains: true\nrows');
    const isOn = ({ shown }: Awaited<ReturnType<typeof open>>) =>
      !!shown.unit.settings.clockDomains;

    it('is remembered until it is saved, and is in the file only while it is on', async () => {
      const page = await open();
      expect(isOn(page)).toBe(false);
      await page.shown.chooseSetting('clockDomains', true);
      expect(ws.files.size).toBe(0);
      expect(isOn(await open())).toBe(true);

      pick(showSaveDialog, FILE);
      await page.layout.save(rowsA, false, 0);
      expect(ws.files.get(FILE)).toBe(on);
      expect(ws.state.has(STATE)).toBe(false);
      expect(isOn(await open())).toBe(true);

      await page.shown.chooseSetting('clockDomains', false);
      expect(isOn(await open())).toBe(false);
      await page.layout.save(rowsA, false, 0);
      expect(ws.files.get(FILE)).toBe(textOf('a'));
      expect(isOn(page)).toBe(false);
      expect(ws.state.has(STATE)).toBe(false);
    });

    it.each([
      // [the file on show, what the user chose since, the file loaded, then on]
      ['off without the key', on, undefined, textOf('b'), false],
      ['on with it', textOf('a'), undefined, on, true],
      ['on with it, also after the user has switched it off', textOf('a'), false, on, true],
      ['as the user has switched it on since', textOf('a'), true, textOf('b'), true],
      ['off when the file says so', textOf('a'), true, on.replace('true', 'false'), false],
    ])('is %s in a file that is loaded', async (_, own, chosen, text, expected) => {
      ws.files.set(FILE, own);
      ws.files.set(B, text);
      const page = await open();
      if (chosen !== undefined) {
        await page.shown.chooseSetting('clockDomains', chosen);
      }
      const before = isOn(page);
      pick(showOpenDialog, B);
      await page.layout.load();
      expect(isOn(page)).toBe(expected);
      page.layout.showLoad(0);
      expect(isOn(page)).toBe(before);
      page.layout.showLoad(1);
      expect(isOn(page)).toBe(expected);
      expect(isOn(await open())).toBe(expected);
    });
  });

  describe('the choices for the streams', () => {
    const FILE = '/ws/sim/run.wave.yml';
    const STATE = 'ipcraft.waveform.streams:sim/run.fst';
    const withStreams = (streams: string) => `version: 1\nrows: []\nstreams:\n${streams}`;
    const blockIn = (name: string) =>
      `  - { scope: tb.u_video, prefix: axis, format: ../f/a.pkt.yml#${name} }\n`;
    const audioClock = '  - { scope: tb.u_audio, prefix: axis, clock: tb.clk }\n';
    const refTo = (name: string) => ({ file: '/ws/f/a.pkt.yml', name });

    it('are saved with the files relative to the layout, which then has them', async () => {
      const { layout, choices } = await open();
      await choices.rememberFormat([video], refTo('block'));
      await choices.rememberClock(video, 'tb.clk');
      await choices.rememberFormat([audio], 'none');
      await choices.rememberFormat([{ scope: 'tb', prefix: 'p' }], {
        file: '/elsewhere/b.pkt.yml',
        name: 'x',
      });
      const before = choices.all();
      pick(showSaveDialog, FILE);
      await layout.save([], false, 0);
      expect(ws.files.get(FILE)).toBe(`version: 1
rows: []
streams:
  - scope: tb.u_video
    prefix: axis
    format: ../f/a.pkt.yml#block
    clock: tb.clk
  - scope: tb.u_audio
    prefix: axis
    format: none
  - scope: tb
    prefix: p
    format: ../../elsewhere/b.pkt.yml#x
`);
      expect(ws.state.get(STATE)).toEqual({});
      expect(choices.all()).toEqual(before);
      expect((await open()).choices.all()).toEqual(before);
    });

    it('come from the file at each opening, and are not copied', async () => {
      ws.files.set(FILE, withStreams(blockIn('old')));
      await open();
      expect(ws.state.size).toBe(0);
      ws.files.set(FILE, withStreams(blockIn('new')));
      const { layout, choices } = await open();
      expect(choices.formatOf(video)).toEqual(refTo('new'));
      await layout.save([], false, 0);
      expect(ws.files.get(FILE)).toContain('#new');
    });

    it('of the user go before those of the file until the next save', async () => {
      ws.files.set(FILE, withStreams(blockIn('old') + audioClock));
      await (await open()).choices.rememberFormat([video], 'none');
      const { layout, choices } = await open();
      expect(choices.formatOf(video)).toBe('none');
      expect(choices.clockOf(audio)).toBe('tb.clk');
      await layout.save([], false, 0);
      expect(ws.state.get(STATE)).toEqual({});
      ws.files.set(FILE, withStreams(blockIn('new')));
      expect((await open()).choices.formatOf(video)).toEqual(refTo('new'));
    });

    it('"Automatic" goes before a format of the file, and is saved', async () => {
      ws.files.set(FILE, withStreams(blockIn('old')));
      await (await open()).choices.rememberFormat([video], 'automatic');
      const { layout, choices } = await open();
      expect(choices.formatOf(video)).toBeUndefined();
      await layout.save(rowsA, false, 0);
      expect(ws.files.get(FILE)).toBe(textOf('a'));
      expect(choices.formatOf(video)).toBeUndefined();
      expect(ws.state.get(STATE)).toEqual({});
    });

    it('made while the file is written stay', async () => {
      const { layout, choices } = await open();
      await choices.rememberFormat([video], refTo('old'));
      await choices.rememberClock(video, 'tb.clk');
      pick(showSaveDialog, FILE);
      (vscode.workspace.fs.writeFile as jest.Mock).mockImplementationOnce(async () => {
        await choices.rememberFormat([video, audio], refTo('new'));
      });
      await layout.save([], false, 0);
      const { format } = { format: 'f/a.pkt.yml#new' };
      expect(ws.state.get(STATE)).toEqual({
        'tb.u_video|axis': { format },
        'tb.u_audio|axis': { format },
      });
      expect(choices.formatOf(video)).toEqual(refTo('new'));
      expect(choices.clockOf(video)).toBe('tb.clk');
    });

    it('stay in the state when saving fails', async () => {
      const { layout, choices } = await open();
      await choices.rememberClock(video, 'tb.clk');
      ws.locked.add(FILE);
      pick(showSaveDialog, FILE);
      await layout.save([], false, 0);
      expect(ws.state.get(STATE)).toEqual({ 'tb.u_video|axis': { clock: 'tb.clk' } });
    });

    it('of a loaded file go before what the user chose earlier', async () => {
      ws.files.set(FILE, withStreams(blockIn('old')));
      ws.files.set('/ws/sim/b.wave.yml', withStreams(blockIn('block') + audioClock));
      const { layout, choices } = await open();
      await choices.rememberFormat([video, audio], 'none');
      await choices.rememberClock(video, 'tb.kept');
      await choices.rememberClock(audio, 'tb.old');
      pick(showOpenDialog, '/ws/sim/b.wave.yml');
      await layout.load();
      expect(ws.state.get(STATE)).toEqual({
        'tb.u_video|axis': { clock: 'tb.kept' },
        'tb.u_audio|axis': { format: 'none' },
      });
      expect(choices.all()).toEqual([
        { ...video, format: refTo('block'), clock: 'tb.kept' },
        { ...audio, format: 'none', clock: 'tb.clk' },
      ]);
    });

    it('are only those of the user when the file is gone or broken', async () => {
      ws.files.set(FILE, withStreams(blockIn('old')));
      const { layout, choices } = await open();
      await choices.rememberClock(audio, 'tb.clk');
      const mine = [{ ...audio, format: undefined, clock: 'tb.clk' }];
      ws.files.set(FILE, 'broken');
      layout.onPageReady();
      layout.useForOpening(await layout.readForOpening());
      expect(choices.all()).toEqual(mine);
      ws.files.clear();
      expect((await open()).choices.all()).toEqual(mine);
    });

    it('can be read as older versions have stored them', async () => {
      ws.files.set(FILE, withStreams(blockIn('old') + audioClock));
      ws.state.set(STATE, { 'tb.u_video|axis': { clock: 'tb.x' }, 'tb.u_audio|axis': {} });
      expect((await open()).choices.all()).toEqual([
        { ...video, format: refTo('old'), clock: 'tb.x' },
        { ...audio, format: undefined, clock: 'tb.clk' },
      ]);
    });

    it('can be loaded for another waveform', async () => {
      ws.files.set('/ws/sim/b.wave.yml', withStreams(blockIn('block')));
      const { layout, choices } = await open('/ws/deep/down/other.fst');
      pick(showOpenDialog, '/ws/sim/b.wave.yml');
      await layout.load();
      expect(choices.formatOf(video)).toEqual(refTo('block'));
      expect((await open()).choices.all()).toEqual([]);
    });
  });
});
