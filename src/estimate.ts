// Training-token arithmetic, the same as https://attempts.ai/tools/fine-tuning-cost-estimator/:
// training tokens = training examples x tokens per example x epochs. No rate is written here: rates are per model
// and live on https://attempts.ai/models/, and the console shows the planning estimate before a run starts.
import { readFile } from 'node:fs/promises';
import { checkPath } from 'jsonl-dataset-checker/node';
import { resolveFields, type CheckerFields } from 'jsonl-dataset-checker';

export const ESTIMATOR_URL = 'https://attempts.ai/tools/fine-tuning-cost-estimator/';
export const CHARACTERS_PER_TOKEN = 4;
export const TRAINING_SHARE = 0.7;
export const LIMITS = { examples: [1, 10_000_000], tokens: [1, 1_000_000], epochs: [1, 20] } as const;
const MODEL_ID = /^[a-z0-9][a-z0-9._-]{0,99}$/i;

export type CountEstimate = { trainingExamples: number; tokensPerExample: number; epochs: number; trainingTokens: number; estimatorUrl: string };
export type FileEstimate = CountEstimate & { rows: number; characters: number };

function whole(name: string, value: number, [min, max]: readonly [number, number]) {
  if (!Number.isSafeInteger(value) || value < min || value > max) throw new RangeError(`${name} must be a whole number from ${min.toLocaleString('en-US')} to ${max.toLocaleString('en-US')}.`);
}

export function estimatorUrl({ examples, tokens, epochs, model }: { examples: number; tokens: number; epochs: number; model?: string }): string {
  const params = new URLSearchParams({ examples: String(examples), tokens: String(tokens), epochs: String(epochs) });
  if (model && MODEL_ID.test(model)) params.set('model', model);
  return `${ESTIMATOR_URL}?${params}`;
}

export function estimateFromCounts({ examples, tokensPerExample, epochs, model }: { examples: number; tokensPerExample: number; epochs: number; model?: string }): CountEstimate {
  whole('Examples', examples, LIMITS.examples);
  whole('Tokens per example', tokensPerExample, LIMITS.tokens);
  whole('Epochs', epochs, LIMITS.epochs);
  return {
    trainingExamples: examples, tokensPerExample, epochs,
    trainingTokens: examples * tokensPerExample * epochs,
    estimatorUrl: estimatorUrl({ examples, tokens: tokensPerExample, epochs, model }),
  };
}

const textLength = (value: unknown): number => (typeof value === 'string' ? value.length : value === undefined || value === null ? 0 : JSON.stringify(value).length);

/** Characters of training text in one accepted row: input and expected, or every message's content and tool calls. */
function rowCharacters(row: Record<string, unknown>, fields: CheckerFields): number {
  if (Array.isArray(row.messages)) {
    return row.messages.reduce((sum: number, m: Record<string, unknown>) => sum + textLength(m.content) + textLength(m.tool_calls), 0);
  }
  return textLength(row[fields.input]) + textLength(row[fields.expected]);
}

export async function estimateFromFile(path: string, { epochs, model, fields: rawFields }: { epochs: number; model?: string; fields?: Partial<CheckerFields> }): Promise<FileEstimate> {
  whole('Epochs', epochs, LIMITS.epochs);
  const fields = resolveFields(rawFields);
  const check = await checkPath(path, fields);
  if (!check.accepted) throw new Error(`The file does not pass the dataset checks (${check.problemCount} problem${check.problemCount === 1 ? '' : 's'}). Run validate_dataset on it and fix them first.`);
  const text = await readFile(path, 'utf8');
  let rows = 0;
  let characters = 0;
  for (const line of text.split(/\r\n|\r|\n/)) {
    if (!line.trim()) continue;
    rows += 1;
    characters += rowCharacters(JSON.parse(line) as Record<string, unknown>, fields);
  }
  const tokensPerExample = Math.max(1, Math.ceil(characters / rows / CHARACTERS_PER_TOKEN));
  const trainingExamples = Math.max(1, Math.ceil(rows * TRAINING_SHARE));
  return { rows, characters, ...estimateFromCounts({ examples: trainingExamples, tokensPerExample, epochs, model }) };
}
