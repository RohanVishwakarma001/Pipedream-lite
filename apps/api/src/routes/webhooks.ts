import { Router, type Request, type Response } from 'express';
import { WEBHOOKS_PER_MINUTE } from '../lib/env';
import { claim, digest, forget, isPending, readCache, settleClaim, writeCache } from '../lib/kv';
import { limitPerMinute } from '../lib/limits';
import { log } from '../lib/log';
import { prisma } from '../lib/prisma';
import { QueueDownError, startRun } from '../lib/queue';
import type { TriggerPayload } from '../types';

const router = Router();

interface Target {
  isDeployed: boolean;
  version: { id: string; pipelineId: string; nodes: unknown; edges: unknown } | null;
}

/** Short, because it is also how long a change could go unnoticed if clearing the cache fails. */
const CACHE_MS = 30_000;
const cacheKey = (webhookKey: string) => `webhook:${digest(webhookKey)}`;

/** Call after anything that changes what a webhook runs: deploy, rollback or delete. */
export const forgetWebhook = (webhookKey: string) => forget(cacheKey(webhookKey));

async function findTarget(webhookKey: string): Promise<Target | null> {
  const cached = await readCache<Target>(cacheKey(webhookKey));
  if (cached) return cached;
  const pipeline = await prisma.pipeline.findUnique({
    where: { webhookKey },
    select: {
      isDeployed: true,
      versions: {
        where: { isActive: true },
        take: 1,
        select: { id: true, pipelineId: true, nodes: true, edges: true },
      },
    },
  });
  if (!pipeline) return null;
  const target = { isDeployed: pipeline.isDeployed, version: pipeline.versions[0] ?? null };
  await writeCache(cacheKey(webhookKey), target, CACHE_MS);
  return target;
}

const IDEMPOTENCY_MS = 24 * 60 * 60_000;
/** Short, so a crash halfway through a request doesn't block its retries for a day. */
const PENDING_MS = 60_000;

// All methods: POST /webhook/:webhookKey
const handler = async (req: Request, res: Response) => {
  let claimed: string | null = null;
  try {
    const target = await findTarget(req.params.webhookKey);
    if (!target) return res.status(404).json({ error: 'Pipeline not found' });
    if (!target.isDeployed || !target.version) return res.status(400).json({ error: 'Pipeline is not deployed' });
    const { pipelineId } = target.version;

    // A sender that retries with the same Idempotency-Key gets the first run back, not a second one.
    const header = req.get('idempotency-key');
    if (header) {
      const key = `idempotency:${pipelineId}:${digest(header)}`;
      const earlier = await claim(key, PENDING_MS);
      if (earlier && isPending(earlier)) {
        return res.status(409).set('Retry-After', '1').json({ error: 'A request with this Idempotency-Key is still being handled' });
      }
      if (earlier) return res.json({ accepted: true, duplicate: true, runId: earlier, pipelineId });
      claimed = key;
    }

    const triggerPayload: TriggerPayload = {
      method: req.method,
      headers: req.headers as Record<string, string>,
      body: req.body,
      query: req.query as Record<string, string>,
      params: req.params,
      timestamp: new Date().toISOString(),
    };
    const runId = await startRun(target.version, triggerPayload);
    if (claimed) {
      const key = claimed;
      claimed = null; // The run is queued, so the key must never be released now.
      await settleClaim(key, runId, IDEMPOTENCY_MS).catch((err) => log.warn({ err, runId }, 'could not save idempotency key'));
    }
    res.json({ accepted: true, runId, pipelineId });
  } catch (err) {
    if (claimed) await forget(claimed);
    log.error({ err }, 'webhook failed');
    if (err instanceof QueueDownError) {
      return res.status(503).set('Retry-After', '10').json({ error: 'Temporarily unable to start runs. Try again shortly.' });
    }
    res.status(500).json({ error: 'Internal server error' });
  }
};

router.all('/:webhookKey', limitPerMinute('webhook', WEBHOOKS_PER_MINUTE, (req) => req.params.webhookKey), handler);

export default router;
