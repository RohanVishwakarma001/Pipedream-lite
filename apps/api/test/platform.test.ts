import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { startTestDatabase } from './support';

const queue = vi.hoisted(() => ({ jobs: [] as any[], ids: new Set<string>(), fail: false, onAdd: null as null | ((job: any) => Promise<void>) }));
vi.mock('bullmq', () => ({
  Queue: class {
    on() {}
    async add(_name: string, job: unknown, opts: { jobId: string }) {
      if (queue.fail) throw new Error('queue down');
      if (!queue.ids.has(opts.jobId)) queue.jobs.push(job); // like BullMQ
      queue.ids.add(opts.jobId);
      await queue.onAdd?.(job);
    }
  },
  Worker: class {},
}));
vi.mock('ioredis', async () => ({ default: (await import('./fakeRedis')).default }));

let base: string;
let server: http.Server;
let stopDatabase: () => Promise<void>;
let prisma: typeof import('../src/lib/prisma').prisma;
let cookie: string;

beforeAll(async () => {
  stopDatabase = await startTestDatabase();
  process.env.WEBHOOKS_PER_MINUTE = '20';
  ({ prisma } = await import('../src/lib/prisma'));
  const { createApp } = await import('../src/app');
  server = http.createServer(createApp());
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const res = await call('/api/auth/sign-up/email', {
    body: { name: 'T', email: 'platform@example.com', password: 'correct horse battery' },
  });
  cookie = res.headers.getSetCookie().map((c) => c.split(';')[0]).join('; ');
}, 60_000);

afterAll(async () => {
  server?.close();
  await prisma?.$disconnect();
  await stopDatabase?.();
}, 30_000);

function call(path: string, init: { method?: string; body?: unknown; headers?: Record<string, string> } = {}) {
  return fetch(base + path, {
    method: init.method ?? (init.body ? 'POST' : 'GET'),
    headers: { origin: 'http://localhost:3000', cookie: cookie ?? '', 'content-type': 'application/json', ...init.headers },
    body: init.body ? JSON.stringify(init.body) : undefined,
  });
}

const node = (name: string) => ({ id: 'n1', type: 'webhook_trigger', name, config: {}, position: { x: 0, y: 0 } });

async function deployed(name = 'Orders') {
  const p = await (await call('/api/pipelines', { body: { name, nodes: [node('v1')], edges: [] } })).json();
  expect((await call(`/api/pipelines/${p.id}/deploy`, { method: 'POST' })).status).toBe(200);
  return p as { id: string; webhookKey: string; versions: Array<{ id: string }> };
}

