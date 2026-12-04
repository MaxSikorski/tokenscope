import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import { context, read } from './helpers.mjs';

const expected = JSON.parse(read('test/expected_counts.json'));
const worker = context(['vendor/hf-tokenizers.src.js', 'data/tokenizers.js', 'js/worker.js']);
vm.runInContext(worker.TS.src.hfTokenizers, worker);
let reply;
worker.postMessage = message => { reply = message; };
worker.TS.workerMain();
for (const item of worker.TS.tokenizers) {
  test(`${item.id} load`, { timeout: 120000 }, () => {
    vm.runInContext(read(item.file), worker);
    worker.onmessage({ data: { type: 'load', id: item.id, ...worker.TS.tokData[item.id] } });
    assert.equal(reply.type, 'loaded', `${item.id} load`);
    delete worker.TS.tokData[item.id];
  });
  for (const file of fs.readdirSync('data/samples')) {
    test(`${item.id} reconstructs ${file}`, { timeout: 120000 }, () => {
      const text = read('data/samples/' + file);
      worker.onmessage({ data: { type: 'count', id: item.id, reqId: 1, text, wantTokens: true } });
      assert.equal(reply.type, 'counted', `${item.id} ${file} count`);
      assert.equal(reply.count, expected[item.id][file], `${item.id} ${file} parity`);
      assert.equal(reply.tokens.map(token => token.text).join(''), text, `${item.id} ${file} reconstruction`);
    });
  }
  test(`${item.id} normalization probes`, () => {
    const probes = item.id === 'gemma-4' ? [['▁', ' ', true]] :
      item.id === 'mimo-v2' ? [['cafe\u0301\r\n', 'café\r\n', true]] : [];
    if (item.id !== 'gemma-4') probes.push(['\uFEFFhi', '\uFEFFhi', false]);
    if (item.id === 'deepseek-v4') probes.push(['<｜begin▁of▁sentence｜>', '<｜begin▁of▁sentence｜>', false]);
    for (const [input, output, normalized] of probes) {
      worker.onmessage({ data: { type: 'count', id: item.id, reqId: 2, text: input, wantTokens: true } });
      assert.equal(reply.tokens.map(token => token.text).join(''), output, `${item.id} probe pieces`);
      assert.equal(reply.normalized, normalized, `${item.id} normalization`);
    }
  });
}
test('o200k split character pieces and cap', () => {
  worker.onmessage({ data: { type: 'count', id: 'o200k', reqId: 3, text: '🫠', wantTokens: true } });
  const pieces = Array.from(reply.tokens, token => token.text);
  assert.deepEqual(pieces, ['', '', '🫠']);
  worker.onmessage({ data: { type: 'count', id: 'o200k', reqId: 4, text: '🫠', wantTokens: true, maxTokens: 1 } });
  assert.deepEqual(Array.from(reply.tokens, token => token.text), ['']);
});

test('fatal worker failure permits a fresh worker', async () => {
  const instances = [];
  class MockWorker {
    constructor() { instances.push(this); }
    postMessage() {}
    terminate() { this.terminated = true; }
  }
  const URL = { createObjectURL: () => 'blob:test', revokeObjectURL() {} };
  const { TS } = context(['js/core.js', 'js/engine.js'], { Worker: MockWorker, URL, Blob });
  TS.src = { hfTokenizers: '' };
  TS.workerMain = () => {};
  TS.tokenizers = [{ id: 't', file: 't.js' }];
  TS.tokData = { t: { json: '{}', config: {} } };
  TS.load = async () => {};
  const first = TS.engine.ensure('t');
  await new Promise(resolve => setImmediate(resolve));
  instances[0].onerror({ message: 'fatal' });
  await assert.rejects(first, /fatal/, 'first request rejected');
  const second = TS.engine.ensure('t');
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(instances.length, 2, 'new worker');
  assert.equal(instances[0].terminated, true, 'old worker terminated');
  instances[1].onmessage({ data: { type: 'loaded', id: 't' } });
  await second;
});

test('a preloaded browser-cached tokenizer loads without a script', async () => {
  const posted = [];
  class MockWorker {
    postMessage(message) { posted.push(message); }
    terminate() {}
  }
  const URL = { createObjectURL: () => 'blob:test', revokeObjectURL() {} };
  const { TS } = context(['js/core.js', 'js/engine.js'], { Worker: MockWorker, URL, Blob });
  TS.src = { hfTokenizers: '' };
  TS.workerMain = () => {};
  TS.tokenizers = [];
  TS.tokData = { cachedblob: { json: '{}', config: {} } };
  let scripts = 0;
  TS.load = async () => { scripts++; };
  const loading = TS.engine.ensure('cachedblob');
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(posted[0].id, 'cachedblob', 'load posted');
  assert.equal(scripts, 0, 'no script load');
  TS.engine.start().onmessage({ data: { type: 'loaded', id: 'cachedblob' } });
  await loading;
  await assert.rejects(TS.engine.ensure('missing'), /Unknown tokenizer/, 'unknown still rejected');
});
