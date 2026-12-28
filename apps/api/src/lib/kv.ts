import { createHash } from 'node:crypto';
import './env';
import { failFastRedis as kv } from './redis';

/**
 * Small shared state: counters, a cache and idempotency keys. It lives in Redis so that several
 * copies of this server agree with each other.
 */

/** Keeps secrets and long user input out of Redis key names. */
export const digest = (value: string) => createHash('sha256').update(value).digest('base64url');

const MAX_LOCAL = 10_000;
const local = new Map<string, { count: number; resetAt: number }>();

function hitLocally(key: string, windowMs: number) {
  const now = Date.now();
  let seen = local.get(key);
  if (!seen || now >= seen.resetAt) {
    local.delete(key);
    // Maps keep insertion order, so this drops the oldest.
    if (local.size >= MAX_LOCAL) local.delete(local.keys().next().value!);
    seen = { count: 0, resetAt: now + windowMs };
    local.set(key, seen);
  }
  seen.count += 1;
  return { count: seen.count, resetMs: seen.resetAt - now };
}

/**
 * Counts one use of `key` in a fixed window that starts with the first use.
 * Without Redis it counts in this process, so limits still hold, just per server.
 */
export async function hit(key: string, windowMs: number): Promise<{ count: number; resetMs: number }> {
  try {
    const results = await kv.multi().set(key, 0, 'PX', windowMs, 'NX').incr(key).pttl(key).exec();
    const failed = results?.find(([err]) => err);
    if (!results || failed) throw failed?.[0] ?? new Error('Redis dropped the transaction');
    return { count: Number(results[1][1]), resetMs: Math.max(0, Number(results[2][1])) };
  } catch {
    return hitLocally(key, windowMs);
  }
}

export async function forget(key: string): Promise<void> {
  local.delete(key);
  await kv.del(key).catch(() => {});
}

/** A cache miss and an unreachable cache look the same: the caller reads the database. */
export async function readCache<T>(key: string): Promise<T | null> {
  try {
    const text = await kv.get(key);
    return text === null ? null : (JSON.parse(text) as T);
  } catch {
    return null;
  }
}

export async function writeCache(key: string, value: unknown, ttlMs: number): Promise<void> {
  await kv.set(key, JSON.stringify(value), 'PX', ttlMs).catch(() => {});
}

const PENDING = 'pending';

/**
 * Claims an idempotency key. Returns null if this is the first request to use it, or else what
 * the first one stored (`pending` while it is still being handled). Throws if Redis is down.
 */
export async function claim(key: string, ttlMs: number): Promise<string | null> {
  if (await kv.set(key, PENDING, 'PX', ttlMs, 'NX')) return null;
  return (await kv.get(key)) ?? PENDING;
}
export const isPending = (value: string) => value === PENDING;

export async function settleClaim(key: string, value: string, ttlMs: number): Promise<void> {
  await kv.set(key, value, 'PX', ttlMs);
}
