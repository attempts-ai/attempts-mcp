import { test } from 'node:test';
import assert from 'node:assert/strict';
import { AttemptsClient, AttemptsError } from '../src/client.js';
import { fakeFetch, json, KEY, DEPLOYMENT } from './helpers.js';

const answer = { object: 'chat.completion', model: DEPLOYMENT, choices: [{ index: 0, message: { role: 'assistant', content: '42.00' }, finish_reason: 'stop' }] };
const client = (fetchImpl: typeof fetch, ...key: [string | undefined] | []) => new AttemptsClient({ apiKey: key.length ? key[0] : KEY, fetchImpl, baseUrl: 'https://attempts.test' });
const messages = [{ role: 'user' as const, content: 'Extract the total from: Invoice INV-9, total 42.00 USD' }];

test('chat posts only the messages to the deployment endpoint with the key as a bearer token', async () => {
  const { calls, fetchImpl } = fakeFetch(() => json(answer));
  const result = await client(fetchImpl).chat(DEPLOYMENT, messages);
  assert.equal(result.content, '42.00');
  assert.equal(calls.length, 1);
  const [call] = calls;
  assert.equal(call!.url, `https://attempts.test/api/inference/deployments/${DEPLOYMENT}/chat/completions`);
  assert.equal(call!.init.method, 'POST');
  const headers = new Headers(call!.init.headers);
  assert.equal(headers.get('authorization'), `Bearer ${KEY}`);
  assert.equal(headers.get('content-type'), 'application/json');
  assert.deepEqual(JSON.parse(String(call!.init.body)), { messages });
  assert.equal(call!.init.redirect, 'error');
});

test('the default endpoint is attempts.ai', async () => {
  const { calls, fetchImpl } = fakeFetch(() => json(answer));
  await new AttemptsClient({ apiKey: KEY, fetchImpl }).chat(DEPLOYMENT, messages);
  assert.ok(calls[0]!.url.startsWith('https://attempts.ai/api/inference/deployments/'));
});

test('a missing key is refused before any request and names the environment variable', async () => {
  const { calls, fetchImpl } = fakeFetch(() => json(answer));
  await assert.rejects(client(fetchImpl, undefined).chat(DEPLOYMENT, messages), (err: AttemptsError) => err.code === 'missing_key' && err.message.includes('ATTEMPTS_API_KEY'));
  assert.equal(calls.length, 0);
});

test('a malformed key is refused before any request and is never repeated in the message', async () => {
  const { calls, fetchImpl } = fakeFetch(() => json(answer));
  const bad = 'sk-secret-value-123';
  await assert.rejects(client(fetchImpl, bad).chat(DEPLOYMENT, messages), (err: AttemptsError) => err.code === 'invalid_key' && !err.message.includes(bad));
  assert.equal(calls.length, 0);
});

test('a deployment id that is not dep- followed by 24 hex characters is refused before any request', async () => {
  const { calls, fetchImpl } = fakeFetch(() => json(answer));
  for (const id of ['', 'dep-123', `dep-${'G'.repeat(24)}`, `../${DEPLOYMENT}`]) {
    await assert.rejects(client(fetchImpl).chat(id, messages), (err: AttemptsError) => err.code === 'invalid_input');
  }
  assert.equal(calls.length, 0);
});

test('messages outside the endpoint limits are refused before any request', async () => {
  const { calls, fetchImpl } = fakeFetch(() => json(answer));
  const c = client(fetchImpl);
  const cases: unknown[] = [
    [],
    [{ role: 'tool', content: 'x' }],
    [{ role: 'user', content: 'x', name: 'extra' }],
    [{ role: 'user', content: 'x'.repeat(8193) }],
    Array.from({ length: 33 }, () => ({ role: 'user', content: 'x' })),
    Array.from({ length: 5 }, () => ({ role: 'user', content: 'x'.repeat(8000) })),
  ];
  for (const bad of cases) {
    await assert.rejects(c.chat(DEPLOYMENT, bad as never), (err: AttemptsError) => err.code === 'invalid_input');
  }
  assert.equal(calls.length, 0);
});

test('503 while the model starts up is reported as retryable with the Retry-After delay', async () => {
  const { fetchImpl } = fakeFetch(() => json({ error: 'The model is starting up. Retry in a few minutes.' }, 503, { 'Retry-After': '60' }));
  await assert.rejects(client(fetchImpl).chat(DEPLOYMENT, messages), (err: AttemptsError) =>
    err.code === 'starting_up' && err.retryAfterSeconds === 60 && err.status === 503 && /starting up/.test(err.message));
});

test('each refusal from the endpoint keeps its status and its message', async () => {
  const cases: [number, Record<string, unknown>, string, RegExp][] = [
    [401, { detail: 'Invalid API key.' }, 'unauthorized', /API key/],
    [404, { detail: 'Deployment not found.' }, 'not_found', /not found/i],
    [409, { detail: 'This deployment is not serving. Start it from Deployments.' }, 'not_serving', /not serving/],
    [413, { error: 'The inference request is too large.' }, 'too_large', /too large/],
    [422, { detail: [{ msg: 'Field required' }] }, 'invalid_input', /Field required/],
    [502, { error: 'Inference is temporarily unavailable. Please try again.' }, 'unavailable', /temporarily unavailable/],
  ];
  for (const [status, body, code, message] of cases) {
    const { fetchImpl } = fakeFetch(() => json(body, status));
    await assert.rejects(client(fetchImpl).chat(DEPLOYMENT, messages), (err: AttemptsError) => err.code === code && err.status === status && message.test(err.message));
  }
});

test('a network failure or a timeout is reported without the key', async () => {
  for (const failure of [new TypeError('fetch failed'), Object.assign(new Error('timed out'), { name: 'TimeoutError' })]) {
    const { fetchImpl } = fakeFetch(() => { throw failure; });
    await assert.rejects(client(fetchImpl).chat(DEPLOYMENT, messages), (err: AttemptsError) =>
      (err.code === 'network' || err.code === 'timeout') && !err.message.includes(KEY));
  }
});

test('an answer that is not the chat completions shape is reported, not passed on as text', async () => {
  for (const body of [{}, { choices: [] }, { choices: [{ message: { content: 7 } }] }]) {
    const { fetchImpl } = fakeFetch(() => json(body));
    await assert.rejects(client(fetchImpl).chat(DEPLOYMENT, messages), (err: AttemptsError) => err.code === 'bad_response');
  }
  const { fetchImpl } = fakeFetch(() => new Response('<html>oops</html>', { status: 200 }));
  await assert.rejects(client(fetchImpl).chat(DEPLOYMENT, messages), (err: AttemptsError) => err.code === 'bad_response');
});
