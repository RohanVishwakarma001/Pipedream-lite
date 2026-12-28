import { createHmac } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { webhook } from '../src/index';

const raw = Buffer.from('{"a":1}');
const sign = (secret: string) => createHmac('sha256', secret).update(raw).digest('hex');
const parse = (body: string, headers = {}) => webhook.parse({ raw: Buffer.from(body), headers, config: {} })!;

describe('generic webhook', () => {
  it('requires a correct signature once a secret is set', () => {
    const verify = (secret: string | null, signature?: string) =>
      webhook.verify({ raw, secret, headers: signature === undefined ? {} : { 'x-signature': signature } });
    expect(verify(null)).toBe(true);
    expect(verify('s', sign('s'))).toBe(true);
    expect(verify('s', `sha256=${sign('s')}`)).toBe(true);
    expect(verify('s', sign('other'))).toBe(false);
    expect(verify('s', '')).toBe(false);
    expect(verify('s')).toBe(false);
    expect(verify('', sign(''))).toBe(false);
  });

  it('reads JSON, forms, text and empty bodies', () => {
    expect(parse('{"a":1}', { 'content-type': 'application/json; charset=utf-8' }).output.payload).toEqual({ a: 1 });
    expect(parse('{"a":1}').output.payload).toEqual({ a: 1 });
    expect(parse('a=1&b=x+y', { 'content-type': 'application/x-www-form-urlencoded' }).output.payload).toEqual({ a: '1', b: 'x y' });
    expect(parse('hello').output.payload).toBe('hello');
    expect(parse('').output.payload).toEqual({});
    expect(() => parse('{bad', { 'content-type': 'application/json' })).toThrow();
  });

  it('dedupes only on an explicit key', () => {
    expect(parse('x', { 'idempotency-key': 'k' }).dedupeKey).toBe(parse('y', { 'idempotency-key': 'k' }).dedupeKey);
    expect(parse('x').dedupeKey).not.toBe(parse('x').dedupeKey);
  });
});
