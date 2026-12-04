import { test } from 'node:test';
import assert from 'node:assert/strict';
import { context } from './helpers.mjs';
const { TS } = context(['js/core.js', 'js/estimate.js']);
TS.calibration = { models: { m: { reference: 'o200k', ratio: { prose: 1, code: 2 }, overall: 1.5 } },
  generations: { g: { reference: 'o200k', ratio: { prose: 1.2 } } } };
for (const [name, route, classification, expected, category] of [
  ['mixed', { source: 'model', calibrationKey: 'm', reference: 'o200k' },
    { category: 'prose', mixed: true, candidates: ['prose', 'code'] }, 220, 'code'],
  ['single', { source: 'model', calibrationKey: 'm', reference: 'o200k' }, { category: 'prose' }, 110, 'prose'],
  ['overall', { source: 'model', calibrationKey: 'm', reference: 'o200k' }, { category: 'emoji' }, 170, 'emoji'],
  ['generation', { source: 'generation', calibrationKey: 'g', reference: 'o200k' }, { category: 'prose' }, 140, 'prose'],
  ['unity', { source: 'none', calibrationKey: null }, { category: 'prose' }, 110, 'prose']
]) {
  test(name, () => {
    const result = TS.estimate({ rawRefCount: 100, route, classification });
    assert.equal(result.count, expected, 'count');
    assert.equal(result.category, category, 'category');
  });
}

test('mismatched model reference falls back to matching generation, then unity', () => {
  TS.calibration.models.mismatch = { reference: 'gemma-4', overall: 3 };
  const route = { source: 'model', calibrationKey: 'mismatch', generation: 'g', reference: 'o200k' };
  assert.equal(TS.estimate({ rawRefCount: 100, route, classification: { category: 'prose' } }).ratio, 1.2);
  route.generation = 'missing';
  assert.equal(TS.estimate({ rawRefCount: 100, route, classification: { category: 'prose' } }).ratio, 1);
});
