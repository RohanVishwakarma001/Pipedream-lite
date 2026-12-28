import {
  AmbiguousError, AuthError, MAX_ATTEMPTS, PermanentError, resolveTemplates, StepError, toJsonbValue,
  type GraphNode, type Scope,
} from '@app/core';
import { connectionAad } from '@app/crypto';
import { schema } from '@app/db';
import { retrySafetyOf, type ActionNode, type RetrySafety } from '@app/integrations';
import { and, eq, exists, inArray, lte, sql } from 'drizzle-orm';
import { advance } from './advance';
import type { EngineDeps } from './deps';
import { fromNow, now } from './sql';

const { connections, executionRuns: runs, executionStepLogs: stepLogs, workflowVersions } = schema;

export type Step = typeof stepLogs.$inferSelect;

export type Outcome =
  | { kind: 'done'; output: unknown; branch: string | null }
  | { kind: 'wait'; until: Date }
  | { kind: 'error'; error: StepError; safety: RetrySafety; connectionId?: string | undefined };

const MAX_OUTPUT_BYTES = 256 * 1024;
const MAX_ERROR_CHARS = 2_000;
/** Queue timers can fire slightly early compared with the database clock. */
const EARLY_MS = 2_000;

/** Runs one step if it is due and nobody else has it. Extra or late deliveries do nothing. */
export async function processStep(deps: EngineDeps, stepId: string): Promise<void> {
  const step = await claim(deps, stepId);
  if (!step) return;
  // Database failures below are deliberately not caught: the lease runs out and the sweeper decides.
  const outcome = await execute(deps, step);
  await settle(deps, step, outcome);
}

/** The only way a step becomes 'running'. */
async function claim({ db, timings }: EngineDeps, stepId: string): Promise<Step | undefined> {
  const [step] = await db.update(stepLogs)
    .set({
      status: 'running',
      attempt: sql`${stepLogs.attempt} + 1`,
      startedAt: now,
      leaseUntil: fromNow(timings.leaseMs),
      input: null, // set again just before the action starts; the sweeper relies on this
    })
    .where(and(
      eq(stepLogs.id, stepId),
      inArray(stepLogs.status, ['queued', 'waiting']),
      lte(stepLogs.nextAttemptAt, fromNow(EARLY_MS)),
      exists(db.select({ one: sql`1` }).from(runs).where(and(eq(runs.id, stepLogs.runId), eq(runs.status, 'running')))),
    ))
    .returning();
  return step;
}

async function execute(deps: EngineDeps, step: Step): Promise<Outcome> {
  let prepared;
  try {
    prepared = await prepare(deps, step);
  } catch (error) {
    if (error instanceof StepError) return { kind: 'error', error, safety: 'safe' }; // nothing was sent
    throw error;
  }
  const { action, input, credentials, connectionId } = prepared;

  // Saved before the call. If the worker dies, an empty input proves nothing was sent.
  await deps.db.update(stepLogs)
    .set({ input: toJsonbValue(action.redactInput ? action.redactInput(input) : input) })
    .where(owned(step));

  const timeoutMs = Math.min(action.timeoutMs ?? 30_000, deps.timings.maxActionMs);
  const timeout = new AbortController();
  let timer: NodeJS.Timeout | undefined;
  try {
    const result = await Promise.race([
      action.run({
        input, credentials, idempotencyKey: step.id, queuedAt: step.createdAt,
        fetch: deps.fetch, signal: timeout.signal,
      }),
      // Also covers an adapter that ignores the signal.
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => {
          reject(new AmbiguousError(`No response within ${timeoutMs / 1000} s`));
          timeout.abort();
        }, timeoutMs);
      }),
    ]);
    return 'waitUntil' in result
      ? { kind: 'wait', until: result.waitUntil }
      : { kind: 'done', output: result.output, branch: result.branch ?? null };
  } catch (cause) {
    // An unexpected exception says nothing about whether the vendor acted.
    const error = cause instanceof StepError ? cause : new AmbiguousError(errorText(cause), { cause });
    return { kind: 'error', error, safety: retrySafetyOf(action, input), connectionId };
  } finally {
    clearTimeout(timer);
  }
}

async function prepare(deps: EngineDeps, step: Step) {
  const [version] = await deps.db.select({ graph: workflowVersions.graph })
    .from(runs).innerJoin(workflowVersions, eq(workflowVersions.id, runs.versionId))
    .where(eq(runs.id, step.runId));
  const node = version?.graph.nodes.find((n) => n.id === step.nodeId);
  if (!node) throw new PermanentError('This step is not in the workflow');
  const action = deps.registry.getAction(node.type);
  if (!action) throw new PermanentError(`Unknown step type "${node.type}"`);

  const scope = await loadScope(deps, step.runId);
  const config = resolveTemplates(node.config, scope, { missing: action.missingValues ?? 'error' });
  const parsed = action.input.safeParse(config);
  if (!parsed.success) {
    const problems = parsed.error.issues.map((i) => (i.path.length > 0 ? `${i.path.join('.')}: ${i.message}` : i.message));
    throw new PermanentError(`Invalid input. ${problems.join('; ')}`);
  }

  const credentials = action.connection ? await openConnection(deps, step.workspaceId, node, action.connection) : null;
  return { action, input: parsed.data, credentials, connectionId: action.connection ? node.connectionId : undefined };
}

