// SPEC §2.1 (brief item 9): no request to any non-local host on load or while typing; the two network
// buttons name their host before anything is sent.
import { test, expect } from '@playwright/test';
import { pageUrl, isLocal, selectModel, sample } from './support.mjs';

test('nothing touches the network on load, typing or picking models', async ({ page }, info) => {
  const outside = [];
  page.on('request', request => {
    if (!isLocal(request.url())) outside.push(request.url());
  });
  await page.context().route(url => !isLocal(url.href), route => route.abort());
  await page.goto(pageUrl(info));
  await expect(page.locator('body')).toHaveAttribute('data-ready', 'true');
  await page.locator('#input-text').pressSequentially('Typing a few words here.', { delay: 20 });
  await page.locator('#input-text').fill(sample('multilingual.txt'));
  await expect(page.locator('#token-view .tok').first()).toBeVisible();
  await selectModel(page, 'anthropic/claude-opus-5.5');
  await selectModel(page, 'amazon/ergo-1.0');
  await page.locator('#explainer summary').click();
  await page.locator('#theme-toggle').click();
  await expect(page.locator('#compare-table tbody .tokens').last()).not.toHaveText(/…/);
  expect(outside).toEqual([]);
});

test('each network button says where it goes', async ({ page }, info) => {
  await page.goto(pageUrl(info));
  await expect(page.locator('body')).toHaveAttribute('data-ready', 'true');
  await expect(page.locator('#refresh-models')).toContainText('openrouter.ai');
  await expect(page.locator('#refresh-status')).toContainText('openrouter.ai');
  await selectModel(page, 'amazon/ergo-1.0');
  await expect(page.locator('#get-exact')).toContainText('from huggingface.co');
  await expect(page.locator('#exact-offer')).toContainText('Your text is not sent');
});
