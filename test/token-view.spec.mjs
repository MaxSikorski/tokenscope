// SPEC §4.3 (brief item 4): token chips for exact routes, colors, hover, first 20,000 then "Show all".
import { test, expect } from '@playwright/test';
import { openPage, selectModel, typeText, resultCount, sample, expected } from './support.mjs';

const chips = '#token-view .tok';

test('exact routes show one chip per token, on by default', async ({ page }, info) => {
  await openPage(page, info);
  await expect(page.locator('#token-toggle')).toBeChecked();
  await typeText(page, sample('prose.txt'));
  await expect(page.locator(chips)).toHaveCount(expected.o200k['prose.txt']);
});

test('whitespace shows as · and a newline as ↵ followed by a line break', async ({ page }, info) => {
  await openPage(page, info);
  await typeText(page, 'one two\nthree');
  await expect(page.locator(chips).first()).toHaveText('one');
  const shown = await page.locator(chips).allTextContents();
  expect(shown.join('')).toBe('one·two↵three');
  const breakFollows = await page.evaluate(() => {
    const all = [...document.querySelectorAll('#token-view .tok')];
    const chip = all.find(node => node.textContent.includes('↵'));
    return chip.nextSibling.nodeName;
  });
  expect(breakFollows).toBe('BR');
});

test('adjacent tokens never share a color', async ({ page }, info) => {
  await openPage(page, info);
  await typeText(page, sample('code.txt'));
  await expect(page.locator(chips)).toHaveCount(expected.o200k['code.txt']);
  const colors = await page.locator(chips).evaluateAll(nodes =>
    nodes.map(node => [...node.classList].find(name => /^tok-c\d+$/.test(name))));
  expect(new Set(colors).size).toBe(11);
  for (let index = 1; index < colors.length; index++) expect(colors[index]).not.toBe(colors[index - 1]);
});

test('hover brightens, glows, grows and shows the token id and index', async ({ page }, info) => {
  await openPage(page, info);
  await typeText(page, 'Hello there, friend');
  const chip = page.locator(chips).nth(1);
  await expect(chip).toHaveText('·there');
  await chip.hover();
  await expect(chip).toHaveClass(/is-hot/);
  await expect(page.locator('#token-tip')).toBeVisible();
  const id = await page.evaluate(() => TS.engine.count('o200k', 'Hello there, friend',
    { slot: 'test', wantTokens: true }).then(result => result.tokens[1].id));
  await expect(page.locator('#token-tip')).toHaveText(`ID ${id} · token #2`);
  const style = await chip.evaluate(node => getComputedStyle(node).boxShadow);
  expect(style).not.toBe('none');
  await expect.poll(() => chip.evaluate(node => new DOMMatrix(getComputedStyle(node).transform).a))
    .toBeCloseTo(1.04, 2);
});

test('over 20,000 tokens shows the first 20,000 and offers "Show all"', async ({ page }, info) => {
  await openPage(page, info);
  await typeText(page, Array(25000).fill('hello').join(' '));
  expect(await resultCount(page)).toBe(25000);
  await expect(page.locator(chips)).toHaveCount(20000);
  await expect(page.locator('#token-more-text')).toHaveText('Showing the first 20,000 of 25,000 tokens.');
  await page.locator('#token-show-all').click();
  await expect(page.locator(chips)).toHaveCount(25000);
  await expect(page.locator('#token-more')).toBeHidden();
});

test('estimates show a one-line reason instead of chips', async ({ page }, info) => {
  await openPage(page, info);
  await selectModel(page, 'anthropic/claude-opus-5.5');
  await typeText(page, sample('prose.txt'));
  await resultCount(page);
  await expect(page.locator(chips)).toHaveCount(0);
  await expect(page.locator('#token-note')).toContainText('estimate');
});

test('the toggle turns the token view off', async ({ page }, info) => {
  await openPage(page, info);
  await typeText(page, 'some words here');
  await expect(page.locator(chips)).toHaveCount(3);
  await page.locator('#token-toggle').uncheck();
  await expect(page.locator(chips)).toHaveCount(0);
  await expect(page.locator('#token-note')).toHaveText('Token view is off.');
});
