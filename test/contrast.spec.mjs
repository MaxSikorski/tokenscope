// SPEC §4.3: token chip text keeps WCAG AA contrast (4.5:1) on every tint,
// in both themes, at rest and hovered.
import { test, expect } from '@playwright/test';
import { openPage, typeText } from './support.mjs';

// Composite each chip's background over its ancestors' backgrounds, then measure text contrast.
function measure() {
  const parse = text => (text.match(/[\d.]+/g) || []).map(Number);
  const rgba = text => {
    const [r, g, b, a = 1] = parse(text);
    return { r, g, b, a: text.startsWith('rgba') || text.includes('/') ? a : 1 };
  };
  const over = (top, bottom) => ({ r: top.r * top.a + bottom.r * (1 - top.a),
    g: top.g * top.a + bottom.g * (1 - top.a), b: top.b * top.a + bottom.b * (1 - top.a), a: 1 });
  const luminance = color => {
    const channel = value => {
      const c = value / 255;
      return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
    };
    return 0.2126 * channel(color.r) + 0.7152 * channel(color.g) + 0.0722 * channel(color.b);
  };
  const background = node => {
    const layers = [];
    for (let el = node; el; el = el.parentElement) layers.push(rgba(getComputedStyle(el).backgroundColor));
    let color = rgba(getComputedStyle(document.documentElement).backgroundColor);
    if (color.a === 0) color = { r: 255, g: 255, b: 255, a: 1 };
    for (const layer of layers.reverse()) color = over(layer, color);
    return color;
  };
  const results = {};
  for (const chip of document.querySelectorAll('#token-view .tok')) {
    const name = [...chip.classList].find(item => /^tok-c\d+$/.test(item));
    if (results[name]) continue;
    const ratio = state => {
      chip.classList.toggle('is-hot', state === 'hot');
      const text = rgba(getComputedStyle(chip).color);
      const bg = background(chip);
      const [light, dark] = [luminance(text), luminance(bg)].sort((a, b) => b - a);
      return (light + 0.05) / (dark + 0.05);
    };
    results[name] = { rest: ratio('rest'), hot: ratio('hot') };
    chip.classList.remove('is-hot');
  }
  return results;
}

for (const theme of ['dark', 'light']) {
  test(`chip text contrast is at least 4.5:1 in ${theme} mode`, async ({ page }, info) => {
    await openPage(page, info, { theme });
    await expect(page.locator('html')).toHaveAttribute('data-theme', theme);
    await typeText(page, 'The quick brown fox jumps over the lazy dog again and again, twice.');
    await expect(page.locator('#token-view .tok').nth(11)).toBeVisible();
    await page.waitForTimeout(800);
    const results = await page.evaluate(measure);
    expect(Object.keys(results)).toHaveLength(11);
    for (const [name, ratio] of Object.entries(results)) {
      expect(ratio.rest, `${name} at rest`).toBeGreaterThanOrEqual(4.5);
      expect(ratio.hot, `${name} hovered`).toBeGreaterThanOrEqual(4.5);
    }
  });
}
