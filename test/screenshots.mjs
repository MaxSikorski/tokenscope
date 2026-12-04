// Looks at the page: full-page screenshots in dark and light, desktop (1280×900) and phone (375×812),
// with a sample pasted and an exact model selected. Run: node test/screenshots.mjs
// Output: test/screenshots/ (git-ignored). Uses Playwright's own Chromium over file://.
import { chromium } from '@playwright/test';
import { pathToFileURL } from 'node:url';
import path from 'node:path';
import fs from 'node:fs';

const OUT = 'test/screenshots';
const MODEL = 'qwen/qwen4-35b-a3b';
const SIZES = { desktop: { width: 1280, height: 900 }, phone: { width: 375, height: 812 } };
const text = fs.readFileSync('data/samples/prose.txt', 'utf8').split('\n\n')[0] + '\n\n' +
  fs.readFileSync('data/samples/code.txt', 'utf8').split('\n\n')[0];

async function revealAll(page) {
  const height = await page.evaluate(() => document.body.scrollHeight);
  for (let y = 0; y < height; y += 300) {
    await page.mouse.wheel(0, 300);
    await page.waitForTimeout(80);
  }
  await page.waitForTimeout(1200);
  await page.evaluate(() => window.scrollTo(0, 0));
  await page.waitForTimeout(400);
}

async function shoot(browser, theme, size) {
  const page = await browser.newPage({ viewport: SIZES[size], colorScheme: theme });
  await page.goto(pathToFileURL(path.resolve('index.html')).href);
  await page.waitForFunction(() => document.body.dataset.ready === 'true');
  await page.fill('#model-search', MODEL);
  await page.press('#model-search', 'Enter');
  await page.fill('#input-text', text);
  await page.waitForFunction(() => document.querySelectorAll('#token-view .tok').length > 10);
  await page.waitForFunction(() => !document.querySelector('#compare-table tbody').textContent.includes('…'));
  await revealAll(page);
  const file = path.join(OUT, `${size}-${theme}.png`);
  await page.screenshot({ path: file, fullPage: true });
  await page.close();
  return file;
}

fs.mkdirSync(OUT, { recursive: true });
const browser = await chromium.launch();
try {
  for (const theme of ['dark', 'light']) {
    for (const size of Object.keys(SIZES)) console.log(await shoot(browser, theme, size));
  }
} finally {
  await browser.close();
}
