import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { context, read } from './helpers.mjs';
const { TS } = context(['js/core.js', 'js/classify.js']);
const cases = [['function f() { return 1; }', 'code'], ['{"a":1,"b":[2,3]}', 'json'],
  ['a,b,c\n1,2,3', 'json'], ['key,value\nproject,tokenscope', 'json'],
  ['Notes\n```\n' + '    code\n'.repeat(8) + '```', 'prose'],
  ['A long explanation in Markdown.\n```\nconst x = 1;\n```', 'prose'],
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
