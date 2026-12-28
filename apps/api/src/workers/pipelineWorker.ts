import { Worker, Job } from 'bullmq';
import { log } from '../lib/log';
import { PIPELINE_QUEUE, type PipelineJobData } from '../lib/queue';
import { redis } from '../lib/redis';
import { prisma } from '../lib/prisma';
import { executePipeline } from '../services/executionEngine';

export function startPipelineWorker(): Worker {
  const worker = new Worker<PipelineJobData>(
    PIPELINE_QUEUE,
    async (job: Job<PipelineJobData>) => {
      const { pipelineId, versionId, runId, nodes, edges, triggerPayload } = job.data;
      const start = Date.now();
      log.info({ runId, pipelineId }, 'run started');

      try {
        await executePipeline(pipelineId, versionId, runId, nodes, edges, triggerPayload);
        log.info({ runId, pipelineId, ms: Date.now() - start }, 'run finished');
      } catch (err: unknown) {
        const msg = err instanceof Error ? err.message : String(err);
        await prisma.pipelineRun.update({
          where: { id: runId },
          data: { status: 'FAILED', finishedAt: new Date(), error: msg },
        });
        throw err;
      }
    },
    {
      connection: redis,
      concurrency: 10,
    }
  );

  worker.on('error', (err) => {
    // During an outage this fires on every retry; redis.ts has already logged it.
    if (redis.status === 'ready') log.error({ err }, 'pipeline worker error');
  });
  worker.on('failed', (job, err) => log.error({ err, runId: job?.data.runId }, 'run crashed'));

  return worker;
}
