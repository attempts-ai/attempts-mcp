import { test } from 'node:test';
import assert from 'node:assert/strict';
import { resolveFields } from 'jsonl-dataset-checker';
import { rowWarnings, type RowWarning } from '../src/warnings.js';

const fields = resolveFields({});
const row = (extra: object) => JSON.stringify({ document_id: 'a', input: 'q', expected: 'a', ...extra });

test('text rows, and JSON stored as text, give no warning', () => {
  assert.deepEqual(rowWarnings([row({}), row({ expected: '{"total": 1}' })].join('\n'), fields), []);
});

test('bare objects and lists are counted once per row, with the first line numbers', () => {
  const text = [row({}), '', row({ expected: { total: 1 } }), row({ input: ['x'], expected: { total: null } })].join('\n');
  const [warning, ...rest] = rowWarnings(text, fields) as [RowWarning, ...RowWarning[]];
  assert.equal(rest.length, 0);
  assert.equal(warning.code, 'json_not_text');
  assert.equal(warning.rows, 2);
  assert.deepEqual(warning.lines, [3, 4]);
  assert.match(warning.fix, /json\.dumps/);
});

test('at most five line numbers are listed, while every row is counted', () => {
  const [warning] = rowWarnings(Array(8).fill(row({ expected: { a: 1 } })).join('\r\n'), fields) as [RowWarning];
  assert.equal(warning.rows, 8);
  assert.deepEqual(warning.lines, [1, 2, 3, 4, 5]);
});

test('custom field names are used', () => {
  const text = JSON.stringify({ document_id: 'a', prompt: 'q', completion: { a: 1 }, expected: 'x', input: 'y' });
  assert.equal(rowWarnings(text, resolveFields({ input: 'prompt', expected: 'completion' })).length, 1);
  assert.equal(rowWarnings(text, fields).length, 0);
});

test('a chat row with tools warns; an empty tools list and a chat row\'s unused input field do not', () => {
  const messages = [{ role: 'user', content: 'q' }, { role: 'assistant', content: 'a' }];
  assert.equal(rowWarnings(row({ messages, tools: [{ type: 'function' }] }), fields)[0]?.code, 'tools_not_trained');
  assert.deepEqual(rowWarnings(row({ messages, tools: [], expected: { a: 1 } }), fields), []);
});

test('lines split where the upload splits them, so U+2028 between rows counts as a line end', () => {
  assert.deepEqual(rowWarnings(row({}) + '\u2028' + row({ expected: { a: 1 } }), fields)[0]?.lines, [2]);
});
