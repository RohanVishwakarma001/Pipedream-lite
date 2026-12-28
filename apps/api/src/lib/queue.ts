import { Queue } from 'bullmq';
import type { PipelineEdge, PipelineNode, TriggerPayload } from '../types';
import type { RepoRef } from '../services/codeGuide/github';
import { log } from './log';
import { prisma } from './prisma';
import { failFastRedis } from './redis';

export const PIPELINE_QUEUE = 'pipeline-runs';
export const GUIDE_QUEUE = 'code-guides';

export interface PipelineJobData {
  pipelineId: string;
  versionId: string;
  runId: string;
  nodes: PipelineNode[];
  edges: PipelineEdge[];
  triggerPayload: TriggerPayload;
}
export interface GuideJobData {
  id: string;
  ref: RepoRef;
}

/** Without this, finished jobs and their payloads pile up in Redis until it is full. */
const defaultJobOptions = { removeOnComplete: true, removeOnFail: { count: 500 } };
const pipelineQueue = new Queue<PipelineJobData>(PIPELINE_QUEUE, { connection: failFastRedis, defaultJobOptions });
const guideQueue = new Queue<GuideJobData>(GUIDE_QUEUE, { connection: failFastRedis, defaultJobOptions });
// Outages are logged once, in redis.ts. BullMQ would otherwise print every reconnection attempt.
pipelineQueue.on('error', () => {});
guideQueue.on('error', () => {});

/** The queue can't take work right now. The caller should answer 503. */
export class QueueDownError extends Error {
  constructor(message: string, readonly cause?: unknown) {
    super(message);
  }
}

async function add(send: () => Promise<unknown>) {
  // BullMQ waits for a first connection for ever, so check before asking it.
  if (failFastRedis.status !== 'ready') throw new QueueDownError('Redis is not connected');
  try {
    await send();
  } catch (err) {
    throw new QueueDownError('Could not add the job', err);
  }
}

/** Records a run and queues it. If queueing fails the run is marked failed, not left "running". */
export async function startRun(
  version: { id: string; pipelineId: string; nodes: unknown; edges: unknown },
  triggerPayload: TriggerPayload
): Promise<string> {
  const { id: versionId, pipelineId } = version;
  const { id: runId } = await prisma.pipelineRun.create({
    data: { pipelineId, versionId, status: 'RUNNING', trigger: triggerPayload as never },
    select: { id: true },
  });
  try {
    await add(() =>
      pipelineQueue.add(
        'run',
        {
          pipelineId, versionId, runId, triggerPayload,
          nodes: version.nodes as PipelineNode[],
          edges: version.edges as PipelineEdge[],
        },
        { jobId: runId }
      )
    );
  } catch (err) {
    log.error({ err, runId }, 'could not queue run');
    await prisma.pipelineRun.update({
      where: { id: runId },
      data: { status: 'FAILED', finishedAt: new Date(), error: 'The job queue was unavailable, so this run never started.' },
    });
    throw err;
  }
  return runId;
}

export const queueGuide = (job: GuideJobData) => add(() => guideQueue.add('guide', job, { jobId: job.id }));

export const closeQueues = () => Promise.allSettled([pipelineQueue.close(), guideQueue.close()]);
