import { Router, type Request, type Response } from 'express';
import { WEBHOOKS_PER_MINUTE } from '../lib/env';
import { cached, digest, invalidate } from '../lib/kv';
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
export const forgetWebhook = (webhookKey: string) => invalidate(cacheKey(webhookKey));

async function loadTarget(webhookKey: string): Promise<Target | null> {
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
  return { isDeployed: pipeline.isDeployed, version: pipeline.versions[0] ?? null };
}

// All methods: POST /webhook/:webhookKey
const handler = async (req: Request, res: Response) => {
  try {
    const target = await cached(cacheKey(req.params.webhookKey), CACHE_MS, () => loadTarget(req.params.webhookKey));
    if (!target) return res.status(404).json({ error: 'Pipeline not found' });
    if (!target.isDeployed || !target.version) return res.status(400).json({ error: 'Pipeline is not deployed' });
    const { pipelineId } = target.version;

    const triggerPayload: TriggerPayload = {
      method: req.method,
      headers: req.headers as Record<string, string>,
      body: req.body,
      query: req.query as Record<string, string>,
      params: req.params,
      timestamp: new Date().toISOString(),
    };
    // A sender that retries with the same Idempotency-Key gets the first run back, not a second one.
    const { runId, duplicate } = await startRun(target.version, triggerPayload, req.get('idempotency-key'));
    res.json({ accepted: true, ...(duplicate && { duplicate }), runId, pipelineId });
  } catch (err) {
    log.error({ err }, 'webhook failed');
    if (err instanceof QueueDownError) {
      return res.status(503).set('Retry-After', '10').json({ error: 'Temporarily unable to start runs. Try again shortly.' });
    }
    res.status(500).json({ error: 'Internal server error' });
  }
};

router.all('/:webhookKey', limitPerMinute('webhook', WEBHOOKS_PER_MINUTE, (req) => req.params.webhookKey), handler);

export default router;
