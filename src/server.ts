import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { readFile } from 'node:fs/promises';
import { z } from 'zod';
import { checkPath } from 'jsonl-dataset-checker/node';
import { problemLocation, resolveFields } from 'jsonl-dataset-checker';
import { AttemptsClient, AttemptsError, DEPLOYMENT_ID, KEY_VARIABLE, LIMITS, ROLES } from './client.js';
import { estimateFromCounts, estimateFromFile, LIMITS as ESTIMATE_LIMITS } from './estimate.js';
import { CONSOLE_TASKS, consoleStepsText } from './console-steps.js';
import { rowWarnings, warningText, type RowWarning } from './warnings.js';
import { SERVER_NAME, SERVER_VERSION } from './version.js';

export const INSTRUCTIONS = [
  'Attempts (https://attempts.ai) fine-tunes open-weight models with supervised fine-tuning (SFT) and LoRA adapters, then serves them on a dedicated deployment, paid from prepaid credits.',
  'validate_dataset and estimate_training_tokens run on this machine and send nothing. chat_with_deployment calls a model the person has already deployed, using the workspace API key in ATTEMPTS_API_KEY.',
  'Uploading datasets, starting training, deploying, stopping deployments and billing are done by a person in the console today; get_console_steps returns the exact steps. Do not claim one of those steps happened unless the person says so.',
  'Do not state a price from memory: rates are per model at https://attempts.ai/models/. A deployment is charged for every hour it runs until stopped, so remind the person to stop it when the work is done.',
].join(' ');

export type ServerOptions = { apiKey?: string; fetchImpl?: typeof fetch; baseUrl?: string };

const fieldNames = {
  input_field: z.string().max(200).optional().describe('Name of the input field (default "input").'),
  expected_field: z.string().max(200).optional().describe('Name of the expected-output field (default "expected").'),
  group_field: z.string().max(200).optional().describe('Name of the group key (default "document_id"). Rows with the same value stay in the same split.'),
};
const fields = (a: { input_field?: string; expected_field?: string; group_field?: string }) => resolveFields({ input: a.input_field, expected: a.expected_field, group: a.group_field });
const failure = (message: string) => ({ isError: true, content: [{ type: 'text' as const, text: message }] });
const count = (n: number) => n.toLocaleString('en-US');

