import { createHmac } from 'node:crypto';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { endpointAad } from '@app/crypto';
import { schema } from '@app/db';
import { startTestDb } from '@app/db/testing';
import { buildGraph, ManualQueue, secrets, seedWorkflow, silent } from '@app/engine/testing';
import { registry } from '@app/integrations';
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { createHooksApp } from '../src/app';

let pg: Awaited<ReturnType<typeof startTestDb>>;
let server: Server;
let base: string;
const queue = new ManualQueue();
const graph = buildGraph('trigger>a');

beforeAll(async () => {
  pg = await startTestDb();
  server = createHooksApp({ db: pg.db, queue, registry, secrets, log: silent }).listen(0);
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/hooks/`;
}, 90_000);
afterAll(async () => { server?.close(); await pg?.stop(); }, 30_000);

const post = async (key: string, body: string, headers: Record<string, string> = {}) =>
  (await fetch(base + key, { method: 'POST', body, headers: { 'content-type': 'application/json', ...headers } })).status;
const runsOf = (workflowId: string) =>
  pg.db.select().from(schema.executionRuns).where(eq(schema.executionRuns.workflowId, workflowId));

it('saves one run per event, however many copies arrive at once', async () => {
  const w = await seedWorkflow(pg.db, graph);
  const statuses = await Promise.all(Array.from({ length: 20 }, () => post(w.key, '{"a":1}', { 'idempotency-key': 'k' })));
  expect(new Set(statuses)).toEqual(new Set([200]));
  const runs = await runsOf(w.workflowId);
  expect(runs).toHaveLength(1);
  expect(runs[0]!.triggerData).toEqual({ event: 'webhook', payload: { a: 1 } });
  expect(queue.take()).toEqual([{ runId: runs[0]!.id }]);
});

it('checks signatures against the exact bytes', async () => {
  const w = await seedWorkflow(pg.db, graph, { secretEnc: (id) => secrets.encrypt('shh', endpointAad(id)) });
  const body = '{ "a" : 1.0 }'; // would not survive parsing and re-encoding
  const signature = createHmac('sha256', 'shh').update(body).digest('hex');
  expect(await post(w.key, body, { 'x-signature': signature })).toBe(200);
  expect(await post(w.key, body.replace('1', '2'), { 'x-signature': signature })).toBe(401);
  expect(await post(w.key, body)).toBe(401);
  expect(await runsOf(w.workflowId)).toHaveLength(1);
});

it('accepts and ignores events while the workflow is paused', async () => {
  const w = await seedWorkflow(pg.db, graph);
  await pg.db.update(schema.workflows).set({ status: 'paused' }).where(eq(schema.workflows.id, w.workflowId));
  expect(await post(w.key, '{}')).toBe(200);
  expect(await runsOf(w.workflowId)).toHaveLength(0);
});

it('still accepts events when the queue is down', async () => {
  const w = await seedWorkflow(pg.db, graph);
  queue.down = true;
  expect(await post(w.key, '{}')).toBe(200);
  queue.down = false;
  expect(await runsOf(w.workflowId)).toMatchObject([{ status: 'queued' }]);
});

it('saves payloads containing characters Postgres rejects', async () => {
  const w = await seedWorkflow(pg.db, graph);
  expect(await post(w.key, '{"s":"a\\u0000b"}')).toBe(200);
  expect(await runsOf(w.workflowId)).toMatchObject([{ triggerData: { payload: { s: 'ab' } } }]);
});

it('rejects unknown URLs, broken JSON and huge bodies', async () => {
  const w = await seedWorkflow(pg.db, graph);
  expect(await post('nope', '{}')).toBe(404);
  expect(await post(w.key, '{bad')).toBe(400);
  expect(await post(w.key, `"${'x'.repeat(1_100_000)}"`)).toBe(413);
  expect(await runsOf(w.workflowId)).toHaveLength(0);
});
