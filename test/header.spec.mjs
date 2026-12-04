// Guide §4.1/§6 and SPEC §4 layout: theme toggle, logo refresh, tool area widths.
import { test, expect } from '@playwright/test';
import { openPage } from './support.mjs';

test('the theme toggle flips data-theme on <html> and saves "theme"', async ({ page }, info) => {
  await openPage(page, info, { theme: 'dark' });
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
  await page.locator('#theme-toggle').click();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
  expect(await page.evaluate(() => localStorage.getItem('theme'))).toBe('light');
  await expect(page.locator('body')).not.toHaveAttribute('data-theme', /.*/);
  await page.reload();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
});

test('the logo reloads the page', async ({ page }, info) => {
  await openPage(page, info);
  await page.evaluate(() => { window.beforeReload = true; });
  await page.locator('#logo-refresh').click();
  await expect(page.locator('body')).toHaveAttribute('data-ready', 'true');
  expect(await page.evaluate(() => window.beforeReload)).toBeUndefined();
});

test('the tool area is at most 1100px wide on desktop and stacks on a phone', async ({ page }, info) => {
  await page.setViewportSize({ width: 1400, height: 900 });
  await openPage(page, info);
  const tool = await page.locator('#tool').boundingBox();
  expect(tool.width).toBeLessThanOrEqual(1100);
  const input = await page.locator('#input-card').boundingBox();
  const results = await page.locator('#results-card').boundingBox();
  expect(results.x).toBeGreaterThan(input.x + input.width - 1);
  await page.setViewportSize({ width: 375, height: 812 });
  const narrowInput = await page.locator('#input-card').boundingBox();
  const narrowResults = await page.locator('#results-card').boundingBox();
  expect(narrowResults.y).toBeGreaterThan(narrowInput.y + narrowInput.height - 1);
  const intro = await page.locator('.intro').boundingBox();
  await page.setViewportSize({ width: 1400, height: 900 });
  expect((await page.locator('.intro').boundingBox()).width).toBeLessThanOrEqual(600);
  expect(intro.width).toBeLessThanOrEqual(375);
});

test('blocked storage does not stop the page', async ({ page }, info) => {
  await page.addInitScript(() => {
    Object.defineProperty(window, 'localStorage', { get() {
      throw new DOMException('Storage is blocked', 'SecurityError');
    } });
  });
  await openPage(page, info);
  await page.locator('#input-text').fill('hello world');
  await expect(page.locator('#result-count .big')).toHaveText('2');
  const before = await page.locator('html').getAttribute('data-theme');
  await page.locator('#theme-toggle').click();
  await expect(page.locator('html')).not.toHaveAttribute('data-theme', before);
  await page.locator('#pin-focus').click();
  await expect(page.locator('#result-count .big')).toHaveText('2');
});
