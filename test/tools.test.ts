import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { createServer } from '../src/server.js';
import { fakeFetch, json, KEY, DEPLOYMENT, BANNED } from './helpers.js';

const fixture = (name: string) => fileURLToPath(new URL(`../../test/fixtures/${name}`, import.meta.url));

async function connect(options: Parameters<typeof createServer>[0] = {}) {
  const server = createServer(options);
  const client = new Client({ name: 'test', version: '0.0.0' });
  const [a, b] = InMemoryTransport.createLinkedPair();
  await Promise.all([server.connect(a), client.connect(b)]);
  return client;
}
const text = (result: Record<string, unknown>) => (result.content as { type: string; text: string }[]).map((c) => c.text).join('\n');

test('the server lists exactly the four tools, each with a title and honest annotations', async () => {
  const client = await connect();
  const { tools } = await client.listTools();
  assert.deepEqual(tools.map((t) => t.name).sort(), ['chat_with_deployment', 'estimate_training_tokens', 'get_console_steps', 'validate_dataset']);
  for (const tool of tools) {
    assert.ok(tool.title && tool.annotations?.title, `${tool.name} needs a title`);
    assert.equal(tool.annotations?.destructiveHint, false);
  }
  const chat = tools.find((t) => t.name === 'chat_with_deployment')!;
  assert.equal(chat.annotations?.openWorldHint, true);
  assert.equal(chat.annotations?.readOnlyHint, false);
  for (const name of ['validate_dataset', 'estimate_training_tokens', 'get_console_steps']) {
    const tool = tools.find((t) => t.name === name)!;
    assert.equal(tool.annotations?.readOnlyHint, true, name);
    assert.equal(tool.annotations?.openWorldHint, false, name);
  }
});

test('no tool, description or server instruction names an infrastructure vendor', async () => {
  const client = await connect();
  const { tools } = await client.listTools();
  const all = JSON.stringify(tools) + (client.getInstructions() ?? '');
  for (const word of BANNED) assert.doesNotMatch(all, word);
  const steps = await client.callTool({ name: 'get_console_steps', arguments: { task: 'all' } });
  for (const word of BANNED) assert.doesNotMatch(text(steps), word);
});

test('validate_dataset accepts a good file and reports rows, format and groups', async () => {
  const client = await connect();
  const result = await client.callTool({ name: 'validate_dataset', arguments: { path: fixture('good.jsonl') } });
  assert.notEqual(result.isError, true);
  assert.match(text(result), /passes/i);
  assert.deepEqual((result.structuredContent as { accepted: boolean; rows: number; groups: number }), { ...(result.structuredContent as object), accepted: true, rows: 4, groups: 4 });
});

test('validate_dataset warns about rows that pass but would train the wrong thing', async () => {
  const client = await connect();
  const result = await client.callTool({ name: 'validate_dataset', arguments: { path: fixture('json-answers.jsonl') } });
  const structured = result.structuredContent as { accepted: boolean; warnings: { code: string; rows: number; lines: number[] }[] };
  assert.equal(structured.accepted, true);
  assert.deepEqual(structured.warnings.map((w) => [w.code, w.rows, w.lines]), [['json_not_text', 3, [1, 3, 4]], ['tools_not_trained', 1, [5]]]);
  assert.match(text(result), /Warning: 3 rows/);
  assert.match(text(result), /line 1, 3, 4|lines 1, 3, 4/);
  for (const word of BANNED) assert.doesNotMatch(text(result), word);
});

test('validate_dataset gives an empty warnings list for a clean file and for a file that does not pass', async () => {
  const client = await connect();
  for (const name of ['good.jsonl', 'broken.jsonl']) {
    const result = await client.callTool({ name: 'validate_dataset', arguments: { path: fixture(name) } });
    assert.deepEqual((result.structuredContent as { warnings: unknown[] }).warnings, []);
    assert.doesNotMatch(text(result), /Warning/);
  }
});

test('validate_dataset lists every problem with its row and a fix', async () => {
  const client = await connect();
  const result = await client.callTool({ name: 'validate_dataset', arguments: { path: fixture('broken.jsonl') } });
  const structured = result.structuredContent as { accepted: boolean; problems: { row: number | null; message: string; fix: string }[] };
  assert.equal(structured.accepted, false);
  assert.ok(structured.problems.length >= 3);
  assert.ok(structured.problems.every((p) => p.fix.length > 0));
  assert.match(text(result), /Row 2/);
});

