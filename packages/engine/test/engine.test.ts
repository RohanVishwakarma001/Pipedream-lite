import {
  AmbiguousError, AuthError, MAX_ATTEMPTS, PermanentError, RetryableError, type Graph,
} from '@app/core';
import { connectionAad } from '@app/crypto';
import { schema } from '@app/db';
import { startTestDb } from '@app/db/testing';
import { createRegistry, defineAction, type ActionNode, type ActionResult } from '@app/integrations';
import { and, eq, sql } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { z } from 'zod';
import { createEngine, ingestEvent, type Engine, type Timings } from '../src/index';
import { buildGraph, ManualQueue, secrets, seedWorkflow, silent } from './support';

const { executionRuns: runs, executionStepLogs: stepLogs, connections } = schema;
let pg: Awaited<ReturnType<typeof startTestDb>>;
beforeAll(async () => { pg = await startTestDb(); }, 90_000);
afterAll(() => pg?.stop(), 30_000);

type Context = Parameters<ActionNode['run']>[0];
const handler = vi.fn<(ctx: Context) => Promise<ActionResult>>();
const action = (type: `test.${string}`, extra: Partial<ActionNode> = {}) => defineAction()({
  kind: 'action', type, name: type, description: '', icon: '', sampleOutput: null,
  retrySafety: 'safe', billable: true, input: z.looseObject({}), run: (ctx) => handler(ctx as Context), ...extra,
} as ActionNode);
const registry = createRegistry([
  action('test.ok'),
  action('test.unsafe', { retrySafety: 'unsafe' }),
  action('test.strict', { input: z.object({ email: z.email() }) }),
  action('test.connected', { connection: 'acme' }),
  action('test.slow', { retrySafety: 'unsafe', timeoutMs: 50 }),
  action('test.secret', { redactInput: () => ({ token: '***' }) }),
]);

let queue: ManualQueue;
let engine: Engine;
const newEngine = (timings: Partial<Timings> = {}) => createEngine({
  db: pg.db, queue, registry, secrets, fetch: globalThis.fetch, log: silent, timings, retryDelay: () => 0,
});
beforeEach(async () => {
  await pg.db.delete(schema.workspaces); // the sweeper works on the whole database
  queue = new ManualQueue();
  engine = newEngine();
  handler.mockReset().mockImplementation(async ({ input }) => ({ output: input }));
});

async function start(graph: Graph, payload: unknown = {}) {
  const target = await seedWorkflow(pg.db, graph);
  const runId = await ingestEvent(pg.db, target, { dedupeKey: 'e1', output: { event: 'webhook', payload } });
  await queue.advance(runId!);
  return { runId: runId!, ...target };
}

/** Delivers messages until nothing is left. */
async function drain(e = engine) {
  for (let jobs = queue.take(); jobs.length > 0; jobs = queue.take()) {
    await Promise.all(jobs.map((j) => ('runId' in j ? e.advance(j.runId) : e.processStep(j.stepId))));
  }
}

async function look(runId: string) {
  const [run] = await pg.db.select().from(runs).where(eq(runs.id, runId));
  const rows = await pg.db.select().from(stepLogs).where(eq(stepLogs.runId, runId));
  const step = Object.fromEntries(rows.map((r) => [r.nodeId, r]));
  return { run: run!, step, statuses: Object.fromEntries(rows.map((r) => [r.nodeId, r.status])) };
}

describe('running a workflow', () => {
  it('passes data from step to step and finishes', async () => {
    const { runId } = await start(buildGraph('trigger>a a>b', {
      a: { config: { to: '{{steps.trigger.payload.email}}' } }, b: { config: { was: '{{steps.a.to}}' } },
    }), { email: 'asha@example.com' });
    await drain();
    const { run, step } = await look(runId);
    expect(run).toMatchObject({ status: 'succeeded', error: null });
    expect(run.finishedAt).not.toBeNull();
    expect(step.b).toMatchObject({ status: 'succeeded', attempt: 1, input: { was: 'asha@example.com' }, output: { was: 'asha@example.com' } });
  });

  it('records skipped branches', async () => {
    handler.mockImplementationOnce(async () => ({ output: {}, branch: 'false' }));
    const { runId } = await start(buildGraph('trigger>f f>yes:true f>no:false yes>end no>end'));
    await drain();
    expect(await look(runId)).toMatchObject({
      run: { status: 'succeeded' }, statuses: { yes: 'skipped', no: 'succeeded', end: 'succeeded' },
    });
  });

  it('runs a join exactly once when many parallel branches finish together', async () => {
    const ids = Array.from({ length: 15 }, (_, i) => `p${i}`);
    const { runId } = await start(buildGraph(ids.flatMap((id) => [`trigger>${id}`, `${id}>join`]).join(' ')));
    await drain();
    expect((await look(runId)).run.status).toBe('succeeded');
    expect(handler).toHaveBeenCalledTimes(16);
  });

  it('runs a step once however often it is delivered at the same time', async () => {
    const { runId } = await start(buildGraph('trigger>a'));
    await engine.advance(runId);
    const id = (await look(runId)).step.a!.id;
    await Promise.all(Array.from({ length: 15 }, () => engine.processStep(id)));
    expect(handler).toHaveBeenCalledTimes(1);
  });

  it('fails a run whose trigger is missing instead of leaving it stuck', async () => {
    const { runId } = await start(buildGraph('x>a'));
    await drain();
    expect((await look(runId)).run).toMatchObject({ status: 'failed', error: 'This workflow has no trigger' });
  });

  it('does not run steps of a cancelled run', async () => {
    const { runId } = await start(buildGraph('trigger>a'));
    await engine.advance(runId);
    await pg.db.update(runs).set({ status: 'cancelled' }).where(eq(runs.id, runId));
    await drain();
    expect(handler).not.toHaveBeenCalled();
  });
});

