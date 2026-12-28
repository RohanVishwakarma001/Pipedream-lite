import { randomUUID } from 'node:crypto';
import { Queue, Worker } from 'bullmq';
import { afterAll, describe, expect, it, vi } from 'vitest';

// CI runs these against a real Redis too (TEST_REDIS_URL), because the stand-in only imitates one.
const REAL = process.env.TEST_REDIS_URL;
if (!REAL) vi.doMock('ioredis', async () => ({ default: (await import('./fakeRedis')).default }));
process.env.REDIS_URL = REAL ?? 'redis://127.0.0.1:1';
process.env.BETTER_AUTH_SECRET = 'test-secret-that-is-at-least-32-characters';

const { cached, forget, hit, invalidate, lock } = await import('../src/lib/kv');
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

  it('caches values until they expire or are invalidated', async () => {
    const k = key();
    let value: number | null = null;
    const read = () => cached(k, 200, async () => value);
    expect(await read()).toBeNull();
    value = 1;
    expect(await read()).toBe(1); // nulls aren't cached
    value = 2;
    expect(await read()).toBe(1);
    await wait(300);
    expect(await read()).toBe(2);
    value = 3;
    await invalidate(k);
    expect(await read()).toBe(3);
  });

  it('ignores a slow lookup that began before the value was invalidated', async () => {
    const k = key();
    const slow = cached(k, 5_000, async () => {
      await invalidate(k); // a deploy lands while the old version is being read
      return 'old';
    });
    expect(await slow).toBe('old');
    expect(await cached(k, 5_000, async () => 'new')).toBe('new');
    expect(await cached(k, 5_000, async () => 'newer')).toBe('new');
  });

  it('gives a lock to one caller, and to nobody when Redis is down', async () => {
    const k = key();
    const got = await Promise.all([lock(k, 5_000), lock(k, 5_000), lock(k, 5_000)]);
    expect(got.filter(Boolean)).toHaveLength(1);
    await forget(k);
    expect(await lock(k, 5_000)).toBe(true);
    const set = vi.spyOn(failFastRedis, 'set').mockRejectedValueOnce(new Error('down'));
    await expect(lock(key(), 5_000)).rejects.toThrow('down');
    set.mockRestore();
  });

  it('deletes a key once Redis is back, if asked to keep trying', async () => {
    const k = key();
    await hit(k, 60_000);
    const del = vi.spyOn(failFastRedis, 'del').mockRejectedValueOnce(new Error('down'));
    await forget(k, 60_000);
    expect(await failFastRedis.get(k)).toBe('1');
    del.mockRestore();
    await vi.waitFor(async () => expect(await failFastRedis.get(k)).toBeNull(), { timeout: 5_000, interval: 200 });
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
