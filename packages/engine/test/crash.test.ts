import { fork, type ChildProcess } from 'node:child_process';
import { once } from 'node:events';
import { setTimeout as sleep } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { startTestDb } from '@app/db/testing';
import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { createBullQueue, ingestEvent, migrateBullQueue, type BullQueue } from '../src/index';
import { buildGraph, seedWorkflow, silent } from './support';

const EVENTS = 1_000;
const WORKERS = 3;

let pg: Awaited<ReturnType<typeof startTestDb>>;
let queue: BullQueue;
let queueUrl: string;
const children = new Set<ChildProcess>();

beforeAll(async () => {
  pg = await startTestDb();
  queueUrl = process.env.TEST_QUEUE_URL ?? pg.url; // CI sets this to a real Redis
  await migrateBullQueue(queueUrl);
  await pg.db.execute(sql`create table effects (step_id uuid not null, kind text not null)`);
  queue = createBullQueue(queueUrl, silent);
}, 90_000);

afterAll(async () => {
  for (const child of children) child.kill('SIGKILL');
  await queue?.close();
  await pg?.stop();
}, 30_000);

async function startWorker() {
  const child = fork(fileURLToPath(new URL('./crash-worker.ts', import.meta.url)), {
    execArgv: ['--import', 'tsx'], env: { ...process.env, TEST_URL: pg.url, TEST_QUEUE_URL: queueUrl }, stdio: 'inherit',
  });
  children.add(child);
  await once(child, 'message');
  return child;
}

const count = async (query: ReturnType<typeof sql>) => Number((await pg.db.execute(query)).rows[0]!.n);
const unfinished = () => count(sql`select count(*) n from execution_runs where status in ('queued', 'running')`);

it(`${EVENTS} events sent twice survive killed workers and an emptied queue`, async () => {
  const graph = buildGraph('trigger>a a>b', { a: { type: 'test.safe' }, b: { type: 'test.unsafe' } });
  const target = await seedWorkflow(pg.db, graph);
  await Promise.all(Array.from({ length: WORKERS }, startWorker));

  let sending = true;
  let kills = 0;
  const chaos = (async () => {
    while (sending || kills < 6) {
      await sleep(400);
      const [victim] = children;
      children.delete(victim!);
      victim!.kill('SIGKILL');
      kills++;
      if (kills === 3) await queue.clear();
      await startWorker();
    }
  })();

  const deliveries = Array.from({ length: EVENTS * 2 }, (_, i) => `evt_${i % EVENTS}`);
  await Promise.all(Array.from({ length: 20 }, async () => {
    for (let key = deliveries.pop(); key; key = deliveries.pop()) {
      const runId = await ingestEvent(pg.db, target, { dedupeKey: key, output: { event: 'x', payload: { key } } });
      if (runId) await queue.advance(runId).catch(() => {});
    }
  }));
  sending = false;
  await chaos;

  // A slow machine is fine; standing still is not.
  let left = await unfinished();
  for (let lastProgress = Date.now(); left > 0 && Date.now() - lastProgress < 30_000; await sleep(250)) {
    const nowLeft = await unfinished();
    if (nowLeft < left) lastProgress = Date.now();
    left = nowLeft;
  }

  const summary = {
    kills,
    runs: await count(sql`select count(*) n from execution_runs`),
    unfinished: await unfinished(),
    failed: await count(sql`select count(*) n from execution_runs where status = 'failed'`),
    needsReview: await count(sql`select count(*) n from execution_runs where status = 'needs_review'`),
    succeeded: await count(sql`select count(*) n from execution_runs where status = 'succeeded'`),
    repeatedSafe: await count(sql`select count(*) n from (select 1 from effects where kind = 'safe' group by step_id having count(*) > 1) t`),
    repeatedUnsafe: await count(sql`select count(*) n from (select 1 from effects where kind = 'unsafe' group by step_id having count(*) > 1) t`),
    succeededWithoutEffect: await count(sql`
      select count(*) n from execution_step_logs s where s.status = 'succeeded' and s.node_id <> 'trigger'
      and not exists (select 1 from effects e where e.step_id = s.id)`),
  };
  process.stdout.write(`crash test: ${JSON.stringify(summary)}\n`);

  expect(summary).toMatchObject({ runs: EVENTS, unfinished: 0, failed: 0, repeatedUnsafe: 0, succeededWithoutEffect: 0 });
  expect(summary.succeeded + summary.needsReview).toBe(EVENTS);
}, 240_000);
