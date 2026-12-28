import { Prisma } from '@prisma/client';
import { Queue } from 'bullmq';
import type { PipelineEdge, PipelineNode, TriggerPayload } from '../types';
import type { RepoRef } from '../services/codeGuide/github';
import { digest } from './kv';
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

/**
 * An error here doesn't prove the job wasn't queued: Redis may have taken it and only the answer was lost.
 * So callers settle it in the database, where a worker must claim a job before starting it.
 */
async function add(send: () => Promise<unknown>) {
  // BullMQ waits for a first connection for ever, so check before asking it.
  if (failFastRedis.status !== 'ready') throw new QueueDownError('Redis is not connected');
  try {
    await send();
  } catch (err) {
    throw new QueueDownError('Could not add the job', err);
  }
}

const NEVER_STARTED = 'The job queue was unavailable, so this run never started.';
const IDEMPOTENCY_MS = 24 * 60 * 60_000;

interface Version {
  id: string;
  pipelineId: string;
  nodes: unknown;
  edges: unknown;
}

const enqueueRun = (runId: string, version: Version, triggerPayload: TriggerPayload) =>
  add(() =>
    pipelineQueue.add(
      'run',
      {
        pipelineId: version.pipelineId, versionId: version.id, runId, triggerPayload,
        nodes: version.nodes as PipelineNode[],
        edges: version.edges as PipelineEdge[],
      },
      // Adding the same run again does nothing while its job exists.
      { jobId: runId }
    )
  );

/**
 * Called by the worker first. False means the run was given up on or has already finished.
 * The time always moves on, even if this happens in the millisecond the run was created or the clocks
 * disagree, because `startRun` compares it to tell whether a worker got there first.
 */
export async function claimRun(runId: string): Promise<boolean> {
  const count = await prisma.$executeRaw`
    UPDATE "PipelineRun"
    SET "startedAt" = GREATEST(now() AT TIME ZONE 'UTC', "startedAt" + interval '1 millisecond')
    WHERE id = ${runId} AND status = 'RUNNING'`;
  return count > 0;
}

/** The same for a guide. False also if it was deleted. */
export async function claimGuide(id: string): Promise<boolean> {
  const count = await prisma.$executeRaw`
    UPDATE "CodeGuide"
    SET "updatedAt" = GREATEST(now() AT TIME ZONE 'UTC', "updatedAt" + interval '1 millisecond')
    WHERE id = ${id} AND status = 'READING' AND "deletedAt" IS NULL`;
  return count > 0;
}

/**
 * Records a run and queues it. If queueing fails the run is marked failed, not left "running".
 *
 * With an idempotency key, the run's ID is made from the key. The database then guarantees one run per
 * key, whatever happens to Redis or this server halfway through.
 */
export async function startRun(
  version: Version,
  triggerPayload: TriggerPayload,
  idempotencyKey?: string
): Promise<{ runId: string; duplicate: boolean }> {
  const { id: versionId, pipelineId } = version;
  const data = { pipelineId, versionId, status: 'RUNNING' as const, trigger: triggerPayload as never };

  let run: { id: string; startedAt: Date } | undefined;
  for (let attempt = 0; !run; attempt++) {
    const id = idempotencyKey && `key_${digest(JSON.stringify([pipelineId, idempotencyKey, attempt]))}`;
    try {
      run = await prisma.pipelineRun.create({ data: { ...data, id: id || undefined }, select: { id: true, startedAt: true } });
    } catch (err) {
      if (!id || !(err instanceof Prisma.PrismaClientKnownRequestError) || err.code !== 'P2002') throw err;
      const earlier = await prisma.pipelineRun.findUnique({ where: { id }, include: { version: true } });
      const reusable =
        !earlier ||
        (earlier.status === 'FAILED' && earlier.error === NEVER_STARTED) ||
        Date.now() - earlier.startedAt.getTime() > IDEMPOTENCY_MS;
      if (reusable) continue;
      // The first request may have been cut off before it queued the run, so make sure it is queued.
      if (earlier.status === 'RUNNING') await enqueueRun(id, earlier.version, earlier.trigger as unknown as TriggerPayload);
      return { runId: id, duplicate: true };
    }
  }

  try {
    await enqueueRun(run.id, version, triggerPayload);
  } catch (err) {
    log.error({ err, runId: run.id }, 'could not queue run');
    // Matches only if no worker has claimed it. After this none can, even if the job did reach Redis.
    const { count } = await prisma.pipelineRun.updateMany({
      where: { id: run.id, status: 'RUNNING', startedAt: run.startedAt },
      data: { status: 'FAILED', finishedAt: new Date(), error: NEVER_STARTED },
    });
    if (count > 0) throw err;
  }
  return { runId: run.id, duplicate: false };
}

export const queueGuide = (job: GuideJobData) => add(() => guideQueue.add('guide', job, { jobId: job.id }));

/** Whether a guide's job is still waiting or running. If Redis can't say, assume it is. */
export async function isGuideQueued(id: string): Promise<boolean> {
  if (failFastRedis.status !== 'ready') return true;
  try {
    const state = await guideQueue.getJobState(id);
    return state !== 'unknown' && state !== 'failed' && state !== 'completed';
  } catch {
    return true;
  }
}

export const closeQueues = () => Promise.allSettled([pipelineQueue.close(), guideQueue.close()]);
