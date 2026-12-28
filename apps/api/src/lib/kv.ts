import { createHash, randomUUID } from 'node:crypto';
import './env';
import { failFastRedis as kv } from './redis';

/**
 * Small shared state: counters, a cache and locks. It lives in Redis so that several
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

const RETRY_MS = 2_000;

/** Deletes a key. If Redis is down, it can keep trying in the background for `retryForMs`. */
export async function forget(key: string, retryForMs = 0): Promise<void> {
  local.delete(key);
  const until = Date.now() + retryForMs;
  const remove = () => kv.del(key).then(() => true, () => false);
  if ((await remove()) || retryForMs === 0) return;
  const timer = setInterval(async () => {
    if ((await remove()) || Date.now() > until) clearInterval(timer);
  }, RETRY_MS);
  timer.unref();
}

const generationKey = (key: string) => `${key}:generation`;
/** Longer than any lookup could take. */
const GENERATION_MS = 60 * 60_000;

/**
 * Returns the cached value, or loads and caches it. Each entry carries the generation that was current
 * before it was loaded, so a slow lookup can't bring back a value that was invalidated meanwhile.
 * Nulls aren't cached. Without Redis it always loads.
 */
export async function cached<T>(key: string, ttlMs: number, load: () => Promise<T | null>): Promise<T | null> {
  let generation: string;
  try {
    const [text, current] = await kv.mget(key, generationKey(key));
    generation = current ?? '';
    const entry = text ? (JSON.parse(text) as { generation: string; value: T }) : null;
    if (entry?.generation === generation) return entry.value;
  } catch {
    return load();
  }
  const value = await load();
  if (value !== null) await kv.set(key, JSON.stringify({ generation, value }), 'PX', ttlMs).catch(() => {});
  return value;
}

export async function invalidate(key: string): Promise<void> {
  await kv.set(generationKey(key), randomUUID(), 'PX', GENERATION_MS).catch(() => {});
}

/** Takes a lock that expires by itself. Throws if Redis is down, so two callers never both get it. */
export async function lock(key: string, ttlMs: number): Promise<boolean> {
  return (await kv.set(key, '1', 'PX', ttlMs, 'NX')) !== null;
}
