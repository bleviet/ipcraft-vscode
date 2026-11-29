/* eslint-disable */
// Banking a register array from the Outline: the array row's context menu (right-click and the
// kebab button) sets, changes and removes its `REG.FIELD` selector, and the one document update
// that results writes the selector and repacks the registers after the array. A banked array shows
// a read-only marker on its row. Runs the real webview against a stand-in for the extension host.
import { test, expect, type Page } from '@playwright/test';
import path from 'path';
import jsyaml from 'js-yaml';

const harnessPath = `file://${path.resolve(__dirname, 'index.html')}`;

const yaml = `addressBlocks:
  - name: REGS
    baseAddress: 0x1000
    registers:
      - name: CH_SEL
        offset: 0x00
        fields:
          - name: INDEX
            bits: "[3:0]"
            access: read-write
      - name: PAD0
        offset: 0x04
      - name: PAD1
        offset: 0x08
      - name: PAD2
        offset: 0x0C
      - name: CH
        offset: 0x10
        count: 4
        stride: 16
        registers:
          - name: GAIN
            offset: 0
          - name: LEVEL
            offset: 4
      - name: STATUS
        offset: 0x50
`;

/** Stand-in for the extension host: serialized document and a log of the updates it receives. */
async function installFakeHost(page: Page, initial: string) {
  await page.evaluate((text) => {
    const host = { text, version: 1, log: [] as string[] };
    (window as any).__HOST__ = host;
    window.addEventListener('vscode-post-message', (ev: any) => {
      const msg = ev.detail;
      if (msg?.type !== 'update') return;
      host.log.push(`edit#${msg.editId}`);
      if (msg.baseDocVersion !== undefined && msg.baseDocVersion !== host.version) {
        window.dispatchEvent(
          new MessageEvent('message', {
            data: { type: 'update', text: host.text, docVersion: host.version, forceResync: true },
          })
        );
        return;
      }
      if (host.text === msg.text) return;
      host.text = msg.text;
      host.version += 1;
      window.dispatchEvent(
        new MessageEvent('message', {
          data: {
            type: 'update',
            text: host.text,
            docVersion: host.version,
            sourceEditId: msg.editId,
          },
        })
      );
    });
    window.dispatchEvent(
      new MessageEvent('message', { data: { type: 'update', text, docVersion: 1 } })
    );
  }, initial);
}

async function open(page: Page, text: string) {
  const readyPromise = page.waitForEvent('console', {
    predicate: (msg) => msg.text().includes('VSCODE_MESSAGE:') && msg.text().includes('"ready"'),
    timeout: 15000,
  });
  await page.goto(harnessPath);
  await page.waitForSelector('#root div');
  await readyPromise;
  await installFakeHost(page, text);
  await page.waitForSelector('#root main', { timeout: 15000 });
}

const docText = (page: Page) => page.evaluate(() => (window as any).__HOST__.text as string);
const updateCount = (page: Page) =>
  page.evaluate(() => (window as any).__HOST__.log.length as number);
// `sendUpdate` is debounced: wait for the edit to reach the host, then for a stray second one.
async function expectOneUpdateSince(page: Page, before: number) {
  await expect.poll(() => updateCount(page)).toBe(before + 1);
  await page.waitForTimeout(600);
  expect(await updateCount(page)).toBe(before + 1);
}
const registersOf = (text: string) =>
  (jsyaml.load(text) as any).addressBlocks[0].registers as Array<Record<string, any>>;

const ARRAY_ROW = '[data-outline-id="block-0-arrreg-4"]';
const instance = (page: Page, n: number) =>
  page.locator(`[data-outline-id="block-0-arrreg-4-el-${n}"]`);
const menuItem = (page: Page, name: string) => page.getByRole('button', { name });

