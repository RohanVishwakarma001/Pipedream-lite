# "Pipedream for India": Engineering & MVP Blueprint

> **Built so far (Days 1-7). Where the code differs from this document, the code is right:**
> - Webhook ingress is its own app, `apps/hooks`, because the prototype still lives in `apps/api` until the dashboard API replaces it in Week 2.
> - The queue is chosen by `QUEUE_URL`. Production uses Redis; a `postgres://` URL also works, for development without Redis.
> - The sweeper is a timer in each worker, not a queued job, so it survives the queue being emptied.
> - A run's error becomes `needs_review` only if the action had really started. A crash before that is retried.
> - Not built yet: per-workspace throttling (D25), task counting and quotas (D22-23).

## Context

Global automation tools are expensive in INR and thin on Indian integrations. The goal is to turn the `Pipedream-lite` prototype into a multi-tenant SaaS for Indian D2C brands, agencies and startups, with an MVP launch in 30 days.

**Decided with you:** convert this repo to a monorepo; launch with D2C integrations first; one person, full-time.

**What approving this plan starts:** Days 1-3 only (section 6): the monorepo, database schema, crypto and CI. These need no vendor accounts. The rest is the roadmap.

### Decisions at a glance

| Topic | Decision | Reason |
|---|---|---|
| Backend | Express 5 + TypeScript. No FastAPI. | Adapters, types and schemas are shared by web, api and worker. A second language buys nothing yet. |
| ORM | Drizzle 0.45.x (1.0 is still a release candidate) | Replaces Prisma. The engine needs `FOR UPDATE`, `ON CONFLICT` and partial indexes. |
| Source of truth | **Postgres holds all run state. Redis only delivers and delays work.** | Losing Redis must not lose a paid order. |
| Job size | One BullMQ job per **step**, not per run | Retries and delays hold no worker slot, and a crash resumes at the failed step. |
| Runtime | Node 24 LTS, `isolated-vm` **6.x** | npm's latest (7.x) targets Node 26. |
| Code steps | JavaScript only, in a separate service with no secrets and no network | Python waits for microVM or gVisor isolation. |
| Live logs | SSE + Redis pub/sub, replacing Socket.io | The worker becomes a separate process, so in-process `io` stops working. |
| Auth | Better Auth (email + Google) with its Drizzle adapter | No per-user fee, and data stays in our database. |
| Billable task | One **successful action step**. Triggers, filters, delays, retries and failures are free. | Predictable for customers. |

Pricing check: order → WhatsApp + Shiprocket order + AWB + Sheets row = 4 tasks. Free covers about 125 such orders a month, Starter about 2,500, Growth about 12,500. Meta bills WhatsApp messages directly to the customer, so say so on the pricing page.

### What the prototype gives us

**Port**
- `client/src/components/pipeline/PipelineCanvas.tsx`, `nodes/BaseNode.tsx`, `NodePalette.tsx`, `ExecutionLogViewer.tsx`
- `server/src/services/cycleDetection.ts` (`hasCycle`, `topologicalSort`), moved as is
- The version / deploy / rollback model in `server/src/routes/pipelines.ts`

**Rewrite, because each is unsafe or wrong for multi-tenant use**
- `sandboxExecutor.ts`: uses Node's `vm`, which is not a security boundary. Any user could take over the server.
- `executionEngine.ts`
  - Retrying a job would re-run every step and re-send messages.
  - `delay` sleeps inside a worker slot.
  - `http_request` can reach internal addresses (SSRF).
  - Skipped nodes are never logged: it calls `updateMany` on rows that were never created.
- `routes/webhooks.ts`: no signature check or dedupe, and `express.json()` discards the raw bytes that HMAC needs.
- `interpolateTemplate`: substitutes into a JSON *string*, so a quote in a customer's name breaks or alters the payload.
- `lib/socket.ts`: anyone can subscribe to any run. There is also no auth or tenancy anywhere.
- `NodeConfigPanel.tsx`: 411 lines of `if (node.type === …)`, replaced by a form generated from adapter schemas.

---

## 1. System architecture & data flow

```
Razorpay ──POST /hooks/:key──▶ apps/api
                                1. read raw body (max 1 MB), look up endpoint
                                2. verify HMAC on raw bytes ──✗──▶ 401
                                3. ONE Postgres transaction:
                                     INSERT trigger_events ON CONFLICT DO NOTHING
                                     INSERT execution_runs (status = queued)
                                4. enqueue "advance", respond 200
                                         │
                      Redis / BullMQ queue "engine"
                                         │
                                     apps/worker
                    advance(run): lock run → find ready steps → enqueue them
                    step(run, node): claim → resolve templates → decrypt creds
                          │            → adapter.run() → save log → advance
                          ├──▶ vendor APIs (through safeFetch)
                          └──▶ apps/sandbox (code steps; no secrets, no egress)
                                         │
              Postgres logs  +  Redis pub/sub ──▶ api SSE ──▶ browser

Sweeper, every 30 s: re-enqueues anything Postgres says is due but Redis lost.
```

### Ingress rules

- **Respond in under 300 ms (p99).** Razorpay treats a reply slower than 5 s as failed and resends.
- **Return 200 for duplicates and paused workflows.** Razorpay retries non-2xx for 24 h, then *disables the customer's webhook*. A paused workflow must not cause that.
- **Return 500 only if the Postgres commit failed.** The vendor's retry then helps us. If Redis is down after the commit, still return 200, because the sweeper delivers the run.
- Mount `/hooks` with `express.raw({ type: '*/*', limit: '1mb' })` **before** `express.json()`.

