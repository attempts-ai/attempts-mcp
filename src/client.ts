// The one Attempts endpoint a workspace API key can call today: a deployed model's chat completions.
// Limits repeat https://attempts.ai/docs/serving/ and the endpoint's own checks, so a request that would be
// refused is refused here first, before anything is sent.

export const DEFAULT_BASE_URL = 'https://attempts.ai';
export const KEY_VARIABLE = 'ATTEMPTS_API_KEY';
export const DEPLOYMENT_ID = /^dep-[a-f0-9]{24}$/;
const KEY_PATTERN = /^attempts_[A-Za-z0-9_-]{48}$/;
export const ROLES = ['system', 'user', 'assistant'] as const;
export const LIMITS = { messages: 32, messageChars: 8192, totalChars: 32768, requestBytes: 256 * 1024, timeoutMs: 120_000 } as const;

export type Role = (typeof ROLES)[number];
export type ChatMessage = { role: Role; content: string };
export type ChatResult = { content: string };
export type ErrorCode =
  | 'missing_key' | 'invalid_key' | 'invalid_input' | 'unauthorized' | 'not_found' | 'not_serving' | 'too_large'
  | 'starting_up' | 'unavailable' | 'network' | 'timeout' | 'bad_response' | 'refused';

export class AttemptsError extends Error {
  constructor(readonly code: ErrorCode, message: string, readonly status: number | null = null, readonly retryAfterSeconds: number | null = null) {
    super(message);
    this.name = 'AttemptsError';
  }
}

export type ClientOptions = { apiKey: string | undefined; fetchImpl?: typeof fetch; baseUrl?: string };

const CONSOLE_KEYS = 'https://attempts.ai/console?view=keys';
const STATUS_CODES: Record<number, ErrorCode> = { 400: 'invalid_input', 401: 'unauthorized', 403: 'unauthorized', 404: 'not_found', 409: 'not_serving', 413: 'too_large', 415: 'invalid_input', 422: 'invalid_input', 503: 'starting_up' };

export function checkMessages(messages: unknown): ChatMessage[] {
  if (!Array.isArray(messages) || messages.length === 0) throw new AttemptsError('invalid_input', 'Send at least one message.');
  if (messages.length > LIMITS.messages) throw new AttemptsError('invalid_input', `Send at most ${LIMITS.messages} messages in one request.`);
  let total = 0;
  messages.forEach((message, index) => {
    const where = `Message ${index + 1}`;
    if (typeof message !== 'object' || message === null || Array.isArray(message)) throw new AttemptsError('invalid_input', `${where} must be an object with a role and a content.`);
    const keys = Object.keys(message);
    if (keys.some((key) => key !== 'role' && key !== 'content')) throw new AttemptsError('invalid_input', `${where}: only role and content are accepted.`);
    const { role, content } = message as Record<string, unknown>;
    if (!ROLES.includes(role as Role)) throw new AttemptsError('invalid_input', `${where}: the role must be system, user or assistant.`);
    if (typeof content !== 'string') throw new AttemptsError('invalid_input', `${where}: the content must be text.`);
    if (content.length > LIMITS.messageChars) throw new AttemptsError('invalid_input', `${where} is over ${LIMITS.messageChars} characters.`);
    total += content.length;
  });
  if (total > LIMITS.totalChars) throw new AttemptsError('invalid_input', `The messages are over ${LIMITS.totalChars} characters in total.`);
  return messages as ChatMessage[];
}

function errorText(body: unknown): string | null {
  if (typeof body !== 'object' || body === null) return null;
  const { error, detail } = body as Record<string, unknown>;
  if (typeof error === 'string' && error.trim()) return error;
  if (typeof detail === 'string' && detail.trim()) return detail;
  if (Array.isArray(detail)) {
    const parts = detail.map((d) => (typeof d === 'object' && d !== null && typeof (d as { msg?: unknown }).msg === 'string' ? (d as { msg: string }).msg : null)).filter(Boolean);
    if (parts.length) return parts.join('; ');
  }
  return null;
}

function retryAfter(value: string | null): number | null {
  if (value === null || !/^\d{1,6}$/.test(value.trim())) return null;
  return Number(value.trim());
}

export class AttemptsClient {
  private readonly fetchImpl: typeof fetch;
  private readonly baseUrl: string;

  constructor(private readonly options: ClientOptions) {
    this.fetchImpl = options.fetchImpl ?? fetch;
    this.baseUrl = (options.baseUrl ?? DEFAULT_BASE_URL).replace(/\/$/, '');
  }

  private key(): string {
    const key = this.options.apiKey?.trim();
    if (!key) throw new AttemptsError('missing_key', `No API key. Set ${KEY_VARIABLE} in the environment this server runs in, to a workspace API key created at ${CONSOLE_KEYS}.`);
    if (!KEY_PATTERN.test(key)) throw new AttemptsError('invalid_key', `${KEY_VARIABLE} does not look like an Attempts workspace API key (they start with attempts_). Copy it again from ${CONSOLE_KEYS}.`);
    return key;
  }

  async chat(deploymentId: string, messages: ChatMessage[]): Promise<ChatResult> {
    const key = this.key();
    if (typeof deploymentId !== 'string' || !DEPLOYMENT_ID.test(deploymentId)) {
      throw new AttemptsError('invalid_input', 'The deployment id is dep- followed by 24 lowercase hex characters, as shown on the Deployments page.');
    }
    const body = JSON.stringify({ messages: checkMessages(messages) });
    if (Buffer.byteLength(body) > LIMITS.requestBytes) throw new AttemptsError('too_large', 'The request is over 256 KB.');

    let response: Response;
    try {
      response = await this.fetchImpl(`${this.baseUrl}/api/inference/deployments/${deploymentId}/chat/completions`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json', Accept: 'application/json' },
        body,
        redirect: 'error',
        signal: AbortSignal.timeout(LIMITS.timeoutMs),
      });
    } catch (error) {
      const name = (error as { name?: string } | null)?.name;
      if (name === 'TimeoutError' || name === 'AbortError') throw new AttemptsError('timeout', 'The model did not answer within two minutes.');
      throw new AttemptsError('network', 'Could not reach attempts.ai. Check the network connection and retry.');
    }

    const raw = await response.text().catch(() => '');
    let parsed: unknown = null;
    try { parsed = raw ? JSON.parse(raw) : null; } catch { parsed = null; }

    if (!response.ok) {
      const status = response.status;
      const code = STATUS_CODES[status] ?? (status >= 500 ? 'unavailable' : 'refused');
      const fallback = status >= 500 ? 'Inference is temporarily unavailable. Please try again.' : `The request was refused (HTTP ${status}).`;
      throw new AttemptsError(code, errorText(parsed) ?? fallback, status, status === 503 ? retryAfter(response.headers.get('retry-after')) : null);
    }

    const content = (parsed as { choices?: { message?: { content?: unknown } }[] } | null)?.choices?.[0]?.message?.content;
    if (typeof content !== 'string') throw new AttemptsError('bad_response', 'The endpoint answered in an unexpected shape.', response.status);
    return { content };
  }
}
