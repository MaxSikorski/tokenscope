import { test, expect } from '@playwright/test';
import { pathToFileURL } from 'node:url';
import path from 'node:path';
import fs from 'node:fs';
const expected = JSON.parse(fs.readFileSync('test/expected_counts.json', 'utf8'));
test('counts every sample in the worker', async ({ page }, info) => {
  const url = info.project.name === 'file' ? pathToFileURL(path.resolve('test/pages/engine.html')).href : `http://127.0.0.1:${process.env.TS_PORT || 8805}/test/pages/engine.html`;
  await page.goto(url);
  await expect(page).toHaveTitle('DONE', { timeout: 110000 });
  const actual = JSON.parse(await page.locator('#result').textContent());
  expect(actual).toEqual({ o200k: expected.o200k, 'deepseek-v4': expected['deepseek-v4'] });
});