```ts
// apps/api/src/routes/hooks.ts
hooks.post('/:key', async (req, res) => {
  const ep = await findEndpoint(req.params.key);
  if (!ep) return res.sendStatus(404);
  const trigger = getTrigger(ep.nodeType);
  const raw: Buffer = Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0);

  const secret = ep.secretEnc ? decrypt(ep.secretEnc, `endpoint:${ep.id}`) : null;
  if (!trigger.verify({ raw, headers: req.headers, secret })) return res.sendStatus(401);

  const event = trigger.parse({ raw, headers: req.headers, config: ep.config });
  if (!event || !ep.activeVersionId) return res.sendStatus(200); // unsubscribed or paused

  const runId = await db.transaction(async (tx) => {
    const [evt] = await tx.insert(triggerEvents)
      .values({ workspaceId: ep.workspaceId, endpointId: ep.id, dedupeKey: event.dedupeKey })
      .onConflictDoNothing()
      .returning({ id: triggerEvents.id });
    if (!evt) return null; // duplicate delivery
    const [run] = await tx.insert(executionRuns).values({
      workspaceId: ep.workspaceId, workflowId: ep.workflowId, versionId: ep.activeVersionId!,
      triggerEventId: evt.id, source: 'webhook', triggerData: event.output,
    }).returning({ id: executionRuns.id });
    return run!.id;
  });

  if (runId) await enqueueAdvance(runId).catch((e) => log.warn(e, 'sweeper will pick up'));
  res.sendStatus(200);
});
```

Give the Redis producer a 1 s command timeout and disable its offline queue, so a Redis outage cannot hold the response open.

### Idempotency: three layers

| Layer | Prevents | Mechanism |
|---|---|---|
| Event | The vendor resending a webhook | `UNIQUE(endpoint_id, dedupe_key)` |
| Step claim | Two workers running one step | Conditional `UPDATE … RETURNING`, with the attempt number as a fence |
| Side effect | Sending twice after a crash or timeout | Each action declares `retrySafety` |

**Dedupe keys**

| Source | Key |
|---|---|
| Razorpay | `x-razorpay-event-id` (automatic retries keep it) |
| Shopify | `X-Shopify-Webhook-Id` |
| WooCommerce | `X-WC-Webhook-Delivery-ID` |
| Generic webhook | `Idempotency-Key` header if sent, otherwise a random ID |

Never hash the body for generic webhooks: two identical payloads can both be legitimate.

**The case most platforms hide:** we POST to WhatsApp and the connection drops. Was it sent? Exactly-once is impossible here. Actions marked `retrySafety: 'unsafe'` go to `needs_review`, and the user chooses "Retry" or "Mark as done". A missed message can be fixed; a double shipment costs money.

### Retries

- Delay is `10 s × 5^(attempt−1)`, capped at 2 h, with ±20 % jitter: about 10 s, 50 s, 4 min, 21 min, 1 h 44 min. That is 6 attempts over roughly 2 hours, enough to outlast a typical vendor outage.
- `Retry-After` overrides the formula.
- The attempt counter lives in Postgres and each retry is a new *delayed* BullMQ job. Do not also set BullMQ `attempts`: two retry systems will disagree.

| Error | Example | Result |
|---|---|---|
| `RetryableError` | 429, connection refused | Back off and retry |
| `PermanentError` | 400, unapproved template | Fail now |
| `AuthError` | 401, revoked token | Fail, mark connection `broken`, email the owner |
| `AmbiguousError` | Timeout after sending | Retry if `safe`, otherwise `needs_review` |

---

## 2. Database schema (Drizzle)

`packages/db/src/schema.ts`. Better Auth's CLI generates its own `sessions`, `accounts` and `verifications` tables.