describe('errors and retries', () => {
  it('retries a retryable error with one idempotency key, then continues', async () => {
    handler.mockRejectedValueOnce(new RetryableError('busy')).mockRejectedValueOnce(new RetryableError('busy'));
    const { runId } = await start(buildGraph('trigger>a a>b'));
    await drain();
    const { run, step } = await look(runId);
    expect(run.status).toBe('succeeded');
    expect(step.a).toMatchObject({ attempt: 3, error: null, attemptErrors: [{ attempt: 1, message: 'busy' }, { attempt: 2 }] });
    expect(new Set(handler.mock.calls.slice(0, 3).map(([c]) => c.idempotencyKey)).size).toBe(1);
  });

  it('waits as long as the vendor asked and not less', async () => {
    const real = createEngine({ db: pg.db, queue, registry, secrets, fetch, log: silent });
    handler.mockRejectedValueOnce(new RetryableError('slow down', { retryAfterMs: 60_000 }));
    const { runId } = await start(buildGraph('trigger>a'));
    await real.advance(runId);
    await real.processStep((await look(runId)).step.a!.id);
    const { a } = (await look(runId)).step;
    expect(a!.status).toBe('waiting');
    expect(a!.nextAttemptAt!.getTime() - Date.now()).toBeGreaterThan(55_000);
    await real.processStep(a!.id); // delivered too early
    expect(handler).toHaveBeenCalledTimes(1);
  });

  it('gives up after the last attempt', async () => {
    handler.mockRejectedValue(new RetryableError('down'));
    const { runId } = await start(buildGraph('trigger>a a>b'));
    await drain();
    expect(handler).toHaveBeenCalledTimes(MAX_ATTEMPTS);
    const { run, statuses } = await look(runId);
    expect(run).toMatchObject({ status: 'failed', error: 'down' });
    expect(statuses).toEqual({ trigger: 'succeeded', a: 'failed' });
  });

  it.each([
    ['permanent', new PermanentError('bad'), 'test.ok', 'failed', 1],
    ['ambiguous on an unsafe action', new AmbiguousError('?'), 'test.unsafe', 'needs_review', 1],
    ['unexpected on an unsafe action', new TypeError('bug'), 'test.unsafe', 'needs_review', 1],
    ['retryable on an unsafe action', new RetryableError('busy'), 'test.unsafe', 'failed', MAX_ATTEMPTS],
    ['ambiguous on a safe action', new AmbiguousError('?'), 'test.ok', 'failed', MAX_ATTEMPTS],
  ])('%s error', async (_, error, type, status, calls) => {
    handler.mockRejectedValue(error);
    const { runId } = await start(buildGraph('trigger>a', { a: { type } }));
    await drain();
    expect(handler).toHaveBeenCalledTimes(calls);
    expect(await look(runId)).toMatchObject({ run: { status }, statuses: { a: status } });
  });

  it('times out an action that ignores its signal, and never repeats it when unsafe', async () => {
    handler.mockImplementation(() => new Promise(() => {}));
    const { runId } = await start(buildGraph('trigger>a', { a: { type: 'test.slow' } }));
    await drain();
    expect((await look(runId)).step.a).toMatchObject({ status: 'needs_review', attempt: 1 });
  });

  it('continues past a failure when told to, exposing the error', async () => {
    handler.mockRejectedValueOnce(new PermanentError('no stock'));
    const { runId } = await start(buildGraph('trigger>a a>b', {
      a: { onError: 'continue' }, b: { config: { why: '{{steps.a.error}}' } },
    }));
    await drain();
    expect(await look(runId)).toMatchObject({ run: { status: 'succeeded' }, step: { b: { input: { why: 'no stock' } } } });
  });

  it('never calls the action when templates or input are wrong', async () => {
    const bad = await start(buildGraph('trigger>a', { a: { type: 'test.strict', config: { email: 'nope' } } }));
    const missing = await start(buildGraph('trigger>a', { a: { config: { x: '{{steps.trigger.payload.gone}}' } } }));
    await drain();
    expect((await look(bad.runId)).run.error).toMatch(/^Invalid input\. email:/);
    expect((await look(missing.runId)).run.error).toContain('No value found for {{steps.trigger.payload.gone}}');
    expect(handler).not.toHaveBeenCalled();
  });

  it('stores output with characters Postgres rejects, and refuses oversized output', async () => {
    handler.mockResolvedValueOnce({ output: { s: 'a\0b\ud800' } });
    const odd = await start(buildGraph('trigger>a'));
    await drain();
    expect((await look(odd.runId)).step.a!.output).toEqual({ s: 'ab\ufffd' });

    handler.mockResolvedValueOnce({ output: 'x'.repeat(300_000) });
    const big = await start(buildGraph('trigger>a'));
    await drain();
    expect((await look(big.runId)).run).toMatchObject({ status: 'failed', error: expect.stringContaining('256 KB') });
  });
});

