import { isTerminal, planNext, type StepState } from '@app/core';
import { schema } from '@app/db';
import { eq } from 'drizzle-orm';
import type { EngineDeps } from './deps';
import { now } from './sql';

const { executionRuns: runs, executionStepLogs: stepLogs, workflowVersions } = schema;

/**
 * Works out what a run should do next and saves it. Safe to call at any time, any number of times:
 * the row lock means parallel branches that finish together cannot schedule a step twice.
 */
export async function advance({ db, queue, log }: EngineDeps, runId: string): Promise<void> {
  const readySteps = await db.transaction(async (tx) => {
    const [run] = await tx.select().from(runs).where(eq(runs.id, runId)).for('update');
    if (!run || (run.status !== 'queued' && run.status !== 'running')) return [];

    const finish = (status: 'succeeded' | 'failed' | 'needs_review', error: string | null = null) =>
      tx.update(runs).set({ status, error, finishedAt: now }).where(eq(runs.id, runId));

    const [version] = await tx.select({ graph: workflowVersions.graph })
      .from(workflowVersions).where(eq(workflowVersions.id, run.versionId));
    const { graph } = version!; // the foreign key guarantees it exists
    const nodes = new Map(graph.nodes.map((n) => [n.id, n]));

    const rows = await tx
      .select({ nodeId: stepLogs.nodeId, status: stepLogs.status, branch: stepLogs.branch, error: stepLogs.error })
      .from(stepLogs).where(eq(stepLogs.runId, runId));
    const steps = new Map<string, StepState>(rows.map((r) => [r.nodeId, r]));

    const rowFor = (nodeId: string) => {
      const node = nodes.get(nodeId)!;
      return { workspaceId: run.workspaceId, runId, nodeId, stepKey: node.key, nodeType: node.type };
    };

    if (rows.length === 0) { // first pass
      const trigger = graph.nodes.find((n) => n.key === 'trigger');
      if (!trigger) {
        await finish('failed', 'This workflow has no trigger');
        return [];
      }
      await tx.insert(stepLogs).values({
        ...rowFor(trigger.id), status: 'succeeded', output: run.triggerData, startedAt: now, finishedAt: now,
      });
      steps.set(trigger.id, { status: 'succeeded', branch: null });
    }

    const review = rows.find((r) => r.status === 'needs_review');
    const failure = rows.find((r) => r.status === 'failed' && nodes.get(r.nodeId)?.onError !== 'continue');

    // After a failure, steps already under way may finish but nothing new starts.
    const { ready, skipped } = review || failure ? { ready: [], skipped: [] } : planNext(graph, steps);

    if (skipped.length > 0) {
      await tx.insert(stepLogs).values(skipped.map((id) => ({ ...rowFor(id), status: 'skipped' as const, finishedAt: now })));
    }
    const queued = ready.length === 0 ? [] : await tx.insert(stepLogs)
      .values(ready.map((id) => ({ ...rowFor(id), nextAttemptAt: now })))
      .returning({ id: stepLogs.id, attempt: stepLogs.attempt });

    const stillOpen = queued.length > 0 || rows.some((r) => !isTerminal(r.status));
    if (stillOpen) await tx.update(runs).set({ status: 'running', updatedAt: now }).where(eq(runs.id, runId));
    else if (review) await finish('needs_review', review.error);
    else if (failure) await finish('failed', failure.error);
    else await finish('succeeded');

    return queued;
  });

  // Only after the commit: a worker must never receive a step it cannot see yet.
  const sent = await Promise.allSettled(readySteps.map((s) => queue.step(s.id, s.attempt)));
  const lost = sent.filter((r) => r.status === 'rejected').length;
  if (lost > 0) log.warn({ runId, lost }, 'could not enqueue steps; the sweeper will');
}