```ts
import { sql } from 'drizzle-orm';
import { pgTable, pgEnum, text, uuid, integer, boolean, jsonb, timestamp, date,
  index, uniqueIndex, unique, primaryKey, foreignKey, type AnyPgColumn } from 'drizzle-orm/pg-core';
import { v7 as uuidv7 } from 'uuid';
import type { Graph } from '@app/core';

const id = () => uuid('id').primaryKey().$defaultFn(() => uuidv7());
const ts = (name: string) => timestamp(name, { withTimezone: true });
const createdAt = () => ts('created_at').notNull().defaultNow();
const updatedAt = () => ts('updated_at').notNull().defaultNow().$onUpdate(() => new Date());

export const planEnum = pgEnum('plan', ['free', 'starter', 'growth']);
export const roleEnum = pgEnum('member_role', ['owner', 'admin', 'editor', 'viewer']);
export const connectionStatus = pgEnum('connection_status', ['active', 'broken', 'revoked']);
export const workflowStatus = pgEnum('workflow_status', ['draft', 'active', 'paused']);
export const runSource = pgEnum('run_source', ['webhook', 'test', 'replay']);
export const runStatus = pgEnum('run_status',
  ['queued', 'running', 'held_quota', 'succeeded', 'failed', 'needs_review', 'cancelled']);
export const stepStatus = pgEnum('step_status',
  ['queued', 'running', 'waiting', 'succeeded', 'failed', 'skipped', 'needs_review']);

// ── Identity & tenancy ─────────────────────────────────────────────
export const users = pgTable('users', {
  id: text('id').primaryKey(), // Better Auth issues text ids
  name: text('name').notNull(),
  email: text('email').notNull().unique(),
  emailVerified: boolean('email_verified').notNull().default(false),
  image: text('image'),
  createdAt: createdAt(), updatedAt: updatedAt(),
});

export const workspaces = pgTable('workspaces', {
  id: id(),
  name: text('name').notNull(),
  slug: text('slug').notNull().unique(),
  plan: planEnum('plan').notNull().default('free'),
  gstin: text('gstin'), // for B2B tax invoices
  razorpaySubscriptionId: text('razorpay_subscription_id').unique(),
  createdAt: createdAt(), updatedAt: updatedAt(),
});

export const workspaceMembers = pgTable('workspace_members', {
  workspaceId: uuid('workspace_id').notNull().references(() => workspaces.id, { onDelete: 'cascade' }),
  userId: text('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  role: roleEnum('role').notNull().default('editor'),
  createdAt: createdAt(),
}, (t) => [primaryKey({ columns: [t.workspaceId, t.userId] }), index('members_user_idx').on(t.userId)]);

// ── Encrypted credentials ──────────────────────────────────────────
export const connections = pgTable('connections', {
  id: id(),
  workspaceId: uuid('workspace_id').notNull().references(() => workspaces.id, { onDelete: 'cascade' }),
  provider: text('provider').notNull(), // 'whatsapp_cloud', 'shiprocket', …
  name: text('name').notNull(),
  externalAccountId: text('external_account_id'), // shop domain, WABA id
  secretEnc: text('secret_enc').notNull(), // "k1.iv.tag.ciphertext"
  expiresAt: ts('expires_at'),
  status: connectionStatus('status').notNull().default('active'),
  lastError: text('last_error'),
  createdAt: createdAt(), updatedAt: updatedAt(),
}, (t) => [
  unique('connections_ws_id_uq').on(t.workspaceId, t.id), // target of the tenant-safe FK
  index('connections_account_idx').on(t.provider, t.externalAccountId),
  index('connections_refresh_idx').on(t.expiresAt).where(sql`status = 'active'`),
]);

// ── Workflows ──────────────────────────────────────────────────────
export const workflows = pgTable('workflows', {
  id: id(),
  workspaceId: uuid('workspace_id').notNull().references(() => workspaces.id, { onDelete: 'cascade' }),
  name: text('name').notNull(),
  status: workflowStatus('status').notNull().default('draft'),
  draftGraph: jsonb('draft_graph').$type<Graph>().notNull(), // autosaved by the editor
  activeVersionId: uuid('active_version_id')
    .references((): AnyPgColumn => workflowVersions.id, { onDelete: 'set null' }),
  createdAt: createdAt(), updatedAt: updatedAt(),
}, (t) => [index('workflows_ws_idx').on(t.workspaceId, t.updatedAt.desc())]);

export const workflowVersions = pgTable('workflow_versions', { // immutable, created on publish
  id: id(),
  workflowId: uuid('workflow_id').notNull().references(() => workflows.id, { onDelete: 'cascade' }),
  version: integer('version').notNull(),
  graph: jsonb('graph').$type<Graph>().notNull(),
  publishedBy: text('published_by').references(() => users.id, { onDelete: 'set null' }),
  createdAt: createdAt(),
}, (t) => [uniqueIndex('versions_uq').on(t.workflowId, t.version)]);

// Lookup table written on publish. The engine executes `graph`, never this.
// It answers "which workflows use this connection?" and blocks deleting one in use.
export const workflowSteps = pgTable('workflow_steps', {
  id: id(),
  workspaceId: uuid('workspace_id').notNull().references(() => workspaces.id, { onDelete: 'cascade' }),
  versionId: uuid('version_id').notNull().references(() => workflowVersions.id, { onDelete: 'cascade' }),
  nodeId: text('node_id').notNull(),
  stepKey: text('step_key').notNull(), // the name used in {{steps.<key>}}
  nodeType: text('node_type').notNull(),
  connectionId: uuid('connection_id'),
}, (t) => [
  uniqueIndex('steps_node_uq').on(t.versionId, t.nodeId),
  uniqueIndex('steps_key_uq').on(t.versionId, t.stepKey),
  index('steps_connection_idx').on(t.connectionId),
  // Composite FK: the database itself rejects using another tenant's connection.
  foreignKey({ columns: [t.workspaceId, t.connectionId],
    foreignColumns: [connections.workspaceId, connections.id] }),
]);

// ── Triggers ───────────────────────────────────────────────────────
export const webhookEndpoints = pgTable('webhook_endpoints', {
  id: id(),
  workspaceId: uuid('workspace_id').notNull().references(() => workspaces.id, { onDelete: 'cascade' }),
  workflowId: uuid('workflow_id').notNull().unique().references(() => workflows.id, { onDelete: 'cascade' }),
  key: text('key').notNull().unique(), // 32 random bytes, base64url
  nodeType: text('node_type').notNull(),
  config: jsonb('config').notNull().default({}),
  secretEnc: text('secret_enc'),
  connectionId: uuid('connection_id'),
  createdAt: createdAt(),
}, (t) => [
  index('endpoints_connection_idx').on(t.connectionId),
  foreignKey({ columns: [t.workspaceId, t.connectionId], // tenant-safe, as in workflow_steps
    foreignColumns: [connections.workspaceId, connections.id] }),
]);

export const triggerEvents = pgTable('trigger_events', { // dedupe ledger, kept 30 days
  id: id(),
  workspaceId: uuid('workspace_id').notNull().references(() => workspaces.id, { onDelete: 'cascade' }),
  endpointId: uuid('endpoint_id').notNull().references(() => webhookEndpoints.id, { onDelete: 'cascade' }),
  dedupeKey: text('dedupe_key').notNull(),
  receivedAt: ts('received_at').notNull().defaultNow(),
}, (t) => [
  uniqueIndex('events_dedupe_uq').on(t.endpointId, t.dedupeKey),
  index('events_received_idx').on(t.receivedAt),
]);

// ── Execution ──────────────────────────────────────────────────────
export const executionRuns = pgTable('execution_runs', {
  id: id(),
  workspaceId: uuid('workspace_id').notNull().references(() => workspaces.id, { onDelete: 'cascade' }),
  workflowId: uuid('workflow_id').notNull().references(() => workflows.id, { onDelete: 'cascade' }),
  versionId: uuid('version_id').notNull().references(() => workflowVersions.id, { onDelete: 'cascade' }),
  triggerEventId: uuid('trigger_event_id').unique()
    .references(() => triggerEvents.id, { onDelete: 'set null' }),
  replayOf: uuid('replay_of'),
  source: runSource('source').notNull(),
  status: runStatus('status').notNull().default('queued'),
  triggerData: jsonb('trigger_data').notNull(),
  error: text('error'),
  createdAt: createdAt(), updatedAt: updatedAt(), finishedAt: ts('finished_at'),
}, (t) => [
  index('runs_workflow_idx').on(t.workflowId, t.createdAt.desc()),
  index('runs_ws_idx').on(t.workspaceId, t.createdAt.desc()),
  index('runs_open_idx').on(t.updatedAt).where(sql`status in ('queued', 'running')`), // sweeper
  index('runs_held_idx').on(t.workspaceId).where(sql`status = 'held_quota'`),
]);

// One row per (run, node): both the live state and the log.
export const executionStepLogs = pgTable('execution_step_logs', {
  id: id(),
  workspaceId: uuid('workspace_id').notNull().references(() => workspaces.id, { onDelete: 'cascade' }),
  runId: uuid('run_id').notNull().references(() => executionRuns.id, { onDelete: 'cascade' }),
  nodeId: text('node_id').notNull(),
  stepKey: text('step_key').notNull(),
  nodeType: text('node_type').notNull(),
  status: stepStatus('status').notNull().default('queued'),
  attempt: integer('attempt').notNull().default(0),
  attemptErrors: jsonb('attempt_errors').$type<{ attempt: number; at: string; message: string }[]>()
    .notNull().default([]),
  branch: text('branch'), // 'true' | 'false' for filters
  input: jsonb('input'),  // after templating, secrets never included
  output: jsonb('output'),
  error: text('error'),
  nextAttemptAt: ts('next_attempt_at'),
  leaseUntil: ts('lease_until'),
  startedAt: ts('started_at'), finishedAt: ts('finished_at'), createdAt: createdAt(),
}, (t) => [
  uniqueIndex('step_logs_run_node_uq').on(t.runId, t.nodeId),
  index('step_logs_due_idx').on(t.nextAttemptAt).where(sql`status in ('queued', 'waiting')`),
  index('step_logs_lease_idx').on(t.leaseUntil).where(sql`status = 'running'`),
]);

export const usagePeriods = pgTable('usage_periods', {
  workspaceId: uuid('workspace_id').notNull().references(() => workspaces.id, { onDelete: 'cascade' }),
  periodStart: date('period_start').notNull(), // billing-cycle start, IST
  tasksUsed: integer('tasks_used').notNull().default(0),
  tasksLimit: integer('tasks_limit').notNull(),
}, (t) => [primaryKey({ columns: [t.workspaceId, t.periodStart] })]);
```

