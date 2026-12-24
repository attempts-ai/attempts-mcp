// Starts the built server as an agent would (node dist/index.js over stdio) and lists its tools. No network.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';

test('the built server starts over stdio without a key and lists its tools', async () => {
  const entry = fileURLToPath(new URL('../../dist/index.js', import.meta.url));
  const transport = new StdioClientTransport({ command: process.execPath, args: [entry], env: { PATH: process.env.PATH ?? '' }, stderr: 'pipe' });
  const client = new Client({ name: 'stdio-test', version: '0.0.0' });
  await client.connect(transport);
  try {
    const { tools } = await client.listTools();
    assert.equal(tools.length, 4);
    assert.equal(client.getServerVersion()?.name, 'attempts');
  } finally {
    await client.close();
  }
});