test('setting a selector from the right-click menu writes it and repacks in one update', async ({
  page,
}) => {
  await open(page, yaml);

  // Address-indexed: the four instances are one stride apart, and the row shows no selector.
  await expect(instance(page, 0)).toContainText('@ 0x1010');
  await expect(instance(page, 3)).toContainText('@ 0x1040');
  await expect(page.getByTestId('array-selector-marker')).toHaveCount(0);
  const before = await updateCount(page);
  const selectedBefore = await page.locator('.tree-item.selected').getAttribute('data-outline-id');

  await page.locator(ARRAY_ROW).click({ button: 'right' });
  await expect(menuItem(page, 'Remove Selector')).toHaveCount(0);
  await menuItem(page, 'Set Selector...').click();
  await expect(menuItem(page, 'Set Selector...')).toHaveCount(0);
  await page.getByRole('button', { name: 'CH_SEL.INDEX' }).click();

  await expect(page.getByTestId('array-selector-marker')).toHaveText('\u21C4 CH_SEL.INDEX');
  await expectOneUpdateSince(page, before);
  const registers = registersOf(await docText(page));
  expect(registers.find((r) => r.name === 'CH')?.selector).toBe('CH_SEL.INDEX');
  // STATUS was at 0x50; the array now takes one 16-byte window (0x10..0x1F).
  expect(registers.find((r) => r.name === 'STATUS')?.offset).toBe(0x20);

  // Every instance answers at the one window, and the menu did not change the selection.
  await expect(instance(page, 0)).toContainText('@ 0x1010 (sel = 0)');
  await expect(instance(page, 3)).toContainText('@ 0x1010 (sel = 3)');
  await expect(page.locator('[data-outline-id="block-0-reg-5"]')).toContainText('@ 0x1020');
  await expect(page.locator('.tree-item.selected')).toHaveAttribute(
    'data-outline-id',
    selectedBefore as string
  );
});

test('the kebab menu picks a selector with the keyboard without moving the Outline selection', async ({
  page,
}) => {
  await open(page, yaml);
  await page.locator('[data-outline-id="block-0-reg-1"]').click();
  const selectedBefore = await page.locator('.tree-item.selected').getAttribute('data-outline-id');
  const before = await updateCount(page);

  const kebab = page.locator(ARRAY_ROW).getByRole('button', { name: 'More Actions...' });
  await page.locator(ARRAY_ROW).hover();
  await kebab.click();
  await menuItem(page, 'Set Selector...').click();
  await expect(page.getByRole('button', { name: 'CH_SEL.INDEX' })).toBeVisible();
  // Clicking the menu item left the focus on the page body; put it back inside the tree, where its
  // key handler would see the keys.
  await kebab.focus();
  // Down, j and k are the tree's navigation keys; while the picker is open only it may use them.
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('j');
  await page.keyboard.press('k');
  await page.keyboard.press('Enter');

  await expect(page.getByTestId('array-selector-marker')).toHaveText('\u21C4 CH_SEL.INDEX');
  await expectOneUpdateSince(page, before);
  expect(registersOf(await docText(page)).find((r) => r.name === 'STATUS')?.offset).toBe(0x20);
  await expect(page.locator('.tree-item.selected')).toHaveAttribute(
    'data-outline-id',
    selectedBefore as string
  );
});

test('Space on the focused kebab closes the picker instead of opening a menu over it', async ({
  page,
}) => {
  await open(page, yaml);
  const kebab = page.locator(ARRAY_ROW).getByRole('button', { name: 'More Actions...' });
  await page.locator(ARRAY_ROW).hover();
  await kebab.click();
  await menuItem(page, 'Set Selector...').click();
  await expect(page.getByRole('button', { name: 'CH_SEL.INDEX' })).toBeVisible();

  await kebab.focus();
  await page.keyboard.press('Space');

  await expect(page.getByRole('button', { name: 'CH_SEL.INDEX' })).toHaveCount(0);
  await expect(menuItem(page, 'Set Selector...')).toBeVisible();
  expect(await updateCount(page)).toBe(0);
});

test('Remove Selector makes the array address-indexed and moves the following register back', async ({
  page,
}) => {
  await open(page, yaml);
  await page.locator(ARRAY_ROW).click({ button: 'right' });
  await menuItem(page, 'Set Selector...').click();
  await page.getByRole('button', { name: 'CH_SEL.INDEX' }).click();
  await expect(page.getByTestId('array-selector-marker')).toBeVisible();
  await expectOneUpdateSince(page, 0);

  const before = await updateCount(page);
  await page.locator(ARRAY_ROW).click({ button: 'right' });
  await expect(menuItem(page, 'Set Selector...')).toHaveCount(0);
  await expect(menuItem(page, 'Change Selector...')).toBeVisible();
  await menuItem(page, 'Remove Selector').click();

  await expect(page.getByTestId('array-selector-marker')).toHaveCount(0);
  await expectOneUpdateSince(page, before);
  const text = await docText(page);
  expect(text).not.toContain('selector');
  expect(registersOf(text).find((r) => r.name === 'STATUS')?.offset).toBe(0x50);
  await expect(instance(page, 3)).toContainText('@ 0x1040');
});