- **Tenancy:** route code never imports `db`. It calls `forWorkspace(workspaceId).workflows.list()`, and a lint rule enforces that. The engine uses `db` directly. Add Postgres RLS after launch.
- **Quota:** checked when a run starts; tasks are added in the same transaction that marks a step succeeded. Over quota, runs become `held_quota` and resume on upgrade. They expire after 7 days. Never silently drop an order.
- **Retention:** 7 / 30 / 90 days by plan, deleted in batches. Add monthly partitions once the step log passes about 50 M rows.
- **Step output limit:** 256 KB. Larger output fails with a clear message.

### Credential encryption (`packages/crypto`)

```ts
const ring: Record<string, Buffer> = loadKeyRing(); // { k1: <32 bytes> } from the secret manager
const CURRENT = 'k1';

export function encrypt(plain: string, aad: string): string {
  const iv = randomBytes(12);
  const c = createCipheriv('aes-256-gcm', ring[CURRENT]!, iv);
  c.setAAD(Buffer.from(aad));
  const ct = Buffer.concat([c.update(plain, 'utf8'), c.final()]);
  return [CURRENT, iv, c.getAuthTag(), ct]
    .map((p) => (typeof p === 'string' ? p : p.toString('base64url'))).join('.');
}

export function decrypt(token: string, aad: string): string {
  const [kid, iv, tag, ct] = token.split('.');
  const key = ring[kid!];
  if (!key) throw new Error('unknown encryption key');
  const d = createDecipheriv('aes-256-gcm', key, Buffer.from(iv!, 'base64url'), { authTagLength: 16 });
  d.setAAD(Buffer.from(aad));
  d.setAuthTag(Buffer.from(tag!, 'base64url'));
  return Buffer.concat([d.update(Buffer.from(ct!, 'base64url')), d.final()]).toString('utf8');
}
```

For connections, AAD is `` `${workspaceId}:${connectionId}` ``, so a ciphertext copied to another tenant's row will not decrypt. The key-ID prefix allows rotation. The API never returns a secret, only a masked hint.

---

## 3. Workflow execution engine

### Graph format (`packages/core/src/graph.ts`)

```ts
export interface GraphNode {
  id: string;            // stable, never shown
  key: string;           // 'trigger', 'send_whatsapp': used in templates
  type: string;          // 'razorpay.payment', 'whatsapp.send_template'
  name: string;
  config: Record<string, unknown>; // may contain {{templates}}
  connectionId?: string;
  onError?: 'stop' | 'continue';
  position: { x: number; y: number };
}
export interface GraphEdge { id: string; source: string; target: string; sourceHandle?: string | null }
export interface Graph { schemaVersion: 1; nodes: GraphNode[]; edges: GraphEdge[] }
```

**Publish checks:** exactly one trigger with key `trigger`; no cycles; no unreachable nodes; unique keys; every template refers to an *upstream* step; required fields filled; connections active and owned by this workspace.

### Planning: a pure, unit-testable function

```ts
const TERMINAL = new Set(['succeeded', 'failed', 'skipped', 'needs_review']);

export function planNext(graph: Graph, steps: Map<string, { status: string; branch: string | null }>) {
  const nodes = new Map(graph.nodes.map((n) => [n.id, n]));
  const status = new Map([...steps].map(([id, s]) => [id, s.status]));
  const ready: string[] = [], skipped: string[] = [];

  for (const id of topologicalSort([...nodes.keys()], graph.edges)) {
    if (status.has(id)) continue;
    const incoming = graph.edges.filter((e) => e.target === id);
    if (!incoming.length || !incoming.every((e) => TERMINAL.has(status.get(e.source) ?? ''))) continue;

    const active = incoming.some((e) => {
      const st = status.get(e.source);
      const ok = st === 'succeeded' || (st === 'failed' && nodes.get(e.source)!.onError === 'continue');
      const branch = steps.get(e.source)?.branch ?? null;
      return ok && (branch === null || e.sourceHandle === branch);
    });
    if (active) ready.push(id);
    else { skipped.push(id); status.set(id, 'skipped'); } // cascades in this same pass
  }
  return { ready, skipped };
}
```

