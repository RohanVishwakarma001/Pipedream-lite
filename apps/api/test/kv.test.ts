import { randomUUID } from 'node:crypto';
import { Queue, Worker } from 'bullmq';
import { afterAll, describe, expect, it, vi } from 'vitest';

// CI runs these against a real Redis too (TEST_REDIS_URL), because the stand-in only imitates one.
const REAL = process.env.TEST_REDIS_URL;
if (!REAL) vi.doMock('ioredis', async () => ({ default: (await import('./fakeRedis')).default }));
process.env.REDIS_URL = REAL ?? 'redis://127.0.0.1:1';
process.env.BETTER_AUTH_SECRET = 'test-secret-that-is-at-least-32-characters';

const { claim, forget, hit, isPending, readCache, settleClaim, writeCache } = await import('../src/lib/kv');
const { failFastRedis, redis } = await import('../src/lib/redis');
await vi.waitFor(() => expect(failFastRedis.status).toBe('ready'), 5_000);
afterAll(() => {
  redis.disconnect();
  failFastRedis.disconnect();
});

const key = () => `test:${randomUUID()}`;
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

describe('shared state', () => {
  it('counts within a window, then starts again', async () => {
    const k = key();
    const counts = await Promise.all([1, 2, 3].map(() => hit(k, 300)));
    expect(counts.map((c) => c.count).sort()).toEqual([1, 2, 3]);
    expect(counts[0].resetMs).toBeGreaterThan(0);
    expect(counts[0].resetMs).toBeLessThanOrEqual(300);
    // Counted in Redis, not by the in-process fallback.
    expect(await failFastRedis.get(k)).toBe('3');
    await wait(400);
    expect((await hit(k, 300)).count).toBe(1);
    await forget(k);
    expect((await hit(k, 300)).count).toBe(1);
  });

  it('caches values until they expire or are forgotten', async () => {
    const k = key();
    expect(await readCache(k)).toBeNull();
    await writeCache(k, { a: [1] }, 200);
    expect(await readCache(k)).toEqual({ a: [1] });
    await wait(300);
    expect(await readCache(k)).toBeNull();
    await writeCache(k, 1, 10_000);
    await forget(k);
    expect(await readCache(k)).toBeNull();
  });

  it('gives an idempotency key to one request only', async () => {
    const k = key();
    const claims = await Promise.all([claim(k, 5_000), claim(k, 5_000), claim(k, 5_000)]);
    expect(claims.filter((c) => c === null)).toHaveLength(1);
    expect(claims.filter((c) => c !== null && isPending(c))).toHaveLength(2);
    await settleClaim(k, 'run_1', 5_000);
    expect(await claim(k, 5_000)).toBe('run_1');
    await forget(k);
  });
});

describe.runIf(REAL)('job queue on a real Redis', () => {
  it('delivers a job sent over the fail-fast connection', async () => {
    const name = `test-${randomUUID()}`;
    const queue = new Queue(name, { connection: failFastRedis });
    const seen: unknown[] = [];
    const worker = new Worker(name, async (job) => void seen.push(job.data), { connection: redis });
    await queue.add('run', { a: 1 });
    await vi.waitFor(() => expect(seen).toEqual([{ a: 1 }]), 5_000);
    await worker.close();
    await queue.obliterate({ force: true });
    await queue.close();
  });
});
