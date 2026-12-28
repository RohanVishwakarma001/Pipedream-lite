import { fileURLToPath } from 'node:url';
import { PGlite } from '@electric-sql/pglite';
import { eq } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/pglite';
import { migrate } from 'drizzle-orm/pglite/migrator';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import * as s from '../src/schema';

const client = new PGlite(); // in-memory Postgres
const db = drizzle(client, { schema: s });

beforeAll(async () => {
  await migrate(db, { migrationsFolder: fileURLToPath(new URL('../migrations', import.meta.url)) });
}, 60_000);
afterAll(() => client.close());

/** Drizzle wraps driver errors; the Postgres error code is on the cause. */
const pgError = (code: string) => expect.objectContaining({ cause: expect.objectContaining({ code }) });
const UNIQUE = '23505';
const FOREIGN_KEY = '23503';
const CHECK = '23514';

const one = <T>(rows: T[]): T => {
  expect(rows).toHaveLength(1);
  return rows[0]!;
};

let n = 0;
async function seedTenant() {
  const slug = `ws-${++n}`;
  const workspace = one(await db.insert(s.workspaces).values({ name: slug, slug }).returning());
  const workspaceId = workspace.id;
  const connection = one(await db.insert(s.connections)
    .values({ workspaceId, provider: 'whatsapp_cloud', name: 'WA', secretEnc: 'x' }).returning());
  const graph = { schemaVersion: 1 as const, nodes: [], edges: [] };
  const workflow = one(await db.insert(s.workflows).values({ workspaceId, name: 'wf', draftGraph: graph }).returning());
  const version = one(await db.insert(s.workflowVersions).values({ workflowId: workflow.id, version: 1, graph }).returning());
  await db.update(s.workflows).set({ activeVersionId: version.id }).where(eq(s.workflows.id, workflow.id));
  const endpoint = one(await db.insert(s.webhookEndpoints)
    .values({ workspaceId, workflowId: workflow.id, key: `key-${n}`, nodeType: 'stripe.payment' }).returning());
  return { workspaceId, connection, workflow, version, endpoint };
}

type Tenant = Awaited<ReturnType<typeof seedTenant>>;
const addStep = (t: Tenant, connectionId: string | null, nodeId = 'n1') =>
  db.insert(s.workflowSteps).values({
    workspaceId: t.workspaceId, versionId: t.version.id, nodeId, stepKey: nodeId,
    nodeType: 'whatsapp.send_template', connectionId,
  });
const addEvent = (t: Tenant, dedupeKey: string) =>
  db.insert(s.triggerEvents).values({ workspaceId: t.workspaceId, endpointId: t.endpoint.id, dedupeKey });

describe('billing', () => {
  const add = (slug: string, billingProvider: string | null, billingSubscriptionId: string | null) =>
    db.insert(s.workspaces).values({ name: slug, slug, billingProvider, billingSubscriptionId });

  it('allows a subscription ID once for each provider, and never without one', async () => {
    await add('bill-1', 'stripe', 'sub_1');
    await add('bill-2', 'razorpay', 'sub_1');
    await expect(add('bill-3', 'stripe', 'sub_1')).rejects.toEqual(pgError(UNIQUE));
    await expect(add('bill-4', null, 'sub_2')).rejects.toEqual(pgError(CHECK));
  });
});

describe('webhook dedupe', () => {
  it('rejects the same event twice, and ON CONFLICT returns no row', async () => {
    const t = await seedTenant();
    await addEvent(t, 'evt_1');
    await expect(addEvent(t, 'evt_1')).rejects.toEqual(pgError(UNIQUE));
    expect(await addEvent(t, 'evt_1').onConflictDoNothing().returning()).toEqual([]);
  });

  it('keeps endpoints independent', async () => {
    const [a, b] = [await seedTenant(), await seedTenant()];
    await addEvent(a, 'evt_same');
    await expect(addEvent(b, 'evt_same')).resolves.toBeDefined();
  });
});

describe('tenant isolation', () => {
  it("rejects a step that uses another workspace's connection", async () => {
    const [a, b] = [await seedTenant(), await seedTenant()];
    await expect(addStep(a, b.connection.id)).rejects.toEqual(pgError(FOREIGN_KEY));
    await expect(addStep(a, a.connection.id)).resolves.toBeDefined();
    await expect(addStep(a, null, 'n2')).resolves.toBeDefined();
  });

  it("rejects a trigger that uses another workspace's connection", async () => {
    const [a, b] = [await seedTenant(), await seedTenant()];
    const attach = (connectionId: string) => db.update(s.webhookEndpoints)
      .set({ connectionId }).where(eq(s.webhookEndpoints.id, a.endpoint.id));
    await expect(attach(b.connection.id)).rejects.toEqual(pgError(FOREIGN_KEY));
    await expect(attach(a.connection.id)).resolves.toBeDefined();
  });

  it('refuses to delete a connection that a workflow uses', async () => {
    const t = await seedTenant();
    await addStep(t, t.connection.id);
    await expect(db.delete(s.connections).where(eq(s.connections.id, t.connection.id)))
      .rejects.toEqual(pgError(FOREIGN_KEY));
  });

  it('deletes a whole workspace, including connections in use, and leaves others alone', async () => {
    const [a, b] = [await seedTenant(), await seedTenant()];
    for (const t of [a, b]) {
      await addStep(t, t.connection.id);
      await db.update(s.webhookEndpoints).set({ connectionId: t.connection.id })
        .where(eq(s.webhookEndpoints.id, t.endpoint.id));
      await addEvent(t, 'evt');
      const run = one(await db.insert(s.executionRuns).values({
        workspaceId: t.workspaceId, workflowId: t.workflow.id, versionId: t.version.id,
        source: 'webhook', triggerData: {},
      }).returning());
      await db.insert(s.executionStepLogs).values({
        workspaceId: t.workspaceId, runId: run.id, nodeId: 'n1', stepKey: 'n1', nodeType: 'x.y',
      });
    }
    await db.delete(s.workspaces).where(eq(s.workspaces.id, a.workspaceId));
    for (const table of [s.connections, s.workflows, s.workflowSteps, s.triggerEvents, s.executionRuns, s.executionStepLogs]) {
      expect(await db.$count(table, eq(table.workspaceId, a.workspaceId))).toBe(0);
      expect(await db.$count(table, eq(table.workspaceId, b.workspaceId))).toBe(1);
    }
  });
});

describe('execution', () => {
  it('allows one log row per node per run', async () => {
    const t = await seedTenant();
    const run = one(await db.insert(s.executionRuns).values({
      workspaceId: t.workspaceId, workflowId: t.workflow.id, versionId: t.version.id, source: 'test', triggerData: {},
    }).returning());
    expect(run.status).toBe('queued');
    const row = { workspaceId: t.workspaceId, runId: run.id, nodeId: 'n1', stepKey: 'n1', nodeType: 'x.y' };
    await db.insert(s.executionStepLogs).values(row);
    await expect(db.insert(s.executionStepLogs).values(row)).rejects.toEqual(pgError(UNIQUE));
  });
});
