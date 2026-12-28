import { toJsonbValue } from '@app/core';
import { schema, type Db } from '@app/db';
import type { TriggerEvent } from '@app/integrations';

const { executionRuns, triggerEvents } = schema;

export interface IngestTarget {
  endpointId: string;
  workspaceId: string;
  workflowId: string;
  versionId: string;
}

/**
 * Saves an event and its run together. Returns the run ID, or null for a duplicate delivery.
 * Once this resolves the event cannot be lost, even if the queue is down.
 */
export function ingestEvent(db: Db, target: IngestTarget, event: TriggerEvent): Promise<string | null> {
  const { endpointId, workspaceId, workflowId, versionId } = target;
  return db.transaction(async (tx) => {
    const [saved] = await tx.insert(triggerEvents)
      .values({ workspaceId, endpointId, dedupeKey: event.dedupeKey })
      .onConflictDoNothing()
      .returning({ id: triggerEvents.id });
    if (!saved) return null;
    const [run] = await tx.insert(executionRuns)
      .values({
        workspaceId, workflowId, versionId, triggerEventId: saved.id,
        source: 'webhook', triggerData: toJsonbValue(event.output),
      })
      .returning({ id: executionRuns.id });
    return run!.id;
  });
}
