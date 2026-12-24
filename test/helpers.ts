// Test helpers: a recording fake for fetch, so no test ever reaches the network.
export type Call = { url: string; init: RequestInit };

export function fakeFetch(respond: (call: Call) => Response | Promise<Response>) {
  const calls: Call[] = [];
  const fetchImpl = async (input: string | URL | Request, init: RequestInit = {}) => {
    const call = { url: String(input), init };
    calls.push(call);
    return respond(call);
  };
  return { calls, fetchImpl: fetchImpl as typeof fetch };
}

export const json = (body: unknown, status = 200, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json', ...headers } });

export const KEY = `attempts_${'a'.repeat(48)}`;
export const DEPLOYMENT = `dep-${'0'.repeat(24)}`;

/** Words that must never appear in anything a customer or an agent sees. */
export const BANNED = [/fireworks/i, /together/i, /azure/i, /foundry/i, /bedrock/i, /vertex/i, /runpod/i, /replicate/i, /cloud run/i, /\bgcp\b/i, /\baws\b/i, /modal\b/i];
