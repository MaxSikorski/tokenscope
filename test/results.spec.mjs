// SPEC §4.2 (brief item 3): results card — count format, context gauge, cost, tiers, time windows.
import { test, expect } from '@playwright/test';
import { openPage, selectModel, typeText, resultCount, sample, expected, catalog } from './support.mjs';

const models = Object.fromEntries(catalog().models.map(model => [model.id, model]));

function words(count) {
  return Array(count).fill('hello').join(' ');
}

function dollars(text) {
  return Number(text.replace(/[$,<]/g, ''));
}

function near(actual, wanted) {
  expect(Math.abs(actual - wanted) / wanted).toBeLessThan(0.05);
}

async function cost(page) {
  await expect(page.locator('#result-detail')).not.toHaveText(/Counting|Loading/);
  return dollars(await page.locator('#cost-total').textContent());
}

test('an estimate reads "~N tokens · est. +10%" with raw count, category and calibration', async ({ page },
  info) => {
  await openPage(page, info);
  await selectModel(page, 'anthropic/claude-haiku-5.5');
  await expect(page.locator('#result-badge')).toHaveText('Estimate');
  await typeText(page, sample('code.txt'));
  const raw = expected.o200k['code.txt'];
  const padded = await page.evaluate(value => TS.sigRoundUp(value * 1.1), raw);
  expect(await resultCount(page)).toBe(padded);
  const shown = padded.toLocaleString('en-US');
  await expect(page.locator('#result-count')).toHaveText(`~${shown} tokens · est. +10%`);
  const detail = page.locator('#result-detail');
  await expect(detail).toContainText(`Raw o200k count ${raw}`);
  await expect(detail).toContainText('counted as code');
  await expect(detail).toContainText('not calibrated yet');
});

test('an exact count is never padded and names its tokenizer', async ({ page }, info) => {
  await openPage(page, info);
  await selectModel(page, 'deepseek/deepseek-v4.1-flash-1017');
  await typeText(page, sample('prose.txt'));
  expect(await resultCount(page)).toBe(expected['deepseek-v4']['prose.txt']);
  await expect(page.locator('#result-count')).toHaveText(/^\d[\d,]* tokens$/);
  await expect(page.locator('#result-detail')).toContainText('DeepSeek V4.1 tokenizer');
});

test('the context gauge warns at 80% and at 100%', async ({ page }, info) => {
  await openPage(page, info);
  await selectModel(page, 'openai/gpt-4');
  await typeText(page, words(1000));
  await resultCount(page);
  await expect(page.locator('#gauge')).not.toHaveClass(/warn|over/);
  await typeText(page, words(6000));
  await expect(page.locator('#gauge')).toHaveClass(/warn/);
  await expect(page.locator('#gauge-label')).toContainText('Close to the limit');
  await typeText(page, words(8000));
  await expect(page.locator('#gauge')).toHaveClass(/over/);
  await expect(page.locator('#gauge-label')).toContainText("Doesn't fit");
});

test('cost follows output, cached share and runs', async ({ page }, info) => {
  await openPage(page, info);
  const id = 'openai/gpt-5.6-cyber';
  const price = models[id].price;
  await selectModel(page, id);
  await expect(page.locator('#batch-row')).toBeHidden();
  await typeText(page, words(1000));
  expect(await resultCount(page)).toBe(1000);
  near(await cost(page), 1000 * price.in);
  await page.locator('.quick[data-value="4000"]').click();
  near(await cost(page), 1000 * price.in + 4000 * price.out);
  await page.locator('#cached-share').fill('50');
  near(await cost(page), 1000 * (price.in + price.cacheRead) / 2 + 4000 * price.out);
  await page.locator('#runs').fill('3');
  near(await cost(page), 3 * (1000 * (price.in + price.cacheRead) / 2 + 4000 * price.out));
  await expect(page.locator('#cost-caption')).toHaveText('for 3 runs');
});

test('the Batch toggle appears where a :batch variant exists and uses its price', async ({ page }, info) => {
  await openPage(page, info);
  const id = 'anthropic/claude-haiku-5.5';
  const model = models[id];
  await selectModel(page, id);
  await typeText(page, words(1000));
  const tokens = await resultCount(page);
  await expect(page.locator('#batch-row')).toBeVisible();
  near(await cost(page), tokens * model.price.in);
  await page.locator('#batch-toggle').check();
  near(await cost(page), tokens * model.variants.batch.in);
});

test('long-prompt tiers are named, and a near threshold warns', async ({ page }, info) => {
  await openPage(page, info);
  await selectModel(page, 'qwen/qwen3.7-flash');
  await typeText(page, words(26300));
  await resultCount(page);
  await expect(page.locator('#threshold-note')).toContainText('Close to the 32k-token price step');
  await expect(page.locator('#tier-note')).toBeHidden();
  await typeText(page, words(30000));
  await expect(page.locator('#tier-note')).toContainText('Long-prompt price: over 32k tokens, $0.10/M input');
  await expect(page.locator('#threshold-note')).toBeHidden();
});

test('time-of-day prices show the current window and the next one', async ({ page }, info) => {
  await page.clock.setFixedTime(new Date('2026-12-04T12:00:00Z'));
  await openPage(page, info);
  await selectModel(page, 'minimax/minimax-m3.1-flash');
  await expect(page.locator('#window-note')).toHaveText(
    'Price changes by time of day. Now $0.15/M input until 15:00 UTC; $0.075/M from 15:00 UTC.');
});