A node with several parents waits for all of them and runs if at least one path is active.

**`advance(runId)`**, in one transaction:
1. `SELECT … FOR UPDATE` on the run, so parallel branches finishing together cannot double-schedule.
2. On first pass, check quota and insert the trigger's step row as `succeeded`.
3. If a step failed with `onError: 'stop'`, or needs review, schedule nothing new. Otherwise call `planNext`, then insert `queued` and `skipped` rows.
4. If nothing is queued, running or waiting, set the final run status.
5. **After commit**, enqueue the ready steps.

### Step processing

```ts
export async function processStep(job: Job<{ stepId: string }>, token?: string) {
  await throttle(job, token);               // may move the job to delayed; uses no attempt
  const step = await claim(job.data.stepId);
  if (!step) return;                        // already done, or another worker has it

  const { node, action, connection, scope } = await loadStep(step);
  try {
    const input = action.input.parse(resolveTemplates(node.config, scope));
    await saveInput(step, input);
    const result = await action.run({
      input, credentials: await openCredentials(connection), idempotencyKey: step.id,
      fetch: safeFetch, signal: AbortSignal.timeout(action.timeoutMs ?? 30_000), log,
    });
    await completeStep(step, result);       // one tx: log + tasks_used, WHERE attempt = step.attempt
  } catch (err) {
    await handleStepError(step, action, err); // the error table in section 1
  }
  await advance(step.runId);
}
```

```sql
-- claim(): the only way a step becomes 'running'
UPDATE execution_step_logs
   SET status = 'running', attempt = attempt + 1, started_at = now(),
       lease_until = now() + interval '90 seconds'
 WHERE id = $1 AND status IN ('queued', 'waiting')
   AND (next_attempt_at IS NULL OR next_attempt_at <= now() + interval '2 seconds')
RETURNING *;
```

- **Job ID:** `` `${stepId}_${attempt + 1}` ``, with `removeOnComplete: true` and `removeOnFail: true`. BullMQ ignores an ID that still exists, so re-adding pending work is harmless. Keeping finished jobs would block recovery. Avoid `:` in IDs.
- **Lease:** must exceed the longest step timeout.
- **Delay step:** sets `waiting` + `next_attempt_at` and enqueues a delayed job. A 3-day delay costs nothing.
- **`throttle`:** BullMQ's per-group limits are a paid Pro feature, so build two small Redis Lua checks: concurrent steps per workspace (Free 2, Starter 10, Growth 25) and requests per connection. If over the limit, call `job.moveToDelayed(ts, token)` and throw `DelayedError`. This stops one flash sale from blocking everyone else.

**Sweeper (every 30 s)**
- Runs `queued` for over 30 s, or `running` for over 60 s with no open steps → enqueue `advance`.
- Steps `queued` or `waiting` more than 30 s past due → re-enqueue.
- Steps `running` past their lease → `waiting` if the action is retry-safe, otherwise `needs_review`.

### Templating

`{{steps.trigger.payload.email}}`: paths plus a fixed list of filters. No expressions and no `eval`.

```ts
const TOKEN = /\{\{\s*([^{}]+?)\s*\}\}/g;
const WHOLE = /^\{\{\s*([^{}]+?)\s*\}\}$/;

export function resolveTemplates(value: unknown, scope: Scope): unknown {
  if (typeof value === 'string') {
    const whole = WHOLE.exec(value);
    if (whole) return evaluate(whole[1]!, scope);             // keeps numbers, arrays, objects
    return value.replace(TOKEN, (_, e: string) => toText(evaluate(e, scope)));
  }
  if (Array.isArray(value)) return value.map((v) => resolveTemplates(v, scope));
  if (value && typeof value === 'object')
    return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, resolveTemplates(v, scope)]));
  return value;
}

function evaluate(expr: string, scope: Scope): unknown {
  const [path, ...filters] = expr.split('|').map((s) => s.trim());
  let cur: unknown = scope;
  for (const seg of parsePath(path!))
    cur = cur !== null && typeof cur === 'object' && Object.hasOwn(cur, seg)
      ? (cur as Record<string, unknown>)[seg] : undefined;    // own properties only
  for (const f of filters) cur = applyFilter(f, cur);
  if (cur === undefined) throw new PermanentError(`No value found for {{${expr}}}`);
  return cur;
}

export function parsePath(path: string): string[] { // a.b[0]["First Name"]
  const seg = /(?:^|\.)([\w$][\w$-]*)|\[(\d+)\]|\["([^"]+)"\]/gy;
  const out: string[] = [];
  while (seg.lastIndex < path.length) {
    const m = seg.exec(path);
    if (!m) throw new PermanentError(`Invalid path: ${path}`);
    out.push((m[1] ?? m[2] ?? m[3])!);
  }
  return out;
}
```

- **Resolves the parsed object, not a JSON string**, so customer data cannot break the structure.
- **Missing values fail loudly.** The prototype inserted an empty string, which would send "Hi , your order…".
- **India-specific filters:** `phone_in` (any format → `919876543210`), `paise_to_rupees`, `inr` (`₹1,23,456.00`), `date_ist:"dd MMM yyyy"`, `default:"Customer"`.
- Renaming a step key in the editor rewrites every reference to it.

### Sandbox for code steps (`apps/sandbox`)

