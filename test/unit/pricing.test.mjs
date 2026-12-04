import { test } from 'node:test';
import assert from 'node:assert/strict';
import { context } from './helpers.mjs';
const { TS } = context(['js/core.js', 'js/data.js', 'js/router.js', 'js/pricing.js']);
TS.catalog = { models: [] };
const model = { price: { in: 1e-7, out: 2e-7, cacheRead: 2.5e-8, overrides: [
  { minPrompt: 200000, in: 9e-7 }, { minPrompt: 100000, in: 5e-7, out: null, cacheRead: null }
] } };
for (const [input, rate, tier] of [[50000, 1e-7, null], [99949, 1e-7, null],
  [99980, 5e-7, 100000], [150000, 5e-7, 100000], [250000, 9e-7, 200000]]) {
  test(`tier ${input}`, () => {
    const result = TS.price({ model, inputTokens: input });
    assert.equal(result.input, input * rate, 'input cost');
    assert.equal(result.tier?.minPrompt ?? null, tier, 'tier threshold');
  });
}
test('partial windows, cache, output, and next prices', () => {
  const offer = { price: { in: 1e-7, out: 2e-7, cacheRead: 2.5e-8, overrides: [
    { utcStart: 1500, utcEnd: 100, in: 2e-7, out: null },
    { utcStart: 100, utcEnd: 1500, in: 1e-7, cacheRead: null },
    { minPrompt: 100000, in: 5e-7, out: null, cacheRead: null }
  ] } };
  for (const [time, rate, next] of [['14:59', 1e-7, 1500], ['15:00', 2e-7, 100],
    ['00:59', 2e-7, 100], ['01:00', 1e-7, 1500]]) {
    const quote = TS.price({ model: offer, inputTokens: 50000, outputTokens: 100,
      cachedShare: 0.5, now: new Date('2026-01-01T' + time + ':00Z') });
    assert.equal(quote.input, 50000 * (rate * 0.5 + 2.5e-8 * 0.5), `${time} input`);
    assert.equal(quote.output, 100 * 2e-7, `${time} output`);
    assert.equal(quote.nextWindow.utcStart, next, `${time} next start`);
    assert.equal(quote.nextWindow.out, 2e-7, `${time} next output`);
  }
});
test('unknown and zero prices, variants and runs', () => {
  const quote = TS.price({ model, variant: { in: 1, out: 0, cacheRead: 0 },
    inputTokens: 10, cachedShare: 1, runs: 1000 });
  assert.equal(quote.total, 0, 'zero cache and output');
  assert.equal(quote.perRun, 0, 'per run');
  const missing = TS.price({ model: { price: { in: null, out: 1 } }, inputTokens: 1 });
  assert.equal(missing.input, null, 'unknown input');
  assert.equal(missing.output, 0, 'known output');
  assert.equal(missing.total, null, 'unknown total');
});

test('generation median overhead crosses the threshold on an exact route', () => {
  const target = { id: 'lab/new', family: 'family', tok: { blob: 'stored' }, price: model.price };
  TS.catalog = { models: [target] };
  TS.tokenizers = [{ id: 'tokenizer', sourceBlob: 'stored' }];
  TS.generations = [{ family: 'family', id: 'generation', newest: true, match: [] }];
  TS.calibration = { models: { a: { overhead: 100 }, b: { overhead: 150 } },
    generations: { generation: { models: ['a', 'b'] } } };
  const quote = TS.price({ model: target, inputTokens: 99900 });
  assert.equal(quote.tier.minPrompt, 100000, 'median reaches tier');
  assert.equal(quote.input, 99900 * 5e-7, 'tier input price');
});

test('cache shares, missing rates, and run totals', () => {
  for (const [share, expected] of [[0, 10], [0.5, 6], [1, 2]]) {
    const quote = TS.price({ model: { price: { in: 1, out: 3, cacheRead: 0.2 } },
      inputTokens: 10, outputTokens: 2, cachedShare: share, runs: 1000 });
    assert.equal(quote.input, expected * 1000);
    assert.equal(quote.output, 6000);
    assert.equal(quote.perRun, expected + 6);
    assert.equal(quote.total, (expected + 6) * 1000);
  }
  for (const [rate, expected] of [[null, 10], [0, 0]]) {
    const quote = TS.price({ model: { price: { in: 1, out: 1, cacheRead: rate } },
      inputTokens: 10, cachedShare: 1 });
    assert.equal(quote.input, expected);
  }
  const noOutput = TS.price({ model: { price: { in: 1, out: null } }, inputTokens: 2, outputTokens: 3 });
  assert.equal(noOutput.input, 2);
  assert.equal(noOutput.output, null);
  assert.equal(noOutput.total, null);
  assert.equal(noOutput.perRun, null);
});

test('window and tier null fields inherit together and next window resolves rates', () => {
  const offer = { price: { in: 1, out: 2, cacheRead: 0.25, cacheWrite: 0.5, overrides: [
    { utcStart: 1500, utcEnd: 100, in: 2, out: null, cacheRead: null, cacheWrite: null },
    { utcStart: 100, utcEnd: 1500, in: 3, out: null, cacheRead: null, cacheWrite: null },
    { minPrompt: 100000, in: null, out: null, cacheRead: null, cacheWrite: null }
  ] } };
  const quote = TS.price({ model: offer, inputTokens: 99980, outputTokens: 100, cachedShare: 0.5,
    now: new Date('2026-01-01T15:00:00Z') });
  assert.equal(quote.tier.minPrompt, 100000);
  assert.equal(quote.input, 99980 * 1.125);
  assert.equal(quote.output, 200);
  assert.equal(quote.nextWindow.utcStart, 100);
  assert.equal(quote.nextWindow.in, 3);
  assert.equal(quote.nextWindow.out, 2);
  assert.equal(quote.nextWindow.cacheRead, 0.25);
  assert.equal(quote.nextWindow.cacheWrite, 0.5);
});

test('alias pricing uses target overhead before generation median', () => {
  const target = { id: 'x-ai/grok', family: 'grok' };
  const alias = { id: '~x-ai/grok-latest', aliasOf: target.id, price: model.price };
  TS.catalog = { models: [alias, target] };
  TS.generations = [{ family: 'grok', id: 'grok-generation', newest: true }];
  TS.calibration = { models: { [target.id]: { overhead: 125 }, a: { overhead: 50 } },
    generations: { 'grok-generation': { models: ['a'] } } };
  assert.equal(TS.price({ model: alias, inputTokens: 199900 }).tier.minPrompt, 200000);
  TS.calibration.models[alias.id] = { overhead: 25 };
  assert.equal(TS.price({ model: alias, inputTokens: 199900 }).tier.minPrompt, 100000);
});
