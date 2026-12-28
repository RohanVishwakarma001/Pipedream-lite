import { Worker } from 'bullmq';
import { log } from '../lib/log';
import { GUIDE_QUEUE, type GuideJobData } from '../lib/queue';
import { redis } from '../lib/redis';
import { buildGuide } from '../services/codeGuide';

export function startGuideWorker(): Worker {
  const worker = new Worker<GuideJobData>(GUIDE_QUEUE, ({ data }) => buildGuide(data.id, data.ref), {
    connection: redis,
    concurrency: 3,
    // A guide cut off by a restart is reported as failed. Running it again would pay for the AI twice.
    maxStalledCount: 0,
  });
  worker.on('error', (err) => {
    // During an outage this fires on every retry; redis.ts has already logged it.
    if (redis.status === 'ready') log.error({ err }, 'guide worker error');
  });
  worker.on('failed', (job, err) => log.error({ err, guideId: job?.data.id }, 'guide job failed'));
  return worker;
}
