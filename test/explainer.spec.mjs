// SPEC §4.5 (brief item 8): "How the counts work" collapsed by default; footer links; privacy note.
import { test, expect } from '@playwright/test';
import { openPage, calibrationData } from './support.mjs';

test('"How the counts work" is collapsed and opens to short paragraphs', async ({ page }, info) => {
  await openPage(page, info, { calibration: false });
  const details = page.locator('#explainer');
  await expect(details).not.toHaveAttribute('open', '');
  await expect(details.locator('.explainer-body')).toBeHidden();
  await details.locator('summary').click();
  await expect(details.locator('.explainer-body')).toBeVisible();
  const body = details.locator('.explainer-body');
  await expect(body).toContainText('Exact or estimate');
  await expect(body).toContainText('Calibration');
  await expect(body).toContainText('1.10');
  await expect(body).toContainText('never leaves this browser');
  await expect(page.locator('#explainer-calibration')).toContainText('not calibrated yet');
});

test('the footer links to the repo, the offline zip and the license', async ({ page }, info) => {
  await openPage(page, info);
  const footer = page.locator('footer.footer');
  await expect(footer.getByRole('link', { name: 'Source on GitHub' }))
    .toHaveAttribute('href', 'https://github.com/MaxSikorski/tokenscope');
  await expect(footer.getByRole('link', { name: 'Offline copy (zip)' }))
    .toHaveAttribute('href', 'https://github.com/MaxSikorski/tokenscope/releases/latest');
  await expect(footer.getByRole('link', { name: 'MIT license' })).toHaveAttribute('href', 'LICENSE');
});

test('the privacy promise sits next to the input', async ({ page }, info) => {
  await openPage(page, info);
  const note = page.locator('#input-card #privacy-note');
  await expect(note).toContainText('Your text never leaves this browser');
});

test('with calibration data the explainer names the run date', async ({ page }, info) => {
  await openPage(page, info);
  const runAt = calibrationData().runAt.slice(0, 10);
  await expect(page.locator('#explainer-calibration')).toHaveText(`Calibration last ran on ${runAt}.`);
});
