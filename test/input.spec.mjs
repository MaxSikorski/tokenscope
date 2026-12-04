// SPEC §4.1 (brief item 1): text box, drop zone, files, PDF, folders, Clear, counts, debounce.
import { test, expect } from '@playwright/test';
import { openPage, typeText, resultCount, dropFiles, makePdf, sample, expected } from './support.mjs';

test('typing shows characters, words and lines and counts exactly', async ({ page }, info) => {
  await openPage(page, info);
  await typeText(page, 'héllo wörld 🫠\nsecond line');
  await expect(page.locator('#stat-chars')).toHaveText('25');
  await expect(page.locator('#stat-words')).toHaveText('5');
  await expect(page.locator('#stat-lines')).toHaveText('2');
  await typeText(page, sample('prose.txt'));
  expect(await resultCount(page)).toBe(expected.o200k['prose.txt']);
  await expect(page.locator('#privacy-note')).toContainText('never leaves this browser');
});

test('counting is debounced 250 ms while typing', async ({ page }, info) => {
  // A fake clock makes the 250 ms deterministic, however slow the keystrokes arrive.
  await page.clock.install();
  await openPage(page, info);
  const passes = () => page.evaluate(() => TS.app.state.passes);
  await page.clock.pauseAt(await page.evaluate(() => Date.now() + 1000));
  const before = await passes();
  await page.locator('#input-text').pressSequentially('one two three');
  await page.clock.runFor(249);
  expect(await passes()).toBe(before);
  await page.clock.runFor(2);
  expect(await passes()).toBe(before + 1);
  await expect(page.locator('#result-count .big')).toHaveText('3');
  expect(await passes()).toBe(before + 1);
});

test('Clear empties the text, the files and the counts', async ({ page }, info) => {
  await openPage(page, info);
  await typeText(page, 'some text to clear');
  await expect(page.locator('#result-count .big')).not.toHaveText('0');
  await page.locator('#clear-input').click();
  await expect(page.locator('#input-text')).toHaveValue('');
  await expect(page.locator('#stat-chars')).toHaveText('0');
  await expect(page.locator('#result-count .big')).toHaveText('0');
});

test('dropped files get a per-file table; binary files are skipped', async ({ page }, info) => {
  await openPage(page, info);
  await dropFiles(page, [
    { name: 'prose.txt', content: sample('prose.txt') },
    { name: 'code.py', content: sample('code.txt') },
    { name: 'image.bin', content: Buffer.from([0x89, 0x50, 0x4e, 0x47, 0, 0, 1, 2]) },
    { name: 'latin1.txt', content: Buffer.from([0x63, 0x61, 0x66, 0xe9]) }
  ]);
  const rows = page.locator('#file-table tbody tr');
  await expect(rows).toHaveCount(4);
  await expect(page.locator('#file-panel')).toBeVisible();
  const total = expected.o200k['prose.txt'] + expected.o200k['code.txt'];
  expect(await resultCount(page)).toBe(total);
  await expect(rows.nth(0)).toContainText(String(expected.o200k['prose.txt']));
  await expect(rows.nth(1)).toContainText('code');
  await expect(rows.nth(2)).toContainText('skipped: binary');
  await expect(rows.nth(3)).toContainText('skipped: binary');
  await expect(page.locator('#file-table tfoot')).toContainText(total.toLocaleString('en-US'));
  await expect(page.locator('#file-table tfoot')).toContainText('2 counted, 2 skipped');
});

test('a folder is walked through webkitGetAsEntry', async ({ page }, info) => {
  await openPage(page, info);
  await page.evaluate(() => {
    const file = (name, text) => ({ isFile: true, isDirectory: false, name, fullPath: '/docs/' + name,
      file: done => done(new File([text], name)) });
    const folder = { isFile: false, isDirectory: true, name: 'docs', fullPath: '/docs',
      createReader: () => {
        let sent = false;
        return { readEntries: done => {
          done(sent ? [] : [file('a.md', 'alpha beta'), file('b.txt', 'gamma'), file('.hidden', 'x')]);
          sent = true;
        } };
      } };
    const event = new Event('drop', { bubbles: true, cancelable: true });
    Object.defineProperty(event, 'dataTransfer', { value: {
      items: [{ webkitGetAsEntry: () => folder }], files: [] } });
    document.getElementById('tool').dispatchEvent(event);
  });
  const rows = page.locator('#file-table tbody tr');
  await expect(rows).toHaveCount(2);
  await expect(rows.nth(0)).toContainText('docs/a.md');
  await expect(rows.nth(1)).toContainText('docs/b.txt');
  expect(await resultCount(page)).toBe(3);
});

test('PDF text is extracted; a PDF without a text layer says so', async ({ page }, info) => {
  await openPage(page, info);
  await dropFiles(page, [
    { name: 'hello.pdf', type: 'application/pdf', content: makePdf('Hello PDF world') },
    { name: 'scan.pdf', type: 'application/pdf', content: makePdf(null) }
  ]);
  const rows = page.locator('#file-table tbody tr');
  await expect(rows).toHaveCount(2);
  await expect(rows.nth(1)).toContainText('PDF has no text layer');
  expect(await resultCount(page)).toBe(3);
});

test('over 50 MB of text asks before counting', async ({ page }, info) => {
  await openPage(page, info);
  await page.evaluate(() => {
    const big = new File(['a'.repeat(51 * 1024 * 1024)], 'big.txt', { type: 'text/plain' });
    const transfer = new DataTransfer();
    transfer.items.add(big);
    const event = new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer: transfer });
    document.getElementById('tool').dispatchEvent(event);
  });
  await expect(page.locator('#big-confirm')).toBeVisible({ timeout: 60000 });
  await expect(page.locator('#big-confirm-text')).toContainText('51.0 MB of text');
  await page.locator('#big-cancel').click();
  await expect(page.locator('#big-confirm')).toBeHidden();
  await expect(page.locator('#input-status')).toHaveText('Nothing counted.');
  await expect(page.locator('#file-panel')).toBeHidden();
});

test('the file picker loads files too', async ({ page }, info) => {
  await openPage(page, info);
  await page.locator('#file-input').setInputFiles([
    { name: 'one.txt', mimeType: 'text/plain', buffer: Buffer.from('hello there') }
  ]);
  await expect(page.locator('#file-table tbody tr')).toHaveCount(1);
  expect(await resultCount(page)).toBe(2);
});

test('a drop with only skipped or empty files shows 0, not a pending count', async ({ page }, info) => {
  await openPage(page, info);
  await dropFiles(page, [
    { name: 'image.bin', content: Buffer.from([0x89, 0x50, 0, 0, 1]) },
    { name: 'empty.txt', content: '' }
  ]);
  const rows = page.locator('#file-table tbody tr');
  await expect(rows).toHaveCount(2);
  await expect(rows.nth(1).locator('td').nth(2)).toHaveText('0');
  await expect(page.locator('#file-table tfoot td').nth(2)).toHaveText('0');
  await expect(page.locator('#file-table')).not.toContainText('…');
});
