// SPEC §3.1, §4.5 (brief item 7): "Refresh models" (OpenRouter mocked here), header badge, saved catalog.
// The JS-vs-Python transform parity test lives in test/unit/catalog-transform.test.mjs.
import { test, expect } from '@playwright/test';
import fs from 'node:fs';
import { openPage, catalog } from './support.mjs';

const SOURCE = 'https://openrouter.ai/api/v1/models';
const fixture = JSON.parse(fs.readFileSync('test/catalog_fixture.json', 'utf8'));

function withNewModel() {
  const copy = JSON.parse(JSON.stringify(fixture));
  const base = copy.data.find(entry => entry.id === 'minimax/minimax-m4');
  copy.data.push({ ...base, id: 'newlab/fresh-model-1', name: 'NewLab: Fresh Model 1' });
  return copy;
}

async function mockOpenRouter(page, data, status = 200) {
  const requests = [];
  await page.route(SOURCE, route => {
    requests.push(route.request().url());
    return route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(data) });
  });
  return requests;
}

test('the header badge names the bundled catalog date', async ({ page }, info) => {
  await openPage(page, info);
  const date = catalog().fetchedAt.slice(0, 10);
  await expect(page.locator('#catalog-badge')).toHaveText(`Offline · catalog ${date}`);
  await expect(page.locator('#refresh-models')).toHaveText('Refresh models from openrouter.ai');
});

test('refresh replaces the catalog, keeps bundled tokenizers, and is saved', async ({ page }, info) => {
  await openPage(page, info);
  const requests = await mockOpenRouter(page, fixture);
  await page.locator('#refresh-models').click();
  await expect(page.locator('#catalog-badge')).toHaveText('Catalog: refreshed today');
  await expect(page.locator('#refresh-status')).toContainText('Catalog refreshed');
  expect(requests).toEqual([SOURCE]);
  const ids = await page.evaluate(() => TS.catalog.models.map(model => model.id));
  expect(ids).toContain('openai/gpt-6.2-astra-pro');
  expect(ids).not.toContain('openrouter/auto');
  expect(ids.length).toBeLessThan(30);
  const qwen = await page.evaluate(() => TS.route('qwen/qwen4-35b-a3b'));
  expect(qwen).toMatchObject({ kind: 'exact', tokenizerId: 'qwen4' });

  await page.reload();
  await expect(page.locator('body')).toHaveAttribute('data-ready', 'true');
  await expect(page.locator('#catalog-badge')).toHaveText('Catalog: refreshed today');
  expect(await page.evaluate(() => TS.catalog.models.length)).toBe(ids.length);
});

test('an unknown id can be looked up with "Refresh models"', async ({ page }, info) => {
  await openPage(page, info);
  await mockOpenRouter(page, withNewModel());
  await page.locator('#model-search').fill('newlab/fresh-model-1');
  await page.locator('#model-search').press('Enter');
  await page.locator('#model-unknown .refresh-models').click();
  await expect(page.locator('#result-id')).toHaveText('newlab/fresh-model-1');
  await expect(page.locator('#model-unknown')).toBeHidden();
});

test('a failed refresh keeps the bundled catalog and says so', async ({ page }, info) => {
  await openPage(page, info);
  await mockOpenRouter(page, { error: 'down' }, 503);
  await page.locator('#refresh-models').click();
  await expect(page.locator('#refresh-status')).toContainText("Couldn't refresh");
  await expect(page.locator('#catalog-badge')).toHaveText(/^Offline · catalog /);
});
