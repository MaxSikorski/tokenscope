// SPEC §4.2 (brief item 2): searchable picker grouped by lab, newest first, badges, id jumps.
import { test, expect } from '@playwright/test';
import { openPage, selectModel, catalog } from './support.mjs';

test('search groups models by lab, newest first, each with a badge', async ({ page }, info) => {
  await openPage(page, info);
  await page.locator('#model-search').click();
  await expect(page.locator('#model-list')).toBeVisible();
  await page.locator('#model-search').fill('claude opus');
  const group = page.locator('#model-list [role=group]');
  await expect(group).toHaveCount(1);
  await expect(group.locator('.group-label')).toHaveText('Anthropic');
  const ids = await group.locator('.option-id').allTextContents();
  const created = Object.fromEntries(catalog().models.map(model => [model.id, model.created]));
  const dates = ids.map(id => created[id]);
  expect(ids.length).toBeGreaterThan(2);
  expect(dates).toEqual([...dates].sort((a, b) => b - a));
  await expect(group.locator('.badge').first()).toHaveText('Estimate');
  await page.locator('#model-search').fill('qwen4 35b');
  await expect(page.locator('#model-list .option').first().locator('.badge')).toHaveText('Exact');
});

test('clicking an option focuses that model', async ({ page }, info) => {
  await openPage(page, info);
  await page.locator('#model-search').click();
  await page.locator('#model-search').fill('deepseek v4.1 flash 1017');
  await page.locator('#model-list .option').first().click();
  await expect(page.locator('#result-id')).toHaveText('deepseek/deepseek-v4.1-flash-1017');
  await expect(page.locator('#result-badge')).toHaveText('Exact');
  await expect(page.locator('#model-list')).toBeHidden();
});

test('typing an OpenRouter id jumps to it, with :variant and ~alias', async ({ page }, info) => {
  await openPage(page, info);
  await selectModel(page, 'anthropic/claude-haiku-5.5');
  await expect(page.locator('#result-model')).toHaveText('Claude Haiku 5.5');
  await selectModel(page, 'anthropic/claude-haiku-5.5:batch');
  await expect(page.locator('#batch-toggle')).toBeChecked();
  await selectModel(page, '~x-ai/grok-latest');
  await expect(page.locator('#result-id')).toContainText('alias of x-ai/grok-4.7');
});

test('an unknown id offers "Refresh models"', async ({ page }, info) => {
  await openPage(page, info);
  await page.locator('#model-search').fill('newlab/brand-new-model');
  await page.locator('#model-search').press('Enter');
  await expect(page.locator('#model-unknown')).toBeVisible();
  await expect(page.locator('#model-unknown-text')).toContainText('newlab/brand-new-model');
  const button = page.locator('#model-unknown .refresh-models');
  await expect(button).toHaveText(/Refresh models from openrouter\.ai/);
});

test('arrow keys and Enter with no matches leave the focus model alone', async ({ page }, info) => {
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await openPage(page, info);
  const before = await page.locator('#result-id').textContent();
  await page.locator('#model-search').fill('zzzz no such model qqqq');
  await page.locator('#model-search').press('ArrowDown');
  await page.locator('#model-search').press('ArrowUp');
  await page.locator('#model-search').press('Enter');
  await expect(page.locator('#result-id')).toHaveText(before);
  expect(await page.evaluate(() => TS.app.state.focusId)).toBe(before);
  await page.locator('#input-text').fill('still counting');
  await expect(page.locator('#result-count .big')).toHaveText('2');
  expect(errors).toEqual([]);
});
