import { createPostgresBackend, Queue, runMigrations, withBackend, Worker, type Job } from 'bullmq';
import type { Engine } from './index';
import type { EngineQueue, Logger } from './deps';

const QUEUE_NAME = 'engine';
type EngineJob = { runId: string } | { stepId: string };

const isPostgres = (url: string) => /^postgres(ql)?:/.test(url);

/**
 * `attempts` stays at 1 and finished jobs are removed at once: retries are counted in Postgres,
 * and a leftover job would block the sweeper from sending the same ID again.
 */
const JOB_OPTIONS = { attempts: 1, removeOnComplete: true, removeOnFail: true } as const;

export interface BullQueue extends EngineQueue {
  /** Drops every pending job. For tests. */
  clear(): Promise<void>;
  close(): Promise<void>;
}

export function createBullQueue(url: string, log: Logger): BullQueue {
  const queue = isPostgres(url)
    ? new (withBackend(createPostgresBackend).Queue)<EngineJob>(QUEUE_NAME, {
        connection: { connectionString: url, max: 5 }, defaultJobOptions: JOB_OPTIONS,
      })
    : new Queue<EngineJob>(QUEUE_NAME, {
        // Fail fast: a webhook response must never wait for a queue that is down.
        connection: { url, enableOfflineQueue: false, maxRetriesPerRequest: 1, commandTimeout: 1_000 },
        defaultJobOptions: JOB_OPTIONS,
      });
  queue.on('error', (err) => log.error({ err }, 'queue connection error'));

  return {
    async advance(runId) {
      await queue.add('advance', { runId }, { jobId: `run_${runId}` });
    },
    async step(stepId, attempt, delayMs = 0) {
      // Unique per attempt, so sending it again while it is still pending changes nothing.
      await queue.add('step', { stepId }, { jobId: `step_${stepId}_${attempt + 1}`, delay: Math.ceil(delayMs) });
    },
    clear: () => queue.obliterate({ force: true }),
    close: () => queue.close(),
  };
}

export interface BullWorkerOptions {
  concurrency: number;
  log: Logger;
  /** How long before a dead worker's messages are released. */
  stalledMs?: number;
}

export function startBullWorker(engine: Engine, url: string, options: BullWorkerOptions) {
  const { concurrency, log, stalledMs = 30_000 } = options;
  // Until BullMQ notices a dead worker, that worker's messages block the sweeper from sending them again.
  const recovery = { lockDuration: stalledMs, stalledInterval: stalledMs };
  const handle = async ({ data }: Job<EngineJob>) => {
    if ('runId' in data) await engine.advance(data.runId);
    else await engine.processStep(data.stepId);
  };
  const worker = isPostgres(url)
    ? new (withBackend(createPostgresBackend).Worker)<EngineJob>(QUEUE_NAME, handle, {
        connection: { connectionString: url, max: 5 }, concurrency, ...recovery,
      })
    : new Worker<EngineJob>(QUEUE_NAME, handle, { connection: { url, maxRetriesPerRequest: null }, concurrency, ...recovery });
  worker.on('error', (err) => log.error({ err }, 'worker error'));
  worker.on('failed', (job, err) => log.error({ err, jobId: job?.id }, 'job failed; the sweeper will recover it'));
  return {
    /** Stops taking work and waits for steps in progress. */
    close: () => worker.close(),
  };
}

/** Creates BullMQ's own tables. Needed once per database, and only when the queue uses Postgres. */
export async function migrateBullQueue(url: string): Promise<void> {
  if (!isPostgres(url)) return;
  const { default: pg } = await import('pg');
  const client = new pg.Client({ connectionString: url });
  await client.connect();
  try {
    await runMigrations(client);
  } finally {
    await client.end();
  }
}
