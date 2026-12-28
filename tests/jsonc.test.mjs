import { test } from 'node:test';
import assert from 'node:assert';
import { parseJsonc, stripJsonc } from '../shared/jsonc.js';

test('parseJsonc handles comments and trailing commas', () => {
  const input = `{
    "foo": "bar", // comment
    "baz": [1, 2, 3,],
  }`;
  const expected = { foo: "bar", baz: [1, 2, 3] };
  assert.deepEqual(parseJsonc(input), expected);
});

test('parseJsonc strips block comments', () => {
  const input = `{
    /* block comment */
    "foo": "bar"
  }`;
  assert.deepEqual(parseJsonc(input), { foo: "bar" });
});

test('parseJsonc preserves // inside a string value', () => {
  const input = `{ "url": "http://example.com/path" }`;
  assert.deepEqual(parseJsonc(input), { url: "http://example.com/path" });
});

test('parseJsonc strips a leading BOM', () => {
  const input = `\uFEFF{ "foo": "bar" }`;
  assert.deepEqual(parseJsonc(input), { foo: "bar" });
});

test('parseJsonc handles nested trailing commas', () => {
  const input = `{
    "a": {
      "b": [1, 2,],
    },
  }`;
  assert.deepEqual(parseJsonc(input), { a: { b: [1, 2] } });
});

test('stripJsonc returns a cleaned string', () => {
  assert.equal(stripJsonc('{ "a": 1, }'), '{ "a": 1 }');
});

test('parseJsonc rejects invalid JSON', () => {
  assert.throws(() => parseJsonc('{ "foo": }'), SyntaxError);
});
