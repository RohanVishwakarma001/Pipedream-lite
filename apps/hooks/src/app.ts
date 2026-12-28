import { endpointAad, type SecretBox } from '@app/crypto';
import { schema, type Db } from '@app/db';
import { ingestEvent, type EngineQueue, type Logger } from '@app/engine';
import type { Registry } from '@app/integrations';
import { eq } from 'drizzle-orm';
import express, { type ErrorRequestHandler } from 'express';

const { webhookEndpoints, workflows } = schema;

export interface HooksDeps {
  db: Db;
  queue: Pick<EngineQueue, 'advance'>;
  registry: Registry;
  secrets: SecretBox;
  log: Logger;
}

/**
 * Receives webhooks. The status codes matter: a vendor resends anything that isn't 2xx,
 * and some switch the webhook off after a day of failures.
 */
export function createHooksApp({ db, queue, registry, secrets, log }: HooksDeps) {
  const app = express();
  app.disable('x-powered-by');

  app.get('/health', (_req, res) => { res.json({ status: 'ok' }); });

  app.post(
    '/hooks/:key',
    // Raw bytes: signatures are computed over exactly what was sent.
    express.raw({ type: () => true, limit: '1mb', inflate: false }),
    async (req, res) => {
      const endpoint = await findEndpoint(db, String(req.params.key));
      const trigger = endpoint && registry.getTrigger(endpoint.nodeType);
      if (!endpoint || !trigger) return void res.sendStatus(404);

      const request = { raw: Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0), headers: req.headers };
      const secret = endpoint.secretEnc === null ? null : secrets.decrypt(endpoint.secretEnc, endpointAad(endpoint.id));
      if (!trigger.verify({ ...request, secret })) return void res.sendStatus(401);

      // A paused workflow still answers 200, or the vendor would disable the customer's webhook.
      if (endpoint.status !== 'active' || !endpoint.versionId) return void res.sendStatus(200);

      const config = trigger.config.parse(endpoint.config);
      let event;
      try {
        event = trigger.parse({ ...request, config });
      } catch (err) {
        log.warn({ err, endpointId: endpoint.id }, 'unreadable webhook body');
        return void res.sendStatus(400);
      }
      if (!event) return void res.sendStatus(200); // not an event this workflow wants

      const { workspaceId, workflowId, versionId } = endpoint;
      const runId = await ingestEvent(db, { endpointId: endpoint.id, workspaceId, workflowId, versionId }, event);
      if (runId) {
        await queue.advance(runId)
          .catch((err: unknown) => log.warn({ err, runId }, 'could not enqueue run; the sweeper will'));
      }
      res.sendStatus(200);
    },
  );

  const onError: ErrorRequestHandler = (err, _req, res, next) => {
    if (res.headersSent) return next(err);
    const status = typeof err?.status === 'number' && err.status < 500 ? err.status : 500; // 413 for large bodies
    if (status === 500) log.error({ err }, 'webhook not saved; the sender will retry');
    res.sendStatus(status);
  };
  app.use(onError);
  return app;
}

async function findEndpoint(db: Db, key: string) {
  const [row] = await db
    .select({
      id: webhookEndpoints.id, workspaceId: webhookEndpoints.workspaceId, workflowId: webhookEndpoints.workflowId,
      nodeType: webhookEndpoints.nodeType, config: webhookEndpoints.config, secretEnc: webhookEndpoints.secretEnc,
      status: workflows.status, versionId: workflows.activeVersionId,
    })
    .from(webhookEndpoints)
    .innerJoin(workflows, eq(workflows.id, webhookEndpoints.workflowId))
    .where(eq(webhookEndpoints.key, key));
  return row;
}
