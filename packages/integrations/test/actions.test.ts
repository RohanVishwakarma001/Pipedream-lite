import { AmbiguousError, PermanentError, RetryableError } from '@app/core';
import { describe, expect, it, vi } from 'vitest';
import type { z } from 'zod';
import { delay, filter, httpRequest, parseRetryAfter, retrySafetyOf, type ActionNode } from '../src/index';

const run = <I extends z.ZodType>(action: ActionNode<I>, input: z.input<I>, extra: { fetch?: typeof fetch; queuedAt?: Date } = {}) =>
  action.run({
    input: action.input.parse(input), credentials: null, idempotencyKey: 'k', queuedAt: new Date(),
    signal: new AbortController().signal, fetch: () => { throw new Error('no network'); }, ...extra,
  });

describe('HTTP request', () => {
  const reply = (body: string | null, init?: ResponseInit) => vi.fn<typeof fetch>(async () => new Response(body, init));
  const url = 'https://api.test/x';

  it('sends JSON or text and returns the parsed reply', async () => {
    const fetch = reply('{"id":7}', { headers: { 'content-type': 'application/json', 'set-cookie': 's=1' } });
    expect(await run(httpRequest, { method: 'POST', url, body: { a: 'क' } }, { fetch }))
      .toEqual({ output: { status: 200, headers: { 'content-type': 'application/json' }, body: { id: 7 } } });
    const init = fetch.mock.calls[0]![1]!;
    expect(init.body).toBe('{"a":"क"}');
    expect(new Headers(init.headers).get('content-type')).toBe('application/json');

    await run(httpRequest, { method: 'POST', url, body: '<x/>', headers: { 'Content-Type': 'text/xml' } }, { fetch });
    expect(fetch.mock.calls[1]![1]!.body).toBe('<x/>');
  });

  it.each([
    [429, RetryableError], [500, AmbiguousError], [503, AmbiguousError], [408, AmbiguousError],
    [400, PermanentError], [404, PermanentError], [304, PermanentError],
  ])('turns HTTP %i into the right kind of error', async (status, kind) => {
    const fetch = reply(status === 304 ? null : 'why', { status });
    await expect(run(httpRequest, { url }, { fetch })).rejects.toBeInstanceOf(kind);
  });

  it('rejects bad headers and bodies before sending, without echoing values', async () => {
    const fetch = reply('');
    await expect(run(httpRequest, { url, headers: { Authorization: 'se\ncret' } }, { fetch })).rejects.toThrow(/^Invalid header "Authorization"$/);
    await expect(run(httpRequest, { url, headers: { Host: 'x' } }, { fetch })).rejects.toThrow('cannot be set');
    await expect(run(httpRequest, { url, body: 'x' }, { fetch })).rejects.toThrow('cannot have a body');
    expect(fetch).not.toHaveBeenCalled();
  });

  it('is only repeated for methods that are safe to repeat', () => {
    const safety = (method: string) => retrySafetyOf(httpRequest as ActionNode, { method });
    expect(['GET', 'HEAD', 'PUT', 'DELETE'].map(safety)).toEqual(Array(4).fill('safe'));
    expect(['POST', 'PATCH'].map(safety)).toEqual(['unsafe', 'unsafe']);
  });

  it('hides secrets in logged input but keeps the method for the sweeper', () => {
    const logged = httpRequest.redactInput!(httpRequest.input.parse({
      method: 'POST', url: `${url}?api_key=abc&page=2`, headers: { Authorization: 'Bearer abc', 'X-Api-Key': 'abc', Accept: '*/*' },
    }));
    expect(JSON.stringify(logged)).not.toContain('abc');
    expect(logged).toMatchObject({ method: 'POST', headers: { Accept: '*/*' }, url: expect.stringContaining('page=2') });
  });

  it('reads Retry-After in both forms', () => {
    const parse = (v?: string) => parseRetryAfter(new Headers(v ? { 'retry-after': v } : {}), Date.UTC(2026, 0, 1));
    expect([parse('120'), parse('Thu, 01 Jan 2026 00:00:30 GMT'), parse('soon'), parse()]).toEqual([120_000, 30_000, undefined, undefined]);
  });
});

describe('Filter', () => {
  const passes = async (field: unknown, operator: string, value?: unknown) =>
    ((await run(filter, { rules: [{ field, operator: operator as 'eq', value }] })) as { branch: string }).branch === 'true';

  it.each([
    [500, 'eq', '500', true], ['500', 'eq', 500, true], [500, 'eq', '500.00', true], ['0500', 'eq', '500', false],
    [true, 'eq', 'true', true], [null, 'eq', '0', false], [null, 'neq', 'x', true], ['a', 'neq', 'a', false],
    ['upi,card', 'contains', 'upi', true], [['upi', 'card'], 'contains', 'card', true], [['a1'], 'contains', 'a', false],
    [null, 'contains', '', false], [null, 'not_contains', 'x', true], ['+9198', 'starts_with', '+91', true],
    ['a.pdf', 'ends_with', '.pdf', true], ['1000', 'gt', '999', true], [5, 'gte', 5, true], [5, 'lt', '10', true],
    [6, 'lte', 5, false], [null, 'gt', 1, false], [null, 'is_empty', undefined, true], ['', 'is_empty', undefined, true],
    [[], 'is_empty', undefined, true], [0, 'is_empty', undefined, false], [false, 'is_not_empty', undefined, true],
  ])('%j %s %j → %s', async (field, op, value, expected) => {
    expect(await passes(field, op, value)).toBe(expected);
  });

  it('combines rules with all or any', async () => {
    const rules = [{ field: 1, operator: 'eq' as const, value: 1 }, { field: 1, operator: 'eq' as const, value: 2 }];
    expect(await run(filter, { match: 'all', rules })).toEqual({ output: { passed: false }, branch: 'false' });
    expect(await run(filter, { match: 'any', rules })).toEqual({ output: { passed: true }, branch: 'true' });
  });

  it('fails loudly when comparing the size of something that is not a number', async () => {
    await expect(passes('abc', 'gt', 1)).rejects.toThrow('"abc" is not a number');
  });
});

describe('Delay', () => {
  it('waits from the time the step became ready, then finishes', async () => {
    const queuedAt = new Date(Date.now() - 60_000);
    expect(await run(delay, { amount: '5', unit: 'minutes' }, { queuedAt })).toEqual({ waitUntil: new Date(queuedAt.getTime() + 300_000) });
    expect(await run(delay, { amount: 30, unit: 'seconds' }, { queuedAt })).toHaveProperty('output');
  });

  it('accepts at most 30 days', () => {
    expect(delay.input.safeParse({ amount: 30, unit: 'days' }).success).toBe(true);
    expect(delay.input.safeParse({ amount: 31, unit: 'days' }).success).toBe(false);
    expect(delay.input.safeParse({ amount: 0, unit: 'days' }).success).toBe(false);
  });
});