export function createServer(options: ServerOptions = {}): McpServer {
  const server = new McpServer({ name: SERVER_NAME, version: SERVER_VERSION }, { instructions: INSTRUCTIONS });
  const client = new AttemptsClient({ apiKey: options.apiKey, fetchImpl: options.fetchImpl, baseUrl: options.baseUrl });

  server.registerTool('validate_dataset', {
    title: 'Validate a fine-tuning dataset',
    description: 'Checks a local JSONL fine-tuning dataset against the rules Attempts applies on upload: UTF-8, up to 50 MB, a .jsonl name, each row either input and expected or a messages list ending with an assistant message, a group key on every row and at least 3 distinct groups. Lists every problem with its row, line and a fix. When the file passes, it also warns about rows that would train the wrong thing: JSON answers stored as bare objects instead of text, and tools lists that training does not use. Use it before estimate_training_tokens and before the upload. Runs on this machine; the file is not sent anywhere. The upload in the console remains the final check.',
    inputSchema: { path: z.string().min(1).describe('Path to the .jsonl file on this machine.'), ...fieldNames },
    outputSchema: {
      accepted: z.boolean(), rows: z.number(), format: z.string(), groups: z.number(), problem_count: z.number(), truncated: z.boolean(),
      problems: z.array(z.object({ row: z.number().nullable(), line: z.number().nullable(), message: z.string(), fix: z.string() })),
      warnings: z.array(z.object({ code: z.string(), rows: z.number(), lines: z.array(z.number()), message: z.string(), fix: z.string() })).describe('Rows that pass but would train the wrong thing. Empty when the file does not pass.'),
    },
    annotations: { title: 'Validate a fine-tuning dataset', readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
  }, async (args) => {
    let result;
    let warnings: RowWarning[] = [];
    try {
      result = await checkPath(args.path, fields(args));
      if (result.accepted) warnings = rowWarnings(await readFile(args.path, 'utf8'), fields(args));
    } catch {
      return failure('The file could not be read. Check that the path exists and is a regular file.');
    }
    const lines = [
      result.accepted ? `The dataset passes: ${count(result.rows)} rows, format ${result.format}, ${count(result.groups)} groups.` : `The dataset does not pass: ${count(result.problemCount)} problem${result.problemCount === 1 ? '' : 's'} in ${count(result.rows)} rows.`,
      ...result.problems.map((p) => `- ${problemLocation(p)}: ${p.message}. Fix: ${p.fix}`),
      ...(result.truncated ? [`(first ${result.problems.length} of ${count(result.problemCount)} problems shown)`] : []),
      ...warnings.map(warningText),
    ];
    return {
      content: [{ type: 'text', text: lines.join('\n') }],
      structuredContent: { accepted: result.accepted, rows: result.rows, format: result.format, groups: result.groups, problem_count: result.problemCount, truncated: result.truncated, problems: result.problems, warnings },
    };
  });

  server.registerTool('estimate_training_tokens', {
    title: 'Estimate training tokens',
    description: 'Estimates the training tokens of a run (training examples x tokens per example x epochs), from a local JSONL file or from counts, and returns a link to the Attempts cost estimator with the numbers filled in. From a file it counts about 4 characters per token and the 70% training split, so it is approximate: the model\'s own tokenizer and chat formatting decide the real count. It states no price; rates are per model at https://attempts.ai/models/ and the console shows the planning estimate before a run starts.',
    inputSchema: {
      path: z.string().min(1).optional().describe('Path to a .jsonl file on this machine. Give this, or examples and tokens_per_example.'),
      examples: z.number().int().min(ESTIMATE_LIMITS.examples[0]).max(ESTIMATE_LIMITS.examples[1]).optional().describe('Training examples (the training split only).'),
      tokens_per_example: z.number().int().min(ESTIMATE_LIMITS.tokens[0]).max(ESTIMATE_LIMITS.tokens[1]).optional().describe('Average tokens per example.'),
      epochs: z.number().int().min(1).max(20).default(1).describe('Epochs, a whole number from 1 to 20 (default 1).'),
      model: z.string().max(100).optional().describe('Optional model id from https://attempts.ai/models/ to preselect in the estimator link.'),
      ...fieldNames,
    },
    outputSchema: { training_examples: z.number(), tokens_per_example: z.number(), epochs: z.number(), training_tokens: z.number(), estimator_url: z.string(), rows: z.number().optional() },
    annotations: { title: 'Estimate training tokens', readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
  }, async (args) => {
    let estimate;
    try {
      if (args.path) estimate = await estimateFromFile(args.path, { epochs: args.epochs, model: args.model, fields: fields(args) });
      else if (args.examples !== undefined && args.tokens_per_example !== undefined) estimate = estimateFromCounts({ examples: args.examples, tokensPerExample: args.tokens_per_example, epochs: args.epochs, model: args.model });
      else return failure('Give a path to a .jsonl file, or both examples and tokens_per_example.');
    } catch (error) {
      const message = error instanceof Error ? error.message : '';
      if (/ENOENT|EISDIR|EACCES|not a regular file/i.test(message)) return failure('The file could not be read. Check that the path exists and is a regular file.');
      return failure(message || 'The estimate could not be made.');
    }
    const rows = 'rows' in estimate ? (estimate as { rows: number }).rows : undefined;
    const text = [
      ...(rows !== undefined ? [`${count(rows)} rows; about ${count(estimate.trainingExamples)} in the 70% training split (the real split is by group).`] : []),
      `Training tokens ≈ ${count(estimate.trainingExamples)} examples × ${count(estimate.tokensPerExample)} tokens × ${estimate.epochs} epoch${estimate.epochs === 1 ? '' : 's'} = ${count(estimate.trainingTokens)}.`,
      `Cost at each model's live rate: ${estimate.estimatorUrl}`,
      'This is a planning figure, not the charge. The console shows the estimate before a run starts, and the charge is taken after the run ends and its usage is checked.',
    ].join('\n');
    return {
      content: [{ type: 'text', text }],
      structuredContent: { training_examples: estimate.trainingExamples, tokens_per_example: estimate.tokensPerExample, epochs: estimate.epochs, training_tokens: estimate.trainingTokens, estimator_url: estimate.estimatorUrl, ...(rows !== undefined ? { rows } : {}) },
    };
  });

  server.registerTool('chat_with_deployment', {
    title: 'Chat with a deployed model',
    description: `Sends chat messages to a model the person has deployed on Attempts and returns its answer. Uses the workspace API key in ${KEY_VARIABLE}. Up to ${LIMITS.messages} messages, roles system, user and assistant, ${count(LIMITS.messageChars)} characters each and ${count(LIMITS.totalChars)} in total; waits up to two minutes. A deployment that is starting up answers that it is starting, with a retry delay. The deployment is billed for every hour it runs, whether or not it is called.`,
    inputSchema: {
      deployment_id: z.string().regex(DEPLOYMENT_ID).describe('The deployment id from the Deployments page: dep- followed by 24 hex characters.'),
      messages: z.array(z.object({ role: z.enum(ROLES), content: z.string().max(LIMITS.messageChars) }).strict()).min(1).max(LIMITS.messages),
    },
    annotations: { title: 'Chat with a deployed model', readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: true },
  }, async ({ deployment_id, messages }) => {
    try {
      const { content } = await client.chat(deployment_id, messages);
      return { content: [{ type: 'text', text: content }] };
    } catch (error) {
      if (!(error instanceof AttemptsError)) return failure('The request could not be completed.');
      const retry = error.code === 'starting_up' && error.retryAfterSeconds !== null ? ` Retry in ${error.retryAfterSeconds} seconds; requests made while it is starting are not queued.` : '';
      const hint = error.code === 'not_serving' || error.code === 'not_found' ? ' Check the deployment on https://attempts.ai/console?view=deployments.' : '';
      return failure(`${error.message}${retry}${hint}`);
    }
  });

  server.registerTool('get_console_steps', {
    title: 'Get console steps',
    description: 'Returns the exact steps a person takes in the Attempts console for what a workspace API key cannot do today: setup and credits, uploading a dataset, starting a training run, following its status, deploying, stopping a deployment, and managing API keys. Each step has its console page and docs link. Sends nothing.',
    inputSchema: { task: z.enum(CONSOLE_TASKS).default('all').describe('Which steps: setup, upload, train, status, deploy, stop, keys or all.') },
    annotations: { title: 'Get console steps', readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
  }, async ({ task }) => ({ content: [{ type: 'text', text: consoleStepsText(task) }] }));

  return server;
}
