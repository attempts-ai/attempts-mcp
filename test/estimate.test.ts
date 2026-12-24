import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { estimateFromCounts, estimateFromFile, estimatorUrl } from '../src/estimate.js';

const fixture = (name: string) => fileURLToPath(new URL(`../../test/fixtures/${name}`, import.meta.url));

test('training tokens are examples x tokens per example x epochs, as on the cost estimator', () => {
  const result = estimateFromCounts({ examples: 1000, tokensPerExample: 500, epochs: 3 });
  assert.equal(result.trainingTokens, 1_500_000);
  assert.equal(result.estimatorUrl, 'https://attempts.ai/tools/fine-tuning-cost-estimator/?examples=1000&tokens=500&epochs=3');
});

test('epochs outside 1 to 20 and non-whole counts are refused', () => {
  for (const bad of [{ examples: 10, tokensPerExample: 10, epochs: 0 }, { examples: 10, tokensPerExample: 10, epochs: 21 },
    { examples: 1.5, tokensPerExample: 10, epochs: 1 }, { examples: 10, tokensPerExample: 0, epochs: 1 }]) {
    assert.throws(() => estimateFromCounts(bad), /whole number/);
  }
});

test('the estimator link carries the model id only when it looks like a product id', () => {
  assert.match(estimatorUrl({ examples: 1, tokens: 2, epochs: 3, model: 'llama-3-8b' }), /&model=llama-3-8b$/);
  assert.doesNotMatch(estimatorUrl({ examples: 1, tokens: 2, epochs: 3, model: 'bad id&x=1' }), /model=/);
});

test('a file estimate counts the text in each row at about 4 characters per token and the 70% training split', async () => {
  const result = await estimateFromFile(fixture('good.jsonl'), { epochs: 2 });
  assert.equal(result.rows, 4);
  assert.ok(result.tokensPerExample > 0);
  assert.equal(result.trainingExamples, 3); // 70% of 4 rows, rounded up
  assert.equal(result.trainingTokens, result.trainingExamples * result.tokensPerExample * 2);
  assert.match(result.estimatorUrl, /examples=3&tokens=\d+&epochs=2/);
});

test('a file estimate refuses a file the checker does not accept, and says to validate it first', async () => {
  await assert.rejects(estimateFromFile(fixture('broken.jsonl'), { epochs: 1 }), /validate_dataset/);
});