test('validate_dataset uses custom field names', async () => {
  const client = await connect();
  const result = await client.callTool({ name: 'validate_dataset', arguments: { path: fixture('good.jsonl'), group_field: 'doc' } });
  assert.equal((result.structuredContent as { accepted: boolean }).accepted, false);
  assert.match(text(result), /doc/);
});

test('validate_dataset reports a missing file as a tool error', async () => {
  const client = await connect();
  const result = await client.callTool({ name: 'validate_dataset', arguments: { path: '/nonexistent/file.jsonl' } });
  assert.equal(result.isError, true);
  assert.match(text(result), /could not be read/);
});

test('estimate_training_tokens works from counts and from a file, and never states a price', async () => {
  const client = await connect();
  const counts = await client.callTool({ name: 'estimate_training_tokens', arguments: { examples: 1000, tokens_per_example: 500, epochs: 3 } });
  assert.match(text(counts), /1,500,000/);
  assert.match(text(counts), /fine-tuning-cost-estimator/);
  assert.doesNotMatch(text(counts), /\$\d/);
  const file = await client.callTool({ name: 'estimate_training_tokens', arguments: { path: fixture('good.jsonl'), epochs: 1 } });
  assert.notEqual(file.isError, true);
  assert.equal((file.structuredContent as { training_examples: number }).training_examples, 3);
});

test('estimate_training_tokens refuses an incomplete request', async () => {
  const client = await connect();
  const result = await client.callTool({ name: 'estimate_training_tokens', arguments: { epochs: 3 } });
  assert.equal(result.isError, true);
});

test('chat_with_deployment returns the model answer through the mocked endpoint', async () => {
  const { calls, fetchImpl } = fakeFetch(() => json({ choices: [{ message: { role: 'assistant', content: '42.00' } }] }));
  const client = await connect({ apiKey: KEY, fetchImpl });
  const result = await client.callTool({ name: 'chat_with_deployment', arguments: { deployment_id: DEPLOYMENT, messages: [{ role: 'user', content: 'total?' }] } });
  assert.notEqual(result.isError, true);
  assert.equal(text(result), '42.00');
  assert.equal(calls.length, 1);
});

test('chat_with_deployment without a key explains how to set one and sends nothing', async () => {
  const { calls, fetchImpl } = fakeFetch(() => json({}));
  const client = await connect({ apiKey: undefined, fetchImpl });
  const result = await client.callTool({ name: 'chat_with_deployment', arguments: { deployment_id: DEPLOYMENT, messages: [{ role: 'user', content: 'x' }] } });
  assert.equal(result.isError, true);
  assert.match(text(result), /ATTEMPTS_API_KEY/);
  assert.equal(calls.length, 0);
});

test('chat_with_deployment reports a starting deployment with the retry delay', async () => {
  const { fetchImpl } = fakeFetch(() => json({ error: 'The model is starting up. Retry in a few minutes.' }, 503, { 'Retry-After': '60' }));
  const client = await connect({ apiKey: KEY, fetchImpl });
  const result = await client.callTool({ name: 'chat_with_deployment', arguments: { deployment_id: DEPLOYMENT, messages: [{ role: 'user', content: 'x' }] } });
  assert.equal(result.isError, true);
  assert.match(text(result), /starting up/);
  assert.match(text(result), /60 seconds/);
});

test('get_console_steps gives the console page and the person steps for training', async () => {
  const client = await connect();
  const result = await client.callTool({ name: 'get_console_steps', arguments: { task: 'train' } });
  assert.match(text(result), /https:\/\/attempts\.ai\/console\?view=training-create/);
  assert.match(text(result), /person/i);
  assert.match(text(result), /not the charge/);
});

test('get_console_steps says what stops a deployment and that automatic top-up does not keep one running', async () => {
  const client = await connect();
  const steps = async (task: string) => text(await client.callTool({ name: 'get_console_steps', arguments: { task } }));
  const [setup, deploy, stop, train] = await Promise.all(['setup', 'deploy', 'stop', 'train'].map(steps));
  assert.match(setup!, /automatic top-up/i);
  for (const page of [setup!, deploy!]) assert.match(page, /running deployment does not set off automatic top-up/i);
  assert.match(deploy!, /stops by itself when available credits or the monthly spend limit cannot cover the next hour/i);
  assert.match(deploy!, /enough credits for the hours/i);
  assert.match(stop!, /stopped by itself/i);
  assert.match(train!, /estimate plus 25%/i);
});