describe('webhooks', () => {
  it('runs what was deployed last, although the lookup is cached', async () => {
    const p = await deployed();
    const ranNode = async () => {
      expect((await call(`/webhook/${p.webhookKey}`, { body: { a: 1 } })).status).toBe(200);
      return queue.jobs.at(-1).nodes[0].name;
    };
    expect(await ranNode()).toBe('v1');

    // Proves the cache is in use: a change behind the API's back isn't seen.
    const find = vi.spyOn(prisma.pipeline, 'findUnique');
    expect(await ranNode()).toBe('v1');
    expect(find).not.toHaveBeenCalled();
    find.mockRestore();

    await call(`/api/pipelines/${p.id}`, { method: 'PUT', body: { name: 'Orders', nodes: [node('v2')], edges: [] } });
    expect(await ranNode()).toBe('v1'); // saved, not deployed
    await call(`/api/pipelines/${p.id}/deploy`, { method: 'POST' });
    expect(await ranNode()).toBe('v2');
    await call(`/api/pipelines/${p.id}/rollback/${p.versions[0].id}`, { method: 'POST' });
    expect(await ranNode()).toBe('v1');
    await call(`/api/pipelines/${p.id}`, { method: 'DELETE' });
    expect((await call(`/webhook/${p.webhookKey}`, { body: {} })).status).toBe(404);
  });

  it('starts one run per Idempotency-Key, also when the retries arrive together', async () => {
    const p = await deployed();
    const send = (key: string) => call(`/webhook/${p.webhookKey}`, { body: { a: 1 }, headers: { 'idempotency-key': key } });
    const before = queue.jobs.length;

    const together = await Promise.all([send('a'), send('a'), send('a')]);
    expect(together.map((r) => r.status)).toEqual([200, 200, 200]);
    expect(queue.jobs.length).toBe(before + 1);

    const again = await (await send('a')).json();
    expect(again).toMatchObject({ duplicate: true, runId: queue.jobs.at(-1).runId });
    expect(queue.jobs.length).toBe(before + 1);

    await send('b');
    expect(queue.jobs.length).toBe(before + 2);
    // The same key on another pipeline is unrelated.
    const other = await deployed('Other');
    await call(`/webhook/${other.webhookKey}`, { body: {}, headers: { 'idempotency-key': 'a' } });
    expect(queue.jobs.length).toBe(before + 3);
  });

  it('answers 503 when the queue is down, leaves no run "running", and lets the sender retry', async () => {
    const p = await deployed();
    const send = () => call(`/webhook/${p.webhookKey}`, { body: { a: 1 }, headers: { 'idempotency-key': 'retry' } });
    queue.fail = true;
    const res = await send();
    queue.fail = false;
    expect(res.status).toBe(503);
    expect(res.headers.get('retry-after')).toBeTruthy();
    const runs = await prisma.pipelineRun.findMany({ where: { pipelineId: p.id } });
    expect(runs.map((r) => r.status)).toEqual(['FAILED']);

    const retried = await send();
    expect(retried.status).toBe(200);
    expect(await retried.json()).not.toHaveProperty('duplicate');
  });

  it('never runs a job after telling the sender it failed, nor fails one that has started', async () => {
    const { runPipelineJob } = await import('../src/workers/pipelineWorker');
    const p = await deployed();
    const send = () => call(`/webhook/${p.webhookKey}`, { body: {}, headers: { 'idempotency-key': 'lost' } });
    const steps = (runId: string) => prisma.nodeExecution.count({ where: { runId } });

    // Redis took the job but its answer was lost, and no worker has started it yet.
    queue.onAdd = async () => {
      throw new Error('Command timed out');
    };
    expect((await send()).status).toBe(503);
    const givenUp = queue.jobs.at(-1);
    await runPipelineJob({ data: givenUp });
    expect(await steps(givenUp.runId)).toBe(0);

    // The same, but a worker got to it first.
    queue.onAdd = async (job) => {
      await runPipelineJob({ data: job });
      throw new Error('Command timed out');
    };
    const res = await send();
    queue.onAdd = null;
    expect(res.status).toBe(200);
    const { runId } = await res.json();
    expect(runId).not.toBe(givenUp.runId);
    expect(await prisma.pipelineRun.findUnique({ where: { id: runId } })).toMatchObject({ status: 'SUCCESS' });

    // A finished run is neither queued nor run again.
    const before = queue.jobs.length;
    expect(await (await send()).json()).toMatchObject({ duplicate: true, runId });
    expect(queue.jobs.length).toBe(before);
    await runPipelineJob({ data: queue.jobs.at(-1) });
    expect(await steps(runId)).toBe(1);
  });

  it('never gives up on a claimed run, even if it was claimed in the millisecond it was created', async () => {
    const { claimRun } = await import('../src/lib/queue');
    const p = await deployed();
    // Created ahead of the database's clock, so a claim that only wrote the current time could match it.
    const createdAt = new Date(Date.now() + 60_000);
    const create = prisma.pipelineRun.create.bind(prisma.pipelineRun);
    const spy = vi
      .spyOn(prisma.pipelineRun, 'create')
      .mockImplementationOnce(((args: any) => create({ ...args, data: { ...args.data, startedAt: createdAt } })) as never);
    // A worker claims the run and is still working when the queue's answer is lost.
    queue.onAdd = async (job) => {
      expect(await claimRun(job.runId)).toBe(true);
      throw new Error('Command timed out');
    };
    const res = await call(`/webhook/${p.webhookKey}`, { body: {} });
    queue.onAdd = null;
    spy.mockRestore();
    expect(res.status).toBe(200);
    const run = await prisma.pipelineRun.findUniqueOrThrow({ where: { id: (await res.json()).runId } });
    expect(run.status).toBe('RUNNING');
    expect(run.startedAt.getTime()).toBe(createdAt.getTime() + 1);

    const { claimGuide } = await import('../src/lib/queue');
    const { id: userId } = await prisma.user.findFirstOrThrow();
    const guide = await prisma.codeGuide.create({ data: { userId, owner: 'a', repo: 'b', updatedAt: createdAt } });
    expect(await claimGuide(guide.id)).toBe(true);
    const after = await prisma.codeGuide.findUniqueOrThrow({ where: { id: guide.id } });
    expect(after.updatedAt.getTime()).toBe(createdAt.getTime() + 1);
    await prisma.codeGuide.delete({ where: { id: guide.id } });
  });

  it('records when a run started, in UTC', async () => {
    const { claimRun } = await import('../src/lib/queue');
    const p = await deployed();
    const { runId } = await (await call(`/webhook/${p.webhookKey}`, { body: {} })).json();
    await claimRun(runId);
    const { startedAt } = await prisma.pipelineRun.findUniqueOrThrow({ where: { id: runId } });
    expect(Math.abs(Date.now() - startedAt.getTime())).toBeLessThan(5_000);
  });

  it('queues the first run again if the server stopped before queueing it', async () => {
    const p = await deployed();
    const send = () => call(`/webhook/${p.webhookKey}`, { body: { a: 1 }, headers: { 'idempotency-key': 'crash' } });
    const { runId } = await (await send()).json();
    queue.jobs.pop();
    queue.ids.delete(runId);
    expect(await (await send()).json()).toMatchObject({ duplicate: true, runId });
    expect(queue.jobs.at(-1)).toMatchObject({ runId, triggerPayload: { body: { a: 1 } } });

    await prisma.pipelineRun.update({ where: { id: runId }, data: { startedAt: new Date(Date.now() - 25 * 60 * 60_000) } });
    expect((await (await send()).json()).runId).not.toBe(runId); // the key has expired
  });

  it('starts one test run per key', async () => {
    const p = await deployed();
    const test = (key: string) =>
      call(`/api/pipelines/${p.id}/test`, { body: { payload: {} }, headers: { 'idempotency-key': key } }).then((r) => r.json());
    const first = await test('k');
    expect(await test('k')).toMatchObject({ runId: first.runId, duplicate: true });
    expect((await test('other')).runId).not.toBe(first.runId);
  });

  it('deploys the version it is told to', async () => {
    const p = await deployed();
    const save = async (name: string) =>
      (await call(`/api/pipelines/${p.id}`, { method: 'PUT', body: { name: 'Orders', nodes: [node(name)], edges: [] } })).json();
    const { savedVersionId } = await save('mine');
    await save('arrived late');
    expect((await call(`/api/pipelines/${p.id}/deploy`, { body: { versionId: savedVersionId } })).status).toBe(200);
    await call(`/webhook/${p.webhookKey}`, { body: {} });
    expect(queue.jobs.at(-1).nodes[0].name).toBe('mine');
    const other = await deployed('Other');
    expect((await call(`/api/pipelines/${other.id}/deploy`, { body: { versionId: savedVersionId } })).status).toBe(400);
  });

  it('limits each webhook separately', async () => {
    const busy = await deployed('Busy');
    const quiet = await deployed('Quiet');
    const statuses = [];
    for (let i = 0; i < 21; i++) statuses.push((await call(`/webhook/${busy.webhookKey}`, { body: {} })).status);
    expect(statuses.slice(0, 20).every((s) => s === 200)).toBe(true);
    expect(statuses[20]).toBe(429);
    expect((await call(`/webhook/${quiet.webhookKey}`, { body: {} })).status).toBe(200);
  });
});

