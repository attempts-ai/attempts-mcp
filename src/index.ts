#!/usr/bin/env node
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { createServer } from './server.js';
import { KEY_VARIABLE } from './client.js';

const server = createServer({ apiKey: process.env[KEY_VARIABLE] });
await server.connect(new StdioServerTransport());
