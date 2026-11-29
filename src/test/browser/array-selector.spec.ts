/* eslint-disable */
// Banking a register array from the Outline: the selector chip on an array row picks a
// `REG.FIELD`, and the one document update that results writes the selector and repacks the
// registers after the array. Runs the real webview against a stand-in for the extension host.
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

test('banking an array from the Outline chip writes the selector and repacks in one update', async ({
  page,
}) => {
  await open(page, yaml);

  // Address-indexed: the four instances are one stride apart.
  await expect(page.locator('[data-outline-id="block-0-arrreg-4-el-0"]')).toContainText('@ 0x1010');
  await expect(page.locator('[data-outline-id="block-0-arrreg-4-el-3"]')).toContainText('@ 0x1040');
  const chip = page.getByTestId('array-selector-chip');
  await expect(chip).toHaveText('+ sel');
  const before = await updateCount(page);
  const selectedBefore = await page.locator('.tree-item.selected').getAttribute('data-outline-id');

  await chip.click();
  await page.getByRole('button', { name: 'CH_SEL.INDEX' }).click();

  await expect(chip).toHaveText('sel: CH_SEL.INDEX');
  await expectOneUpdateSince(page, before);
  const registers = registersOf(await docText(page));
  expect(registers.find((r) => r.name === 'CH')?.selector).toBe('CH_SEL.INDEX');
  // STATUS was at 0x50; the array now takes one 16-byte window (0x10..0x1F).
  expect(registers.find((r) => r.name === 'STATUS')?.offset).toBe(0x20);

  // Every instance answers at the one window, and the chip click did not change the selection.
  await expect(page.locator('[data-outline-id="block-0-arrreg-4-el-0"]')).toContainText(
    '@ 0x1010 (sel = 0)'
  );
  await expect(page.locator('[data-outline-id="block-0-arrreg-4-el-3"]')).toContainText(
    '@ 0x1010 (sel = 3)'
  );
  await expect(page.locator('[data-outline-id="block-0-reg-5"]')).toContainText('@ 0x1020');
  await expect(page.locator('.tree-item.selected')).toHaveAttribute(
    'data-outline-id',
    selectedBefore as string
  );
});

test('clearing the selector removes the key and moves the following register back', async ({
  page,
}) => {
  await open(page, yaml);
  const chip = page.getByTestId('array-selector-chip');
  await chip.click();
  await page.getByRole('button', { name: 'CH_SEL.INDEX' }).click();
  await expect(chip).toHaveText('sel: CH_SEL.INDEX');
  await expectOneUpdateSince(page, 0);

  const before = await updateCount(page);
  await chip.click();
  await page.getByRole('button', { name: '-- none (address-indexed) --' }).click();

  await expect(chip).toHaveText('+ sel');
  await expectOneUpdateSince(page, before);
  const text = await docText(page);
  expect(text).not.toContain('selector');
  expect(registersOf(text).find((r) => r.name === 'STATUS')?.offset).toBe(0x50);
});

test('the picker takes keyboard input without moving the Outline selection', async ({ page }) => {
  await open(page, yaml);
  const row = page.locator('[data-outline-id="block-0-reg-1"]');
  await row.click();
  const selectedBefore = await page.locator('.tree-item.selected').getAttribute('data-outline-id');
  const before = await updateCount(page);

  const chip = page.getByTestId('array-selector-chip');
  await chip.focus();
  await page.keyboard.press('Enter');
  await expect(page.getByRole('button', { name: '-- none (address-indexed) --' })).toBeVisible();
  // Down and j/k are the tree's navigation keys; while the picker is open only it may use them.
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Enter');

  await expect(chip).toHaveText('sel: CH_SEL.INDEX');
  await expectOneUpdateSince(page, before);
  expect(registersOf(await docText(page)).find((r) => r.name === 'STATUS')?.offset).toBe(0x20);
  await expect(page.locator('.tree-item.selected')).toHaveAttribute(
    'data-outline-id',
    selectedBefore as string
  );
});
