const test = require('node:test');
const assert = require('node:assert');
const { validArgs, quote, requestKey } = require('../extension.js')._test;

const uuid = '6b445f0a-0785-49ef-a446-de6d2ccc2466';

test('accepts the whitelisted arguments', () => {
  for (const a of [
    [],
    ['--resume', uuid],
    ['-n', 'my-project'],
    ['--add-dir', '/p/two'],
    ['--resume', uuid, '--add-dir', '/p/two', '--add-dir', '/p/three'],
  ]) assert.ok(validArgs(a), JSON.stringify(a));
});

test('rejects anything else', () => {
  for (const a of [
    'claude',
    ['--dangerously-skip-permissions'],
    ['--resume', 'not-a-uuid'],
    ['-n', 'Bad Name'],
    ['--add-dir', '/etc'],
    ['--add-dir', '/p/main'],
    ['--resume', uuid, '--add-dir'],
    ['-n', 'x', '--add-dir', '/p/two', 'extra'],
  ]) assert.ok(!validArgs(a), JSON.stringify(a));
});

test('multi-root windows are keyed by their workspace file', () => {
  assert.strictEqual(requestKey(), '/s/main.code-workspace');
});

test('quotes only what needs it', () => {
  assert.strictEqual(quote('/a/b-c.d'), '/a/b-c.d');
  assert.strictEqual(quote("/a b/it's"), "'/a b/it'\\''s'");
});