describe('pipeline list', () => {
  it('has the right last run and success count, with the same number of queries for any length', async () => {
    const a = await deployed('A');
    await deployed('Never ran');
    const at = (minute: number) => new Date(Date.UTC(2026, 0, 1, 0, minute));
    const run = (status: 'SUCCESS' | 'FAILED', minute: number) => ({
      pipelineId: a.id, versionId: a.versions[0].id, status, trigger: {}, startedAt: at(minute), durationMs: minute,
    });
    await prisma.pipelineRun.createMany({ data: [run('SUCCESS', 1), run('FAILED', 9), run('SUCCESS', 5)] });

    const perPipeline = [vi.spyOn(prisma.pipelineRun, 'findFirst'), vi.spyOn(prisma.pipelineRun, 'count')];
    const list = (await (await call('/api/pipelines')).json()) as any[];
    for (const spy of perPipeline) {
      expect(spy).not.toHaveBeenCalled();
      spy.mockRestore();
    }
    expect(list.find((p) => p.id === a.id)).toMatchObject({
      successCount: 2,
      lastRun: { status: 'FAILED', startedAt: at(9).toISOString(), durationMs: 9 },
    });
    expect(list.find((p) => p.name === 'Never ran')).toMatchObject({ successCount: 0, lastRun: null });
  });

  it('keeps page sizes sensible, whatever is asked for', async () => {
    const p = await deployed('Paged');
    await prisma.pipelineRun.createMany({
      data: Array.from({ length: 105 }, () => ({ pipelineId: p.id, versionId: p.versions[0].id, trigger: {} })),
    });
    const runs = async (query: string) => (await call(`/api/pipelines/${p.id}/runs?${query}`)).json();
    expect((await runs('limit=1000000')).runs).toHaveLength(100);
    expect((await runs('limit=abc&page=-4')).runs).toHaveLength(20);
    expect((await runs('limit=50&page=3')).runs).toHaveLength(5);
  });

  it('is sent with Brotli to clients that accept it', async () => {
    const encoding = await new Promise((resolve, reject) => {
      http
        .get(`${base}/api/pipelines`, { headers: { cookie, 'accept-encoding': 'gzip, br' } }, (res) => {
          res.resume();
          resolve(res.headers['content-encoding']);
        })
        .on('error', reject);
    });
    expect(encoding).toBe('br');
  });
});

