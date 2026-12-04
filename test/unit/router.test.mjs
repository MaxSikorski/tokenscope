import { test } from 'node:test';
import assert from 'node:assert/strict';
import { context } from './helpers.mjs';
function setup() {
  const { TS } = context(['js/core.js', 'js/data.js', 'js/router.js']);
  TS.catalog = { models: [
    { id: 'lab/base', family: 'fam', tok: { sha256: 'hash' }, openWeight: true, hf: 'repo',
      price: { in: 1 }, variants: { batch: { in: 2 } } },
    { id: '~alias', aliasOf: 'lab/base', price: { in: 3 }, context: 123 },
    { id: 'openai/gpt-4', lab: 'openai', family: 'gpt' },
    ...['gpt-4o', 'gpt-4.1', 'gpt-5', 'o1', 'o3', 'o4', 'gpt-oss'].map(id =>
      ({ id: 'openai/' + id, lab: 'openai', family: 'gpt' }))
  ] };
  TS.generations = [{ family: 'fam', id: 'first', match: ['base'] },
    { family: 'fam', id: 'new', newest: true, match: ['base'] }];
  TS.tokenizers = [{ id: 'local', sourceSha256: 'hash' }];
  TS.calibration = { models: { 'lab/base': { reference: 'ref' },
    'openai/gpt-4': { reference: 'gemma-4' } }, generations: {} };
  return TS;
}
test('alias retains offer and routes using target', () => {
  const TS = setup();
  const selected = TS.data.model('~alias');
  assert.equal(selected.model.price.in, 3, 'alias price');
  assert.equal(selected.model.context, 123, 'alias context');
  assert.equal(selected.routingModel.id, 'lab/base', 'routing target');
  assert.equal(TS.route('~alias').tokenizerId, 'local', 'exact alias route');
  assert.equal(TS.route('~alias').generation, 'first', 'exact generation');
});
test('downloadable and model calibration use base', () => {
  const TS = setup();
  TS.tokenizers = [];
  assert.equal(TS.route('lab/base').hf, 'repo', 'downloadable repo');
  TS.catalog.models[0].openWeight = false;
  const route = TS.route('lab/base:batch');
  assert.equal(route.calibrationKey, 'lab/base', 'base calibration key');
  assert.equal(route.reference, 'ref', 'base reference');
});
test('verified cached tokenizer routes as exact', () => {
  const TS = setup();
  TS.tokenizers = [];
  assert.equal(TS.route('lab/base', new Set()).kind, 'downloadable');
  const route = TS.route('lab/base', new Set(['hash']));
  assert.equal(route.kind, 'exact');
  assert.equal(route.tokenizerId, 'hash');
  assert.equal(TS.route('~alias', new Set(['hash'])).kind, 'exact');
});
test('OpenAI reference and listed prefixes', () => {
  const TS = setup();
  assert.equal(TS.route('openai/gpt-4').reference, 'o200k', 'unlisted reference');
  for (const id of ['gpt-4o', 'gpt-4.1', 'gpt-5', 'o1', 'o3', 'o4', 'gpt-oss']) {
    assert.equal(TS.route('openai/' + id).tokenizerId, 'o200k', id);
  }
});

test('stored SHA and local matches take precedence over downloads', () => {
  const TS = setup();
  assert.equal(TS.route('lab/base').kind, 'exact');
  assert.equal(TS.route('lab/base').tokenizerId, 'local');
  TS.tokenizers = [];
  TS.tokenizersLocal = [{ id: 'local-only', sourceSha256: 'hash' }];
  assert.equal(TS.route('lab/base').kind, 'exact');
  assert.equal(TS.route('lab/base').tokenizerId, 'local-only');
  TS.tokenizersLocal = [];
  const route = TS.route('lab/base');
  assert.equal(route.kind, 'downloadable');
  assert.equal(route.hf, 'repo');
  assert.equal(route.tok.sha256, 'hash');
  assert.equal(route.generation, 'first');
});

test('estimate sources and generation selection', () => {
  const TS = setup();
  TS.catalog.models.push(
    { id: 'lab/match', family: 'fam' },
    { id: 'lab/fallback', family: 'fam' },
    { id: 'lab/no-generation', family: 'other' }
  );
  TS.generations = [
    { family: 'fam', id: 'first', match: ['match'] },
    { family: 'fam', id: 'second', match: ['match'] },
    { family: 'fam', id: 'newest', newest: true }
  ];
  TS.calibration = { models: { 'lab/match': { reference: 'model-ref' } },
    generations: { newest: { reference: 'generation-ref' } } };
  const matched = TS.route('lab/match');
  assert.equal(matched.kind, 'estimate');
  assert.equal(matched.generation, 'first');
  assert.equal(matched.source, 'model');
  assert.equal(matched.calibrationKey, 'lab/match');
  assert.equal(matched.reference, 'model-ref');
  const newest = TS.route('lab/fallback');
  assert.equal(newest.generation, 'newest');
  assert.equal(newest.source, 'generation');
  assert.equal(newest.calibrationKey, 'newest');
  assert.equal(newest.reference, 'generation-ref');
  const family = TS.route('lab/no-generation');
  assert.equal(family.generation, 'other');
  assert.equal(family.source, 'none');
  assert.equal(family.calibrationKey, null);
  assert.equal(family.reference, 'o200k');
  const unknown = TS.route('unknown/model');
  assert.equal(unknown.kind, 'estimate');
  assert.equal(unknown.generation, 'unknown');
  assert.equal(unknown.source, 'none');
});

test('shipped alias offer retains its price and target metadata', () => {
  const { TS } = context(['js/core.js', 'js/data.js', 'data/catalog.js']);
  const selected = TS.data.model('~deepseek/deepseek-flash-latest:tee');
  assert.equal(selected.model.id, '~deepseek/deepseek-flash-latest:tee');
  assert.equal(selected.model.aliasOf, 'deepseek/deepseek-v4.1-flash-1017');
  assert.equal(selected.model.price.in, 3e-7);
  assert.equal(selected.model.context, 1048576);
  assert.equal(selected.routingModel.id, selected.model.aliasOf);
});

test('OpenAI estimates skip calibrations with a different reference', () => {
  const TS = setup();
  TS.calibration.models['openai/gpt-4'].overall = 3;
  TS.calibration.generations.gpt = { reference: 'o200k', overall: 1.2 };
  const route = TS.route('openai/gpt-4');
  assert.equal(route.reference, 'o200k');
  assert.equal(route.source, 'generation');
  assert.equal(route.calibrationKey, 'gpt');
});
