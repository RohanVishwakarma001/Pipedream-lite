import { AmbiguousError, PermanentError, RetryableError } from '@app/core';
import { z } from 'zod';
import { parseRetryAfter } from '../retry-after';
import { defineAction } from '../types';

const SECRET_NAME = /auth|cookie|key|pass|secret|sign|token/i;
/** Set by the HTTP client itself. */
const RESERVED_HEADERS = new Set(['connection', 'content-length', 'host', 'transfer-encoding']);
const REPEATABLE_METHODS = new Set(['GET', 'HEAD', 'PUT', 'DELETE']);
const MAX_ERROR_BODY = 300;

export const httpRequest = defineAction()({
  kind: 'action',
  type: 'core.http',
  name: 'HTTP request',
  icon: 'globe',
  description: 'Calls any API',
  retrySafety: 'unsafe',
  retrySafetyFor: ({ method }) => (REPEATABLE_METHODS.has(method) ? 'safe' : 'unsafe'),
  billable: true,
  timeoutMs: 30_000,
  input: z.object({
    method: z.enum(['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'HEAD']).default('GET'),
    url: z.string().min(1),
    headers: z.record(z.string(), z.coerce.string()).default({}),
    /** Text is sent as it is; anything else is sent as JSON. */
    body: z.unknown().optional(),
  }),
  sampleOutput: { status: 200, headers: { 'content-type': 'application/json' }, body: { ok: true } },

  redactInput: ({ url, headers, ...rest }) => ({
    ...rest,
    url: redactUrl(url),
    headers: Object.fromEntries(Object.entries(headers).map(([k, v]) => [k, SECRET_NAME.test(k) ? '***' : v])),
  }),

  async run({ input, fetch, signal }) {
    const headers = buildHeaders(input.headers);
    const hasBody = input.body !== undefined && input.body !== null && input.body !== '';
    if (hasBody && (input.method === 'GET' || input.method === 'HEAD')) {
      throw new PermanentError(`${input.method} requests cannot have a body`);
    }
    if (hasBody && typeof input.body !== 'string' && !headers.has('content-type')) {
      headers.set('content-type', 'application/json');
    }

    // fetch reports network problems as StepErrors, so there is nothing to translate here.
    const response = await fetch(input.url, {
      method: input.method, headers, signal,
      ...(hasBody ? { body: typeof input.body === 'string' ? input.body : JSON.stringify(input.body) } : {}),
    });
    const text = await response.text();

    if (!response.ok) {
      const message = `HTTP ${response.status}${text ? `: ${text.slice(0, MAX_ERROR_BODY)}` : ''}`;
      const retryAfterMs = parseRetryAfter(response.headers);
      if (response.status === 429) throw new RetryableError(message, { retryAfterMs });
      // The server may have done the work before failing.
      if (response.status >= 500 || response.status === 408) throw new AmbiguousError(message);
      throw new PermanentError(message);
    }

    response.headers.delete('set-cookie');
    return {
      output: {
        status: response.status,
        headers: Object.fromEntries(response.headers),
        body: parseBody(text, response.headers.get('content-type') ?? ''),
      },
    };
  },
});

function buildHeaders(input: Record<string, string>): Headers {
  const headers = new Headers();
  for (const [name, value] of Object.entries(input)) {
    if (RESERVED_HEADERS.has(name.trim().toLowerCase())) throw new PermanentError(`The header "${name}" cannot be set`);
    try {
      headers.set(name, value);
    } catch {
      throw new PermanentError(`Invalid header "${name}"`); // the value may be a secret
    }
  }
  return headers;
}

function parseBody(text: string, contentType: string): unknown {
  if (!/\bjson\b/i.test(contentType)) return text;
  try {
    return JSON.parse(text);
  } catch {
    return text;
  }
}

function redactUrl(value: string): string {
  const url = URL.parse(value);
  if (!url) return value;
  for (const name of new Set(url.searchParams.keys())) {
    if (SECRET_NAME.test(name)) url.searchParams.set(name, '***');
  }
  return url.href;
}