describe('waiting', () => {
  it('parks a step without a worker and resumes it', async () => {
    const queuedAt: Date[] = [];
    handler.mockImplementation(async (ctx) => {
      queuedAt.push(ctx.queuedAt);
      return queuedAt.length === 1 ? { waitUntil: new Date(Date.now() + 3_600_000) } : { output: 'done' };
    });
    const { runId } = await start(buildGraph('trigger>a'));
    await engine.advance(runId);
    queue.take();
    const { id } = (await look(runId)).step.a!;
    await engine.processStep(id);
    expect((await look(runId)).step.a).toMatchObject({ status: 'waiting', leaseUntil: null, attemptErrors: [] });
    expect([...queue.pending.values()][0]).toMatchObject({ stepId: id, delayMs: expect.closeTo(3_600_000, -4) });

    await pg.db.update(stepLogs).set({ nextAttemptAt: sql`now()` }).where(eq(stepLogs.id, id));
    await engine.processStep(id);
    expect((await look(runId)).run.status).toBe('succeeded');
    expect(queuedAt[0]).toEqual(queuedAt[1]);
  });
});

describe('connections', () => {
  async function connected(aadWorkspace?: string) {
    const graph = buildGraph('trigger>a', { a: { type: 'test.connected' } });
    const target = await seedWorkflow(pg.db, graph);
    const id = crypto.randomUUID();
    await pg.db.insert(connections).values({
      id, workspaceId: target.workspaceId, provider: 'acme', name: 'Acme',
      secretEnc: secrets.encrypt('{"key":"s3cret"}', connectionAad(aadWorkspace ?? target.workspaceId, id)),
    });
    graph.nodes.find((n) => n.id === 'a')!.connectionId = id;
    await pg.db.update(schema.workflowVersions).set({ graph }).where(eq(schema.workflowVersions.id, target.versionId));
    const runId = (await ingestEvent(pg.db, target, { dedupeKey: 'c', output: { event: 'x', payload: {} } }))!;
    await queue.advance(runId);
    return { runId, id, graph };
  }

  it('decrypts credentials for the action and never logs them', async () => {
    const { runId } = await connected();
    await drain();
    expect(handler.mock.calls[0]![0].credentials).toEqual({ key: 's3cret' });
    expect(JSON.stringify(await look(runId))).not.toContain('s3cret');
  });

  it('marks the connection broken on an auth error and stops using it', async () => {
    handler.mockRejectedValue(new AuthError('token revoked'));
    const { runId, id } = await connected();
    await drain();
    expect((await look(runId)).run.status).toBe('failed');
    const [c] = await pg.db.select().from(connections).where(eq(connections.id, id));
    expect(c).toMatchObject({ status: 'broken', lastError: 'token revoked' });
  });

  it("refuses another workspace's connection even if a graph names it", async () => {
    const { id } = await connected();
    queue.take();
    const { runId } = await start(buildGraph('trigger>a', { a: { type: 'test.connected', connectionId: id } }));
    await drain();
    expect((await look(runId)).run.error).toContain('no longer exists');
    expect(handler).not.toHaveBeenCalled();
  });

  it('logs the redacted form of an input', async () => {
    const { runId } = await start(buildGraph('trigger>a', { a: { type: 'test.secret', config: { token: 'abc' } } }));
    await drain();
    expect(handler.mock.calls[0]![0].input).toEqual({ token: 'abc' });
    expect((await look(runId)).step.a!.input).toEqual({ token: '***' });
  });
});