describe('small fixes', () => {
  it('accepts a timeout with a fraction', async () => {
    const { executePipeline } = await import('../src/services/executionEngine');
    const p = await deployed('Timeout');
    const run = await prisma.pipelineRun.create({ data: { pipelineId: p.id, versionId: p.versions[0].id, trigger: {} } });
    const step = { ...node('http'), type: 'http_request', config: { url: `${base}/health`, timeout: 5000.5 } };
    await executePipeline(p.id, p.versions[0].id, run.id, [step] as never, [], {} as never);
    const { error, output } = await prisma.nodeExecution.findFirstOrThrow({ where: { runId: run.id } });
    expect(error).toBeNull();
    expect(output).toHaveProperty('status');
  });

  it('never logs the Redis password', async () => {
    const { describeError } = await import('../src/lib/log');
    const err = Object.assign(new Error('WRONGPASS'), { command: { name: 'auth', args: ['hunter2'] } });
    expect(JSON.stringify(describeError(err))).toContain('WRONGPASS');
    expect(JSON.stringify(describeError(err))).not.toContain('hunter2');
  });
});

describe('latency report', () => {
  it('names routes by pattern, so webhook keys never reach the logs', async () => {
    const { takeLatency } = await import('../src/lib/metrics');
    takeLatency();
    const p = await deployed('Secret');
    await call(`/webhook/${p.webhookKey}`, { body: {} });
    await call(`/nothing/${p.webhookKey}`);
    const rows = takeLatency();
    const webhook = rows.find((r) => r.route === 'POST /webhook/:webhookKey');
    expect(webhook).toMatchObject({ count: 1 });
    expect(webhook!.p95).toBeGreaterThan(0);
    expect(JSON.stringify(rows)).not.toContain(p.webhookKey);
    expect(JSON.stringify(rows)).not.toContain(p.id);
  });
});
