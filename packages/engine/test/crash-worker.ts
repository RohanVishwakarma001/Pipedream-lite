// A real worker process for crash.test.ts, which kills it without warning.
import { createDb } from '@app/db';
import { createRegistry, defineAction } from '@app/integrations';
import { setTimeout as sleep } from 'node:timers/promises';
import pg from 'pg';
import { z } from 'zod';
import { createBullQueue, createEngine, startBullWorker } from '../src/index';
import { secrets, silent } from './support';

const url = process.env.TEST_URL!;
const queueUrl = process.env.TEST_QUEUE_URL!;
const { db } = createDb(url, { max: 12 });
const effects = new pg.Pool({ connectionString: url, max: 5 });

/** Stands in for a vendor call: visible work that cannot be undone, with time to be killed before and after. */
const effect = (type: 'test.safe' | 'test.unsafe', retrySafety: 'safe' | 'unsafe') => defineAction()({
  kind: 'action', type, name: type, description: '', icon: '', sampleOutput: null, billable: true, retrySafety,
  input: z.object({}),
  async run({ idempotencyKey }) {
    await sleep(Math.random() * 15);
    await effects.query('insert into effects (step_id, kind) values ($1, $2)', [idempotencyKey, retrySafety]);
    await sleep(Math.random() * 15);
    return { output: { ok: true } };
  },
});

const queue = createBullQueue(queueUrl, silent);
const engine = createEngine({
  db, queue, secrets, fetch, log: silent,
  registry: createRegistry([effect('test.safe', 'safe'), effect('test.unsafe', 'unsafe')]),
  timings: { leaseMs: 3_000, maxActionMs: 2_000, overdueMs: 1_500, stuckRunMs: 1_500 },
  retryDelay: () => 50,
});
startBullWorker(engine, queueUrl, { concurrency: 10, log: silent });
setInterval(() => void engine.sweep().catch(() => {}), 500);
process.send?.('ready');
