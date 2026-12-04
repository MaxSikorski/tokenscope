// SPEC §4.4 (brief item 5): compare table — default pins, user pins first and saved,
// sorting, shared counts.
import { test, expect } from '@playwright/test';
import { openPage, selectModel, typeText, resultCount, sample } from './support.mjs';
import { context } from './unit/helpers.mjs';

const rowIds = page => page.locator('#compare-table tbody tr')
  .evaluateAll(rows => rows.map(row => row.dataset.id));

// The default-pin rule written out independently of js/catalog.js.
function expectedDefaults() {
  const { TS } = context(['js/core.js', 'js/data.js', 'js/router.js', 'data/catalog.js',
    'data/generations.js', 'data/tokenizers.js']);
  // "mythos" models are verified-organization-only on OpenRouter, so they never become default pins.
  const models = TS.catalog.models.filter(model => !model.aliasOf && !model.id.includes('mythos'));
  const cutoff = Date.parse(TS.catalog.fetchedAt) / 1000 - 180 * 86400;
  const ids = [];
  for (const lab of ['anthropic', 'openai', 'google', 'x-ai']) {
    const recent = models.filter(model => model.lab === lab && model.created >= cutoff &&
      model.price.in != null);
    recent.sort((a, b) => b.price.in - a.price.in || b.created - a.created);
    if (recent[0]) ids.push(recent[0].id);
  }
  const labs = new Set();
  const open = models.filter(model => model.openWeight).sort((a, b) => b.created - a.created);
  for (const model of open) {
    if (labs.size === 4) break;
    if (labs.has(model.lab) || TS.route(model.id).kind !== 'exact') continue;
    labs.add(model.lab);
    ids.push(model.id);
  }
  return ids;
}

test('default pins: four flagships, then four exact open-weight models from different labs', async ({ page },
  info) => {
  await openPage(page, info);
  const defaults = expectedDefaults();
  expect(defaults).toHaveLength(8);
  expect(defaults[0]).toMatch(/^anthropic\//);
  expect(await rowIds(page)).toEqual(defaults);
  expect((await rowIds(page)).filter(id => id.includes('mythos'))).toEqual([]);
  await expect(page.locator('#compare-table tbody .default-pin')).toHaveCount(8);
});

test('rows show tokens with a badge, context % and cost', async ({ page }, info) => {
  await openPage(page, info);
  await typeText(page, sample('prose.txt'));
  await resultCount(page);
  const first = page.locator('#compare-table tbody tr').first();
  await expect(first.locator('.tokens')).toHaveText(/^~[\d,]+Est\.$/);
  await expect(first.locator('.context')).toHaveText(/%$/);
  await expect(first.locator('.cost')).toHaveText(/^<?\$/);
  await expect(page.locator('#compare-table tbody .tokens .badge.exact').first()).toBeVisible();
});

test('user pins come first and are saved in localStorage', async ({ page }, info) => {
  await openPage(page, info);
  await selectModel(page, 'moonshotai/kimi-k3');
  await page.locator('#pin-focus').click();
  await expect(page.locator('#pin-focus')).toHaveText('Pinned to compare ✓');
  expect((await rowIds(page))[0]).toBe('moonshotai/kimi-k3');
  const saved = await page.evaluate(() => JSON.parse(localStorage.getItem('ts.pins')));
  expect(saved).toEqual(['moonshotai/kimi-k3']);
  await page.reload();
  await expect(page.locator('body')).toHaveAttribute('data-ready', 'true');
  expect((await rowIds(page))[0]).toBe('moonshotai/kimi-k3');
  await page.locator('[data-unpin="moonshotai/kimi-k3"]').click();
  expect(await rowIds(page)).not.toContain('moonshotai/kimi-k3');
  expect(await page.evaluate(() => localStorage.getItem('ts.pins'))).toBe('[]');
});

test('columns sort both ways', async ({ page }, info) => {
  await openPage(page, info);
  await typeText(page, sample('code.txt'));
  await resultCount(page);
  await expect(page.locator('#compare-table tbody .tokens').first()).not.toHaveText(/…/);
  const header = page.locator('#compare-table th[data-key="cost"]');
  await header.locator('.sort').click();
  await expect(header).toHaveAttribute('aria-sort', 'ascending');
  const costs = async () => (await page.locator('#compare-table tbody .cost').allTextContents())
    .map(text => Number(text.replace(/[$<,]/g, '')));
  const up = await costs();
  expect(up).toEqual([...up].sort((a, b) => a - b));
  await header.locator('.sort').click();
  await expect(header).toHaveAttribute('aria-sort', 'descending');
  const down = await costs();
  expect(down).toEqual([...down].sort((a, b) => b - a));
});

test('one count per tokenizer is shared by the card and every row', async ({ page }, info) => {
  await openPage(page, info);
  await page.evaluate(() => {
    window.countCalls = [];
    const original = TS.engine.count;
    TS.engine.count = (id, text, options) => {
      if (options?.slot !== 'test') window.countCalls.push(id);
      return original(id, text, options);
    };
  });
  await typeText(page, sample('prose.txt'));
  await resultCount(page);
  await expect(page.locator('#compare-table tbody .tokens').last()).not.toHaveText(/…/);
  const calls = await page.evaluate(() => window.countCalls);
  const plan = await page.evaluate(() => TS.app.state.plan.tokenizers);
  expect(calls.length).toBe(new Set(calls).size);
  expect(new Set(calls)).toEqual(new Set(plan));
  expect(plan.length).toBeLessThan(await page.locator('#compare-table tbody tr').count());
});

test('clicking a row focuses that model', async ({ page }, info) => {
  await openPage(page, info);
  await page.locator('#compare-table tbody tr').first().locator('.row-name').click();
  const first = (await rowIds(page))[0];
  await expect(page.locator('#result-id')).toHaveText(first);
});

test('a row still counting shows — for its cost, not $0', async ({ page }, info) => {
  await openPage(page, info);
  await page.evaluate(() => {
    const original = TS.engine.count;
    TS.engine.count = (id, text, options) =>
      id === 'o200k' ? original(id, text, options) : new Promise(() => {});
  });
  await typeText(page, 'a few words to count');
  await expect(page.locator('#result-count .big')).toHaveText('5');
  const costs = page.locator('#compare-table tbody .cost');
  await expect(costs.first()).toHaveText('—');
  expect(new Set(await costs.allTextContents())).toEqual(new Set(['—']));
});