```ts
export async function runCode(code: string, steps: unknown) {
  const isolate = new ivm.Isolate({ memoryLimit: 64 });
  const watchdog = setTimeout(() => { if (!isolate.isDisposed) isolate.dispose(); }, 5_000);
  try {
    const ctx = await isolate.createContext();
    await ctx.global.set('__in', JSON.stringify(steps)); // strings only; never pass ivm objects
    const out = await ctx.eval(
      `(async () => { const steps = JSON.parse(__in);
         const r = await (async () => { ${code}\n })();
         return JSON.stringify(r === undefined ? null : r); })()`,
      { timeout: 3_000, promise: true, copy: true });
    if (typeof out !== 'string' || out.length > 256 * 1024) throw new Error('Output too large');
    return JSON.parse(out);
  } finally {
    clearTimeout(watchdog);
    if (!isolate.isDisposed) isolate.dispose();
  }
}
```

`isolated-vm` is in maintenance mode, and its README warns that using it does not automatically make untrusted code safe. So assume it can be escaped and make an escape worthless:
- Separate container with **no** database, Redis or encryption-key variables. Only the worker can reach it, and it has no outbound network.
- Non-root, read-only filesystem, all capabilities dropped, CPU / memory / PID limits, recycled regularly.
- A new isolate for every execution, and Node started with `--no-node-snapshot`.
- No `fetch` or npm packages in code steps; users have the HTTP step.
- **Filters use structured rules** (field, operator, value), not JavaScript.

### Outbound HTTP (`safeFetch`)

All adapters and the HTTP step use it. It allows only http/https and checks the resolved IP **at connection time** through a custom `undici` lookup, which defeats DNS rebinding. It rejects anything that isn't public unicast, including literal IPs and `169.254.169.254`. Redirects are re-checked (max 3) and responses capped at 5 MB.

---

## 4. Integration adapter pattern

`packages/integrations/src/types.ts`

```ts
import type { z } from 'zod';
import type { IncomingHttpHeaders } from 'node:http';

interface NodeMeta {
  type: `${string}.${string}`;     // 'razorpay.payment'; permanent once shipped
  name: string;
  description: string;
  icon: string;
  connection?: string;             // ConnectionDef id
  sampleOutput: unknown;           // drives the variable picker before a first run
}

export interface TriggerEvent { dedupeKey: string; output: { event: string; payload: unknown } }

export interface TriggerNode<C extends z.ZodType = z.ZodType> extends NodeMeta {
  kind: 'trigger';
  delivery: 'per_workflow' | 'app'; // 'app': one URL for all tenants (Shopify, Meta)
  config: C;
  setupGuide?: string;
  verify(r: { raw: Buffer; headers: IncomingHttpHeaders; secret: string | null }): boolean;
  /** null = valid, but not an event this workflow wants */
  parse(r: { raw: Buffer; headers: IncomingHttpHeaders; config: z.infer<C> }): TriggerEvent | null;
}

export interface ActionContext<I, Cred> {
  input: I;
  credentials: Cred;
  idempotencyKey: string;          // the same across every attempt of this step
  fetch: typeof globalThis.fetch;  // safeFetch
  signal: AbortSignal;
  log: (msg: string, data?: Record<string, unknown>) => void;
}

export interface ActionNode<I extends z.ZodType = z.ZodType, Cred = any> extends NodeMeta {
  kind: 'action';
  input: I;                        // validated AFTER templates resolve; also generates the form
  retrySafety: 'safe' | 'unsafe';
  billable: boolean;
  timeoutMs?: number;
  run(ctx: ActionContext<z.infer<I>, Cred>): Promise<{ output: unknown; branch?: string }>;
}

export type IntegrationNode = TriggerNode | ActionNode;

export interface ConnectionDef<S extends z.ZodType = z.ZodType> {
  id: string;
  name: string;
  auth: 'api_key' | 'oauth2';
  schema: S;
  test(cred: z.infer<S>, f: typeof fetch): Promise<{ accountId?: string; label: string }>;
  refresh?(cred: z.infer<S>, f: typeof fetch): Promise<{ cred: z.infer<S>; expiresAt: Date }>;
}

export const defineTrigger = <C extends z.ZodType>(n: TriggerNode<C>) => n;
export const defineAction = <Cred>() => <I extends z.ZodType>(n: ActionNode<I, Cred>) => n;
```

**Adding an app:** create `packages/integrations/src/<app>/`, export its nodes, add one line to `registry.ts`. The API serves `GET /api/integrations` with `z.toJSONSchema(node.input)`; the palette, config form and variable picker render from it. No frontend or engine change.

### Example: Razorpay trigger

```ts
export const razorpayPayment = defineTrigger({
  kind: 'trigger', type: 'razorpay.payment', delivery: 'per_workflow',
  name: 'Razorpay payment', icon: 'razorpay',
  description: 'Runs when a payment is captured or fails',
  config: z.object({
    events: z.array(z.enum(['payment.captured', 'payment.failed'])).min(1).default(['payment.captured']),
  }),
  setupGuide: 'Razorpay Dashboard → Webhooks → Add. Paste the URL and secret shown here.',
  sampleOutput: { event: 'payment.captured', payload: { id: 'pay_1', amount: 49900, currency: 'INR',
    email: 'asha@example.com', contact: '+919876543210', orderId: 'order_1', method: 'upi', notes: {} } },

  verify({ raw, headers, secret }) {
    const given = headers['x-razorpay-signature'];
    if (!secret || typeof given !== 'string') return false; // no secret means reject, never accept
    const want = Buffer.from(createHmac('sha256', secret).update(raw).digest('hex'));
    const got = Buffer.from(given);
    return want.length === got.length && timingSafeEqual(want, got);
  },

  parse({ raw, headers, config }) {
    const body = JSON.parse(raw.toString('utf8'));
    const p = body?.payload?.payment?.entity;
    if (!p || !config.events.includes(body.event)) return null;
    const eventId = headers['x-razorpay-event-id'];
    return {
      dedupeKey: typeof eventId === 'string' ? eventId : `${body.event}:${p.id}`,
      output: { event: body.event, payload: {
        id: p.id, amount: p.amount /* paise */, currency: p.currency, status: p.status,
        email: p.email, contact: p.contact, orderId: p.order_id, method: p.method,
        notes: p.notes, errorCode: p.error_code, errorDescription: p.error_description,
      } },
    };
  },
});
```

