import { test } from 'node:test';
import assert from 'node:assert/strict';
import { context } from './helpers.mjs';
const { TS } = context(['js/core.js']);
for (const [input, expected] of [[10437, 11000], [987, 990], [0, 0], [0.01043, 0.011],
  [12.0000000000001, 13], [1e-308, 1e-308], [1e308, 1e308], [220, 220]]) {
  test(`round ${input}`, () => assert.equal(TS.sigRoundUp(input), expected, `rounding ${input}`));
}
