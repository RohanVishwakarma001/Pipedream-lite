import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { verifyHmacSha256 } from '../signature';
import { defineTrigger } from '../types';

export const webhook = defineTrigger({
  kind: 'trigger',
  type: 'core.webhook',
  delivery: 'per_workflow',
  name: 'Webhook',
  icon: 'webhook',
  description: 'Runs when any app sends a request to your URL',
  config: z.object({}),
  setupGuide: 'Send a POST request to the URL shown here. If you set a secret, sign the raw body with '
    + 'HMAC-SHA256 and send the hex digest in X-Signature. Send an Idempotency-Key header to make retries safe.',
  sampleOutput: { event: 'webhook', payload: { hello: 'world' } },

  // The secret is optional here because the URL itself is unguessable.
  verify: ({ raw, headers, secret }) => {
    if (secret === null) return true;
    const given = headers['x-signature'];
    return verifyHmacSha256(raw, secret, typeof given === 'string' ? given.replace(/^sha256=/, '') : given, 'hex');
  },

  parse({ raw, headers }) {
    const key = headers['idempotency-key'];
    return {
      // Never derived from the body: two identical payloads can both be real.
      dedupeKey: typeof key === 'string' && key.length > 0 ? `key:${key.slice(0, 255)}` : `auto:${randomUUID()}`,
      output: { event: 'webhook', payload: parseBody(raw.toString('utf8'), headers['content-type'] ?? '') },
    };
  },
});

function parseBody(text: string, contentType: string): unknown {
  if (text === '') return {};
  if (/^application\/x-www-form-urlencoded/i.test(contentType)) return Object.fromEntries(new URLSearchParams(text));
  if (/^application\/(?:[\w.-]+\+)?json/i.test(contentType)) return JSON.parse(text);
  try {
    return JSON.parse(text);
  } catch {
    return text;
  }
}