describe('recovery', () => {
  const impatient = { overdueMs: 0, stuckRunMs: 0 };
  /** Puts a step in the state left behind by a worker that died. */
  const abandon = (runId: string, input: unknown, attempt = 1) => pg.db.update(stepLogs)
    .set({ status: 'running', attempt, input, leaseUntil: sql`now() - interval '1 second'` })
    .where(and(eq(stepLogs.runId, runId), eq(stepLogs.nodeId, 'a')));

  it('finishes runs even when every message is lost', async () => {
    const e = newEngine(impatient);
    const { runId } = await start(buildGraph('trigger>a a>b'));
    for (let i = 0; i < 6; i++) {
      queue.take(); // lose everything
      await e.sweep();
      for (const j of queue.take()) await ('runId' in j ? e.advance(j.runId) : e.processStep(j.stepId));
    }
    expect((await look(runId)).run.status).toBe('succeeded');
    expect(handler).toHaveBeenCalledTimes(2);
  });

  it('does not send a backlog again while it is still waiting to be processed', async () => {
    const e = newEngine({ overdueMs: 60_000, stuckRunMs: 60_000 });
    const waiting = await start(buildGraph('trigger>a'));
    const started = await start(buildGraph('trigger>a'));
    await e.advance(started.runId);
    await pg.db.update(runs).set({ updatedAt: sql`now() - interval '1 hour'` }).where(eq(runs.id, waiting.runId));
    await pg.db.update(stepLogs).set({ nextAttemptAt: sql`now() - interval '1 hour'` })
      .where(and(eq(stepLogs.runId, started.runId), eq(stepLogs.nodeId, 'a')));
    queue.take();
    const sweeps = await Promise.all([e.sweep(), e.sweep(), e.sweep()]); // several workers at once
    sweeps.push(await e.sweep());
    expect(sweeps.reduce((n, s) => n + s.runs, 0)).toBe(1);
    expect(sweeps.reduce((n, s) => n + s.steps, 0)).toBe(1);
    await drain(e);
    for (const { runId } of [waiting, started]) expect((await look(runId)).run.status).toBe('succeeded');
  });

  it('survives the queue being down while work is scheduled', async () => {
    const e = newEngine(impatient);
    const { runId } = await start(buildGraph('trigger>a'));
    queue.down = true;
    await e.advance(runId);
    queue.down = false;
    queue.take();
    await e.sweep();
    await drain(e);
    expect((await look(runId)).run.status).toBe('succeeded');
  });

  it.each([
    ['repeats a safe step', 'test.ok', {}, 'succeeded', 1],
    ['repeats an unsafe step that had not started', 'test.unsafe', null, 'succeeded', 1],
    ['asks a person about an unsafe step that had started', 'test.unsafe', {}, 'needs_review', 0],
  ])('after a crash it %s', async (_, type, input, status, calls) => {
    const { runId } = await start(buildGraph('trigger>a', { a: { type } }));
    await engine.advance(runId);
    queue.take();
    await abandon(runId, input);
    await engine.sweep();
    await drain();
    expect((await look(runId)).run.status).toBe(status);
    expect(handler).toHaveBeenCalledTimes(calls);
  });

  it('stops repeating a step that keeps killing its worker', async () => {
    const { runId } = await start(buildGraph('trigger>a'));
    await engine.advance(runId);
    queue.take();
    await abandon(runId, null, MAX_ATTEMPTS);
    await engine.sweep();
    expect((await look(runId)).run.status).toBe('failed');
  });

  it('ignores the result of a worker that lost its lease', async () => {
    let finishLate!: (r: ActionResult) => void;
    handler.mockImplementationOnce(() => new Promise((resolve) => { finishLate = resolve; }));
    const { runId } = await start(buildGraph('trigger>a'));
    await engine.advance(runId);
    queue.take();
    const { id } = (await look(runId)).step.a!;
    const zombie = engine.processStep(id);
    await vi.waitFor(() => expect(handler).toHaveBeenCalled());
    await pg.db.update(stepLogs).set({ leaseUntil: sql`now() - interval '1 second'` }).where(eq(stepLogs.id, id));
    handler.mockResolvedValueOnce({ output: 'second' });
    await engine.sweep();
    await drain();
    finishLate({ output: 'zombie' });
    await zombie;
    expect((await look(runId)).step.a).toMatchObject({ output: 'second', attempt: 2, status: 'succeeded' });
  });
});
