// SPEC §3.2 (brief item 6): "Get exact count" downloads from Hugging Face (mocked here), checks the pin,
// keeps the file in IndexedDB, and later visits count exact offline.
import { test, expect } from '@playwright/test';
import crypto from 'node:crypto';
import fs from 'node:fs';
import vm from 'node:vm';
import { openPage, selectModel, typeText, resultCount, sample, expected } from './support.mjs';

const MODEL = 'amazon/ergo-1.0';
const tokenizerJson = (() => {
  const sandbox = {};
  sandbox.self = sandbox;
  vm.createContext(sandbox);
  vm.runInContext(fs.readFileSync('tokenizers/deepseek-v4.js', 'utf8'), sandbox);
  return Buffer.from(sandbox.TS.tokData['deepseek-v4'].json, 'utf8');
})();
const sha256 = crypto.createHash('sha256').update(tokenizerJson).digest('hex');
const gitBlob = crypto.createHash('sha1').update(`blob ${tokenizerJson.length}\0`).update(tokenizerJson)
  .digest('hex');

// Stand-in for a refreshed catalog whose Ergo entry points at the fixture file.
async function seedCatalog(page, tok) {
  await page.evaluate(async ({ id, tok }) => {
    const copy = JSON.parse(JSON.stringify(TS.catalog));
    copy.fetchedAt = new Date().toISOString();
    copy.refreshed = true;
    copy.models.find(model => model.id === id).tok = tok;
    await TS.idb.put('catalog', 'current', copy);
  }, { id: MODEL, tok });
  await page.reload();
  await expect(page.locator('body')).toHaveAttribute('data-ready', 'true');
}

async function mockHub(page, body) {
  const requests = [];
  await page.route('https://huggingface.co/**', route => {
    requests.push(route.request().url());
    return route.fulfill({ status: 200, contentType: 'application/json', body });
  });
  return requests;
}

const megabytes = (tokenizerJson.length / 1024 / 1024).toFixed(1);
const tok = (fields) => ({ file: 'tokenizer.json', bytes: tokenizerJson.length, revision: 'rev123',
  blob: 'unused', sha256: null, ...fields });

test('downloads, checks SHA-256, caches, and counts exact — offline on the next visit', async ({ page },
  info) => {
  await openPage(page, info);
  await seedCatalog(page, tok({ blob: 'pointer-blob', sha256 }));
  const requests = await mockHub(page, tokenizerJson);
  await selectModel(page, MODEL);
  await expect(page.locator('#result-badge')).toHaveText('Estimate');
  const button = page.locator('#get-exact');
  const label = `Get exact count — download ${megabytes} MB tokenizer from huggingface.co`;
  await expect(button).toHaveText(label);
  await typeText(page, sample('prose.txt'));
  await resultCount(page);
  await button.click();
  await expect(page.locator('#result-badge')).toHaveText('Exact');
  expect(await resultCount(page)).toBe(expected['deepseek-v4']['prose.txt']);
  await expect(page.locator('#token-view .tok')).toHaveCount(expected['deepseek-v4']['prose.txt']);
  expect(requests).toEqual(['https://huggingface.co/Amazon-FMR/Ergo/resolve/rev123/tokenizer.json']);
  expect(await page.evaluate(() => TS.idb.keys('tokenizers'))).toEqual(['pointer-blob']);

  await page.unroute('https://huggingface.co/**');
  const later = await mockHub(page, 'should not be fetched');
  await page.reload();
  await expect(page.locator('body')).toHaveAttribute('data-ready', 'true');
  await selectModel(page, MODEL);
  await expect(page.locator('#result-badge')).toHaveText('Exact');
  await typeText(page, sample('prose.txt'));
  expect(await resultCount(page)).toBe(expected['deepseek-v4']['prose.txt']);
  expect(later).toEqual([]);
});

test('without a SHA-256 the git blob SHA-1 is checked', async ({ page }, info) => {
  await openPage(page, info);
  await seedCatalog(page, tok({ blob: gitBlob }));
  await mockHub(page, tokenizerJson);
  await selectModel(page, MODEL);
  await page.locator('#get-exact').click();
  await expect(page.locator('#result-badge')).toHaveText('Exact');
  expect(await page.evaluate(() => TS.idb.keys('tokenizers'))).toEqual([gitBlob]);
});

test('a file that does not match its pin is refused and not stored', async ({ page }, info) => {
  await openPage(page, info);
  await seedCatalog(page, tok({ blob: 'x', sha256 }));
  await mockHub(page, Buffer.concat([tokenizerJson, Buffer.from(' ')]));
  await selectModel(page, MODEL);
  await page.locator('#get-exact').click();
  await expect(page.locator('#exact-error')).toContainText("didn't match its pinned hash");
  await expect(page.locator('#result-badge')).toHaveText('Estimate');
  expect(await page.evaluate(() => TS.idb.keys('tokenizers'))).toEqual([]);
});

test('tiktoken.model tokenizers say they cannot be read in the browser yet', async ({ page }, info) => {
  await openPage(page, info);
  await selectModel(page, 'moonshotai/kimi-k3');
  await expect(page.locator('#exact-offer')).toContainText("can't be read in the browser yet");
  await expect(page.locator('#get-exact')).toHaveCount(0);
});

test('download progress stays with its model when the focus changes', async ({ page }, info) => {
  await openPage(page, info);
  await seedCatalog(page, tok({ blob: 'pointer-blob', sha256 }));
  let release;
  const gate = new Promise(resolve => { release = resolve; });
  await page.route('https://huggingface.co/**', async route => {
    await gate;
    await route.fulfill({ status: 200, contentType: 'application/json', body: tokenizerJson });
  });
  await selectModel(page, MODEL);
  await page.locator('#get-exact').click();
  await expect(page.locator('#exact-progress')).toContainText('huggingface.co');
  await selectModel(page, 'aion-labs/aion-rp-llama-3.1-8b');
  await expect(page.locator('#get-exact')).toBeVisible();
  await expect(page.locator('#exact-progress')).toHaveCount(0);
  await selectModel(page, MODEL);
  await expect(page.locator('#exact-progress')).toBeVisible();
  release();
  await expect(page.locator('#result-badge')).toHaveText('Exact');
});