Razorpay does not guarantee event order, so a workflow must never assume `authorized` arrives before `captured`.

### Example: WhatsApp Cloud API action

```ts
type WaCred = { accessToken: string; phoneNumberId: string };
const RATE_LIMITED = new Set([4, 80007, 130429, 131048, 131056]);

export const whatsappSendTemplate = defineAction<WaCred>()({
  kind: 'action', type: 'whatsapp.send_template', connection: 'whatsapp_cloud',
  name: 'Send WhatsApp template', icon: 'whatsapp', description: 'Sends an approved template message',
  retrySafety: 'unsafe', // we have no idempotency key to rely on here
  billable: true, timeoutMs: 15_000,
  input: z.object({
    to: z.string().regex(/^\d{10,15}$/, 'Use country code + number, for example 919876543210'),
    template: z.string().min(1),
    language: z.string().default('en'),
    bodyParams: z.array(z.coerce.string().min(1)).default([]),
  }),
  sampleOutput: { messageId: 'wamid.XXX', to: '919876543210' },

  async run({ input, credentials, fetch, signal }) {
    let res: Response;
    try {
      res = await fetch(`https://graph.facebook.com/${GRAPH_VERSION}/${credentials.phoneNumberId}/messages`, {
        method: 'POST', signal,
        headers: { authorization: `Bearer ${credentials.accessToken}`, 'content-type': 'application/json' },
        body: JSON.stringify({
          messaging_product: 'whatsapp', to: input.to, type: 'template',
          template: { name: input.template, language: { code: input.language },
            components: input.bodyParams.length
              ? [{ type: 'body', parameters: input.bodyParams.map((text) => ({ type: 'text', text })) }] : [] },
        }),
      });
    } catch (e) {
      throw isConnectFailure(e) // refused / DNS: the request never left
        ? new RetryableError('Could not reach WhatsApp')
        : new AmbiguousError('Connection lost after sending');
    }
    const data: any = await res.json().catch(() => null);
    if (res.ok && data?.messages?.[0]?.id)
      return { output: { messageId: data.messages[0].id, to: input.to } };

    const err = data?.error;
    if (!err) throw new AmbiguousError(`Unreadable reply (HTTP ${res.status})`);
    if (res.status === 401 || err.code === 190) throw new AuthError(err.message);
    if (res.status === 429 || err.is_transient || RATE_LIMITED.has(err.code))
      throw new RetryableError(err.message, { retryAfterMs: parseRetryAfter(res.headers) });
    throw new PermanentError(err.error_data?.details ?? err.message);
  },
});
```

`GRAPH_VERSION` is one shared constant (`v27.0` is the newest in Meta's changelog today). Check the numeric error codes against Meta's current list while building.

### Launch integrations: what will bite

| Integration | Approach | Watch out for |
|---|---|---|
| Webhook | Optional HMAC secret | Show the last payload to build mappings from |
| Razorpay | User pastes our URL and secret | "Retry" in their simulator creates a *new* event ID; that isn't a dedupe bug |
| WooCommerce | User adds a webhook in wp-admin | Creating one sends a test ping; confirm its format |
| Shopify | OAuth app from the Dev Dashboard, `delivery: 'app'`, routed by shop domain | New admin-created custom apps ended 1 Jan 2026. A public listing needs review, so begin with custom distribution for beta stores. Confirm customer-data access rules. |
| WhatsApp Cloud | User brings their own token and phone number ID | Avoids Meta review at launch. Embedded Signup comes later. |
| Shiprocket | API-user email + password, two actions: create order, assign AWB | Token lasts 240 h, so refresh at day 8 and on 401. `unsafe` until a lookup by order ID before retrying is built. |
| Google Sheets | OAuth with `drive.file` + Google Picker | Non-sensitive scope, so lighter verification. Append is `unsafe`; "update or insert by key column" is `safe`. |

**After launch:** Facebook Lead Ads (needs App Review + Business Verification) → Zoho CRM → Interakt/Gupshup → Tally. Tally runs on the customer's own PC, so it needs a desktop connector. Treat it as a separate project.

---

## 5. Monorepo structure

pnpm workspaces + Turborepo.

```
apps/
  web/        Next.js App Router, Tailwind dark UI, @xyflow/react        ← client/
  api/        Express: auth, REST, /hooks, SSE                           ← server/src/routes
  worker/     BullMQ consumer, sweeper, token refresh, retention         ← server/src/workers
  sandbox/    isolated-vm service; imports nothing internal
packages/
  core/         graph types, planNext, topologicalSort, templates, errors  (no I/O)
  db/           Drizzle schema, migrations, forWorkspace()
  engine/       advance, processStep, claim, sweeper, queue setup
  integrations/ types, registry, one folder per app
  crypto/       AES-256-GCM key ring
  http/         safeFetch
  config/       tsconfig, eslint, zod-validated env