/** Outputs of finished steps, by key. A failed step that the run continued past exposes its error. */
async function loadScope({ db }: EngineDeps, runId: string): Promise<Scope> {
  const rows = await db
    .select({ key: stepLogs.stepKey, status: stepLogs.status, output: stepLogs.output, error: stepLogs.error })
    .from(stepLogs)
    .where(and(eq(stepLogs.runId, runId), inArray(stepLogs.status, ['succeeded', 'failed'])));
  return { steps: Object.fromEntries(rows.map((r) => [r.key, r.status === 'failed' ? { error: r.error } : r.output])) };
}

async function openConnection(
  { db, secrets }: EngineDeps, workspaceId: string, node: GraphNode, provider: NonNullable<ActionNode['connection']>,
): Promise<unknown> {
  if (!node.connectionId) throw new PermanentError('No account is connected to this step');
  const [connection] = await db.select().from(connections).where(and(
    eq(connections.id, node.connectionId),
    eq(connections.workspaceId, workspaceId),
    eq(connections.provider, provider),
  ));
  if (!connection) throw new PermanentError('The connected account no longer exists');
  if (connection.status !== 'active') throw new PermanentError(`Reconnect "${connection.name}" and try again`);
  return JSON.parse(secrets.decrypt(connection.secretEnc, connectionAad(workspaceId, connection.id)));
}

/** Matches only while this exact attempt still owns the step, so a worker that lost its lease changes nothing. */
const owned = (step: Step) =>
  and(eq(stepLogs.id, step.id), eq(stepLogs.attempt, step.attempt), eq(stepLogs.status, 'running'));

/** Records the outcome, then schedules whatever follows. */
export async function settle(deps: EngineDeps, step: Step, outcome: Outcome): Promise<void> {
  const { db, queue, log } = deps;
  const release = { leaseUntil: null };

  if (outcome.kind === 'done') {
    const output = toJsonbValue(outcome.output);
    if (Buffer.byteLength(JSON.stringify(output)) > MAX_OUTPUT_BYTES) {
      const error = new PermanentError(`The step ran, but its output is over the ${MAX_OUTPUT_BYTES / 1024} KB limit`);
      return settle(deps, step, { kind: 'error', error, safety: 'unsafe' });
    }
    const saved = await db.update(stepLogs)
      .set({ ...release, status: 'succeeded', output, branch: outcome.branch, error: null, nextAttemptAt: null, finishedAt: now })
      .where(owned(step)).returning({ id: stepLogs.id });
    if (saved.length > 0) await advance(deps, step.runId);
    else log.warn({ stepId: step.id }, 'result discarded: this attempt lost its lease');
    return;
  }

  let delayMs: number | null = null;
  if (outcome.kind === 'wait') delayMs = Math.max(0, outcome.until.getTime() - Date.now());
  else if (canRetry(step, outcome)) {
    delayMs = deps.retryDelay(step.attempt, 'retryAfterMs' in outcome.error ? (outcome.error.retryAfterMs as number | undefined) : undefined);
  }

  const failure = outcome.kind === 'error' ? toJsonbValue(errorText(outcome.error)) as string : null;
  const note = failure === null ? {} : {
    error: failure,
    attemptErrors: sql`${stepLogs.attemptErrors} || ${JSON.stringify([
      { attempt: step.attempt, at: new Date().toISOString(), message: failure },
    ])}::jsonb`,
  };

  if (delayMs !== null) {
    const saved = await db.update(stepLogs)
      .set({ ...release, ...note, status: 'waiting', nextAttemptAt: fromNow(delayMs) })
      .where(owned(step)).returning({ id: stepLogs.id });
    if (saved.length === 0) return;
    await queue.step(step.id, step.attempt, delayMs)
      .catch((err: unknown) => log.warn({ err, stepId: step.id }, 'could not enqueue step; the sweeper will'));
    return;
  }

  if (outcome.kind !== 'error') return;
  const uncertain = outcome.error.kind === 'ambiguous' && outcome.safety === 'unsafe';
  const saved = await db.transaction(async (tx) => {
    const rows = await tx.update(stepLogs)
      .set({ ...release, ...note, status: uncertain ? 'needs_review' : 'failed', nextAttemptAt: null, finishedAt: now })
      .where(owned(step)).returning({ id: stepLogs.id });
    if (rows.length > 0 && outcome.error instanceof AuthError && outcome.connectionId) {
      await tx.update(connections).set({ status: 'broken', lastError: failure })
        .where(and(eq(connections.id, outcome.connectionId), eq(connections.workspaceId, step.workspaceId)));
    }
    return rows;
  });
  if (saved.length > 0) await advance(deps, step.runId);
}

function canRetry(step: Step, { error, safety }: Extract<Outcome, { kind: 'error' }>): boolean {
  if (step.attempt >= MAX_ATTEMPTS) return false;
  return error.kind === 'retryable' || (error.kind === 'ambiguous' && safety === 'safe');
}

const errorText = (error: unknown) =>
  (error instanceof Error ? error.message : String(error)).slice(0, MAX_ERROR_CHARS) || 'Unknown error';
