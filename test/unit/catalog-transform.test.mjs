import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { context, read } from './helpers.mjs';

const FIXTURE = 'test/catalog_fixture.json';
const PYTHON = `
import json, sys
sys.path.insert(0, "tools")
import update_catalog as u
data = json.load(open(sys.argv[1]))
models, variants, aliases, dropped = u.transform(data)
print(json.dumps({"models": models, "variants": variants, "aliases": aliases, "dropped": dropped}))
`;

// The Python side is update_catalog.transform() exactly as `--offline <fixture> --no-hf` runs it,
// without writing data/catalog.js.
function pythonTransform() {
  const result = spawnSync('uv', ['run', '--no-project', 'python', '-c', PYTHON, FIXTURE],
    { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
  assert.equal(result.status, 0, 'python transform failed: ' + result.stderr);
  return JSON.parse(result.stdout);
}

function jsTransform() {
  const { TS } = context(['js/catalog-transform.js']);
  const output = TS.catalogTransform.transform(JSON.parse(read(FIXTURE)));
  return JSON.parse(JSON.stringify(output));
}

test('the JS catalog transform matches update_catalog.py on the fixture', () => {
  const python = pythonTransform();
  const js = jsTransform();
  assert.deepEqual(js.models, python.models, 'models');
  assert.equal(js.variants, python.variants, 'variant count');
  assert.equal(js.aliases, python.aliases, 'alias count');
  assert.deepEqual(js.dropped, python.dropped, 'dropped');
  assert.ok(js.models.length > 5, 'fixture produced models');
});

test('dynamic prices and malformed overrides follow the Python rules', () => {
  const { TS } = context(['js/catalog-transform.js']);
  const warnings = [];
  const dynamic = TS.catalogTransform.price({ prompt: '-1', completion: '0.5', overrides: [
    { min_prompt_tokens: 10, prompt: '-1' }, { prompt: '1' }, { utc_start: 1500, prompt: '1' }
  ] }, warnings);
  assert.equal(dynamic.in, null, 'dynamic base price');
  assert.equal(dynamic.out, 0.5, 'numeric price');
  assert.equal(dynamic.overrides.length, 1, 'malformed overrides dropped');
  assert.equal(dynamic.overrides[0].in, null, 'dynamic tier price');
  assert.equal(warnings.length, 2, 'warnings');
});

test('refreshed models keep the bundled tokenizer by Hugging Face repo', () => {
  const { TS } = context(['js/catalog-transform.js']);
  const tok = { file: 'tokenizer.json', blob: 'abc' };
  const models = [
    { id: 'a/open', openWeight: true, hf: 'Org/Repo', tok: null },
    { id: 'a/closed', openWeight: false, hf: 'Org/Repo', tok: null },
    { id: 'a/other', openWeight: true, hf: 'Org/Other', tok: null }
  ];
  TS.catalogTransform.keepTokenizers(models, [{ id: 'old/id', hf: 'Org/Repo', tok }]);
  assert.equal(models[0].tok, tok, 'open-weight model keeps tok');
  assert.equal(models[1].tok, null, 'closed model gets no tok');
  assert.equal(models[2].tok, null, 'unknown repo stays null');
});