infra/          docker-compose.dev.yml, docker-compose.prod.yml, Caddyfile
docs/           BLUEPRINT.md, RUNBOOK.md
```

- **Dependency rule (linted):** `core` imports nothing internal; `integrations` may import `core` only; `web` never imports `db`, `engine` or `crypto`.
- **Hosting:** one VM in Mumbai (`ap-south-1`) running Caddy, web, api, worker, sandbox and Redis in Compose, plus **managed Postgres** with point-in-time recovery in the same region. No Kubernetes. Add workers by running another container.
- **Redis:** `maxmemory-policy noeviction` and AOF on. Any other eviction policy can silently delete jobs.
- **Privacy:** payloads contain customers' personal data. Redact logs, honour retention, support workspace deletion. Get legal advice on DPDP Act duties before launch.

---

## 6. 30-day checklist

### Day 1: start anything that waits on others
- [ ] Razorpay business account + KYC, with Subscriptions enabled
- [ ] Domain, privacy policy and terms pages (OAuth reviews require them)
- [ ] Google Cloud OAuth app and brand verification
- [ ] Shopify Dev Dashboard app; Shiprocket API user; WhatsApp test number and one approved template
- [ ] Meta Business Verification (for Lead Ads later)
- [ ] Line up 3-5 D2C brands as beta users

### Week 1 (Days 1-7): a durable engine, no UI
- [x] **D1-3 (approved by this plan)**: Turborepo; move `client/` and `server/` into place; Drizzle schema + first migration; `crypto`; env validation; CI for typecheck, lint, tests
- [x] D4: `core`: port graph code; `planNext`; templates and filters; unit tests
- [x] D5-6: `engine`: claim, advance, retries, sweeper; webhook ingress with dedupe
- [x] D7: `safeFetch`, HTTP action, filter, delay

**Ship gate:** 1,000 webhooks, each sent twice, while the worker is killed repeatedly and Redis is flushed once. Result: exactly 1,000 finished runs.

### Week 2 (Days 8-14): tenancy, first integrations, the editor
- [ ] D8-9: Better Auth, workspaces, roles, `forWorkspace`, cross-tenant tests
- [ ] D10: Connections API (encrypt, test, mask, delete-in-use check)
- [ ] D11: Razorpay trigger + WhatsApp action
- [ ] D12-14: Port the canvas; schema-generated config form; variable picker; draft / publish / rollback

**Ship gate:** a Razorpay *test-mode* payment sends a real WhatsApp message through a workflow built entirely in the UI.

### Week 3 (Days 15-21): D2C integrations and visibility
- [ ] D15: WooCommerce trigger
- [ ] D16-17: Shiprocket create order + assign AWB, token refresh
- [ ] D18: Google Sheets with Picker
- [ ] D19-20: Shopify OAuth + `orders/create`
- [ ] D21: Run history, live logs over SSE, replay, `needs_review` actions, failure emails

**Ship gate:** a store order → Shiprocket AWB → WhatsApp → Sheets row, and a failed step can be replayed from the UI.

### Week 4 (Days 22-30): billing, hardening, launch
- [ ] D22-23: Quotas, `held_quota`, usage meter, 80 % / 100 % emails; Razorpay Subscriptions with GST invoices
- [ ] D24: Code step + sandbox container, with escape and resource tests
- [ ] D25: Per-tenant throttling, API rate limits, security review
- [ ] D26: Production deploy, backups **and a tested restore**, Sentry, queue alerts, status page on `Downtime.so`
- [ ] D27: 6 ready-made templates (COD confirmation, payment-failed recovery, order shipped, …)
- [ ] D28-29: Beta users live; fix what they hit
- [ ] D30: Launch

**Ship gate:** 50 webhooks/s with p99 under 300 ms, no lost runs, and at least 3 beta brands with live traffic.

**If you fall behind, cut in this order:** code step → Shopify (WooCommerce stays) → live logs (poll instead) → Subscriptions (send payment links manually). **Never cut** dedupe, encryption, tenant tests, the sweeper or backups.

---

## Critical files for Days 1-3

- **Create:** `pnpm-workspace.yaml`, `turbo.json`, root `package.json`, `packages/db/src/schema.ts`, `packages/crypto/src/index.ts`, `packages/config/*`, `.github/workflows/ci.yml`, `docs/BLUEPRINT.md` (this document)
- **Move:** `client/` → `apps/web`, `server/` → `apps/api`, `docker-compose.yml` → `infra/docker-compose.dev.yml`
- **Leave running for now:** the Prisma prototype stays inside `apps/api` until the new engine replaces it on D5-6. Its database is not migrated; the new schema starts empty.
- `package-lock.json` files are replaced by one `pnpm-lock.yaml`. Local `.env` files are moved, never committed (they aren't tracked today).

**Needed from you first**
1. Git refuses to operate on this folder because another Windows account owns it. You'd need to run:
   `git config --global --add safe.directory "D:/Claude Project/Pipedream-lite"`
2. Docker wasn't found from the Git Bash shell. Install Docker Desktop, or supply Postgres and Redis URLs.

## Verification

**Days 1-3**
- `pnpm install && pnpm turbo typecheck lint test build` passes locally and in CI
- Migrations apply to an empty Postgres, and `drizzle-kit check` is clean
- Database tests: a duplicate `(endpoint_id, dedupe_key)` is rejected, and a step cannot reference another workspace's connection
- Crypto tests: round trip works; a changed ciphertext, wrong AAD or unknown key ID fails
- The moved prototype still starts, and its canvas loads in the browser

**Later stages:** the weekly ship gates, plus permanent tests for signature rejection, cross-tenant access on every route, SSRF targets, template edge cases and sandbox escapes. Independent suites run in parallel to keep CI quick.

## Facts checked, and still to confirm

**Checked on 28 Dec 2026**
- Razorpay: [5 s timeout, 24 h retries, webhook disabling, event ID](https://razorpay.com/docs/webhooks/best-practices.md); [simulator retries](https://razorpay.com/docs/webhooks/validate-test.md)
- Shopify: [dedupe and HMAC](https://shopify.dev/docs/apps/build/webhooks/verify-deliveries); [end of new legacy custom apps](https://changelog.shopify.com/posts/legacy-custom-apps-can-t-be-created-after-january-1-2026)
- [isolated-vm status and version table](https://github.com/laverdet/isolated-vm); [BullMQ job IDs](https://docs.bullmq.io/guide/jobs/job-ids)
- [Shiprocket token lifetime](https://support.shiprocket.in/support/solutions/articles/43000337456); [Google `drive.file`](https://developers.google.com/workspace/drive/api/guides/api-specific-auth); [Meta lead retrieval requirements](https://developers.facebook.com/docs/marketing-api/guides/lead-ads/retrieving)

**Confirm while building:** Shiprocket rate limits (no published number found) and duplicate-order behaviour; WooCommerce ping format and header names; Shopify customer-data approval; WhatsApp error codes and any idempotency support; Meta review times.
