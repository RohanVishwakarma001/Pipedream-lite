import { randomBytes } from 'node:crypto';
import type { Graph, GraphNode } from '@app/core';
import { createSecretBox, parseKeyRing } from '@app/crypto';
import { schema, type Db } from '@app/db';
import { eq } from 'drizzle-orm';
import type { EngineQueue, Logger } from '../src/index';

export const silent: Logger = { info: () => {}, warn: () => {}, error: () => {} };
export const secrets = createSecretBox(parseKeyRing(`k1:${randomBytes(32).toString('base64')}`, 'k1'));

type NodeSpec = Partial<Pick<GraphNode, 'type' | 'config' | 'onError' | 'connectionId'>>;

/** Builds a graph from "trigger>a a>b:true" plus settings per node. Node IDs double as step keys. */
export function buildGraph(spec: string, nodes: Record<string, NodeSpec> = {}): Graph {
  const edges = spec.split(' ').map((part, i) => {
    const [, source, target, handle] = /^(\w+)>(\w+)(?::(\w+))?$/.exec(part)!;
    return { id: `e${i}`, source: source!, target: target!, sourceHandle: handle ?? null };
  });
  return {
    schemaVersion: 1,
    edges,
    nodes: [...new Set(edges.flatMap((e) => [e.source, e.target]))].map((id) => ({
      id, key: id, name: id, position: { x: 0, y: 0 }, config: {},
      type: id === 'trigger' ? 'core.webhook' : 'test.ok', ...nodes[id],
    })),
  };
}

let count = 0;
export async function seedWorkflow(db: Db, graph: Graph, options: { secretEnc?: (endpointId: string) => string } = {}) {
  const name = `t${process.pid}-${++count}`;
  const [workspace] = await db.insert(schema.workspaces).values({ name, slug: name }).returning();
  const workspaceId = workspace!.id;
  const [workflow] = await db.insert(schema.workflows)
    .values({ workspaceId, name, status: 'active', draftGraph: graph }).returning();
  const [version] = await db.insert(schema.workflowVersions)
    .values({ workflowId: workflow!.id, version: 1, graph }).returning();
  await db.update(schema.workflows).set({ activeVersionId: version!.id }).where(eq(schema.workflows.id, workflow!.id));
  const [endpoint] = await db.insert(schema.webhookEndpoints)
    .values({ workspaceId, workflowId: workflow!.id, key: `key-${name}`, nodeType: 'core.webhook' }).returning();
  if (options.secretEnc) {
    await db.update(schema.webhookEndpoints).set({ secretEnc: options.secretEnc(endpoint!.id) })
      .where(eq(schema.webhookEndpoints.id, endpoint!.id));
  }
  return { workspaceId, workflowId: workflow!.id, versionId: version!.id, endpointId: endpoint!.id, key: endpoint!.key };
}

/** Follows the real queue's rules (a pending ID is unique, delivery can be lost) but delivers only when told to. */
export class ManualQueue implements EngineQueue {
  readonly pending = new Map<string, { runId: string } | { stepId: string; delayMs: number }>();
  down = false;

  async advance(runId: string) { this.add(`run_${runId}`, { runId }); }
  async step(stepId: string, attempt: number, delayMs = 0) { this.add(`step_${stepId}_${attempt + 1}`, { stepId, delayMs }); }

  private add(id: string, job: { runId: string } | { stepId: string; delayMs: number }) {
    if (this.down) throw new Error('queue is down');
    if (!this.pending.has(id)) this.pending.set(id, job);
  }

  take() {
    const jobs = [...this.pending.values()];
    this.pending.clear();
    return jobs;
  }
}
