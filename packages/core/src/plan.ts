import { topologicalSort, type Graph } from './graph';

export type StepStatus = 'queued' | 'running' | 'waiting' | 'succeeded' | 'failed' | 'skipped' | 'needs_review';

export interface StepState {
  status: StepStatus;
  /** Set by branching steps; only edges whose sourceHandle matches stay active. */
  branch: string | null;
}

const TERMINAL: ReadonlySet<StepStatus> = new Set(['succeeded', 'failed', 'skipped', 'needs_review']);
export const isTerminal = (status: StepStatus): boolean => TERMINAL.has(status);

/**
 * Decides what happens next in a run. Pure: the engine persists the answer.
 * A node with several parents waits for all of them, then runs if at least one path is active.
 */
export function planNext(graph: Graph, steps: ReadonlyMap<string, StepState>): { ready: string[]; skipped: string[] } {
  const nodes = new Map(graph.nodes.map((n) => [n.id, n]));
  const state = new Map(steps);
  const ready: string[] = [];
  const skipped: string[] = [];

  for (const id of topologicalSort([...nodes.keys()], graph.edges)) {
    if (state.has(id)) continue;
    const incoming = graph.edges.filter((e) => e.target === id && nodes.has(e.source));
    const parentsDone = incoming.every((e) => {
      const parent = state.get(e.source);
      return parent !== undefined && isTerminal(parent.status);
    });
    if (incoming.length === 0 || !parentsDone) continue;

    const active = incoming.some((e) => {
      const parent = state.get(e.source)!;
      const passed = parent.status === 'succeeded'
        || (parent.status === 'failed' && nodes.get(e.source)!.onError === 'continue');
      return passed && (parent.branch === null || parent.branch === e.sourceHandle);
    });

    if (active) {
      ready.push(id);
    } else {
      skipped.push(id);
      state.set(id, { status: 'skipped', branch: null }); // cascades to descendants in this same pass
    }
  }
  return { ready, skipped };
}
