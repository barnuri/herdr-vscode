import { test } from 'node:test';
import assert from 'node:assert';
import { parseJsonc } from '../shared/jsonc.js';

test('parseJsonc handles comments and trailing commas', () => {
  const input = `{
    "foo": "bar", // comment
    "baz": [1, 2, 3,],
  }`;
  const expected = { foo: "bar", baz: [1, 2, 3] };
  assert.deepEqual(parseJsonc(input), expected);
});
