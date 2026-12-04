import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { context, read } from './helpers.mjs';
const { TS } = context(['js/core.js', 'js/classify.js']);
const cases = [['function f() { return 1; }', 'code'], ['{"a":1,"b":[2,3]}', 'json'],
  ['a,b,c\n1,2,3\n4,5,6', 'json'], ['key,value\nproject,tokenscope\nname,example', 'json'],
  ['Notes\n```\n' + '    code\n'.repeat(8) + '```', 'code'],
  ['A long explanation in Markdown.\n```\nconst x = 1;\n```', 'prose'],
  ['Alice, thanks for coming.\nBob, see you tomorrow.', 'prose'],
  ['日本語だけの文章です', 'multilingual'], ['😀😀😀🎉🎉 hello', 'emoji'],
  ['2026-01-01 INFO started\n2026-01-01 INFO finished', 'prose'],
  ['[INFO] started\n[INFO] stopped', 'prose'], ['Please return the book when you finish.', 'prose'],
  ['<html>\n<body>Hi</body>\n</html>', 'json'], ['', 'prose'], ['   \n', 'prose'],
  ['https://example.com/a\nhttps://example.com/b', 'prose'], ['1234567890', 'prose']];
for (const [input, expected] of cases) {
  test(`classify ${JSON.stringify(input).slice(0, 45)}`, () => {
    assert.equal(TS.classify(input).category, expected, input);
  });
}

test('fenced JSON and tilde code are classified separately from prose', () => {
  for (const [fence, content, category] of [
    ['```json', '  "key": "value",\n'.repeat(8), 'json'],
    ['~~~js', '    code\n'.repeat(8), 'code']
  ]) {
    const result = TS.classify(`A prose introduction.\n${fence}\n${content}${fence.slice(0, 3)}`);
    assert.equal(result.category, category);
    assert.equal(result.mixed, true);
    assert.deepEqual(Array.from(result.candidates).sort(), [category, 'prose'].sort());
  }
});

test('CSV requires three consistent lines and a numeric field or header', () => {
  assert.equal(TS.classify('Alice, thanks for coming.\nBob, see you tomorrow.\nCarol, hello there.').category, 'prose');
  assert.equal(TS.classify('hello!,world!\nfoo!,bar!\nbaz!,qux!').category, 'prose');
  assert.equal(TS.classify('hello!,world!\nfoo!,42\nbaz!,qux!').category, 'json');
});
for (const file of fs.readdirSync('data/samples')) {
  test(`classify sample ${file}`, () => {
    assert.equal(TS.classify(read('data/samples/' + file)).category, file.replace('.txt', ''), file);
  });
}

for (const [length, expectedMixed, expectedCandidates] of [
  [79, true, ['prose', 'emoji']], [80, true, ['prose', 'emoji']],
  [81, false, ['prose']]
]) {
  test(`classifier candidate boundary ${length}`, () => {
    const result = TS.classify('😀😀😀' + 'a'.repeat(length - 3));
    assert.equal(result.scores.prose, 0.3, 'prose score');
    assert.equal(result.scores.emoji, 12 / length, 'emoji score');
    assert.equal(result.mixed, expectedMixed, 'mixed');
    assert.deepEqual(Array.from(result.candidates), expectedCandidates, 'all candidates');
  });
}
