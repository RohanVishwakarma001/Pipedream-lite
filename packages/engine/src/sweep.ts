import { AmbiguousError } from '@app/core';
import { schema } from '@app/db';
import { retrySafetyOf, type RetrySafety } from '@app/integrations';
import { and, asc, eq, exists, inArray, lt, notExists, sql } from 'drizzle-orm';
import type { EngineDeps } from './deps';
import { ago, now } from './sql';
import { settle, type Step } from './step';

const { executionRuns: runs, executionStepLogs: stepLogs } = schema;
const BATCH = 500;

export interface SweepResult { runs: number; steps: number; abandoned: number }

/**
 * Finds work that Postgres says is due but nobody is doing, and gets it moving again.
 * This is what makes a crashed worker or an emptied queue harmless. Several may run at once.
 */
export async function sweep(deps: EngineDeps): Promise<SweepResult> {
  const { db, queue, log, timings } = deps;
  const openSteps = db.select({ one: sql`1` }).from(stepLogs)
    .where(and(eq(stepLogs.runId, runs.id), inArray(stepLogs.status, ['queued', 'running', 'waiting'])));
  const runIsRunning = db.select({ one: sql`1` }).from(runs)
    .where(and(eq(runs.id, stepLogs.runId), eq(runs.status, 'running')));

  const [notStarted, stalled, overdue, abandoned] = await Promise.all([
    db.select({ id: runs.id }).from(runs)
      .where(and(eq(runs.status, 'queued'), lt(runs.updatedAt, ago(timings.overdueMs))))
      .orderBy(asc(runs.updatedAt)).limit(BATCH),
    db.select({ id: runs.id }).from(runs)
      .where(and(eq(runs.status, 'running'), lt(runs.updatedAt, ago(timings.stuckRunMs)), notExists(openSteps)))
      .orderBy(asc(runs.updatedAt)).limit(BATCH),
    db.select({ id: stepLogs.id, attempt: stepLogs.attempt }).from(stepLogs)
      .where(and(
        inArray(stepLogs.status, ['queued', 'waiting']),
        lt(stepLogs.nextAttemptAt, ago(timings.overdueMs)),
        exists(runIsRunning),
      ))
      .orderBy(asc(stepLogs.nextAttemptAt)).limit(BATCH),
    db.select().from(stepLogs)
      .where(and(eq(stepLogs.status, 'running'), lt(stepLogs.leaseUntil, now)))
      .orderBy(asc(stepLogs.leaseUntil)).limit(BATCH),
  ]);

  const lostRuns = [...notStarted, ...stalled];
  const results = await Promise.allSettled([
    ...lostRuns.map((r) => queue.advance(r.id)),
    ...overdue.map((s) => queue.step(s.id, s.attempt)),
  ]);
  for (const step of abandoned) {
    // One bad row must not stop the rest.
    results.push(...await Promise.allSettled([settle(deps, step, {
      kind: 'error',
      error: new AmbiguousError('The worker stopped before this step finished'),
      safety: safetyOfAbandoned(deps, step),
    })]));
  }

  const failures = results.filter((r) => r.status === 'rejected');
  if (failures.length > 0) log.error({ err: failures[0]!.reason, count: failures.length }, 'sweep could not recover some work');

  const result = { runs: lostRuns.length, steps: overdue.length, abandoned: abandoned.length };
  if (result.runs + result.steps + result.abandoned > 0) log.info(result, 'sweep recovered work');
  return result;
}

function safetyOfAbandoned({ registry }: EngineDeps, step: Step): RetrySafety {
  if (step.input === null) return 'safe'; // the action had not started
  const action = registry.getAction(step.nodeType);
  return action ? retrySafetyOf(action, step.input) : 'unsafe';
}
