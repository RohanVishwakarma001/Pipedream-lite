export interface GraphNode {
  /** Stable and never shown to the user. */
  id: string;
  /** Used in templates: {{steps.<key>.…}}. Unique per workflow; the trigger's key is "trigger". */
  key: string;
  /** Adapter type, for example "razorpay.payment". */
  type: string;
  name: string;
  /** Adapter config. String values may contain {{templates}}. */
  config: Record<string, unknown>;
  connectionId?: string;
  onError?: 'stop' | 'continue';
  position: { x: number; y: number };
}

export interface GraphEdge {
  id: string;
  source: string;
  target: string;
  /** Branch name when the source node branches, for example "true" or "false". */
  sourceHandle?: string | null;
}

export interface Graph {
  schemaVersion: 1;
  nodes: GraphNode[];
  edges: GraphEdge[];
}

type Link = Pick<GraphEdge, 'source' | 'target'>;

/**
 * Kahn's algorithm. Nodes on a cycle are left out, so a result shorter than `nodeIds` means a cycle.
 * Edges to unknown nodes are ignored.
 */
export function topologicalSort(nodeIds: readonly string[], edges: readonly Link[]): string[] {
  const targets = new Map<string, string[]>(nodeIds.map((id) => [id, []]));
  const inDegree = new Map<string, number>(nodeIds.map((id) => [id, 0]));
  for (const { source, target } of edges) {
    const out = targets.get(source);
    const degree = inDegree.get(target);
    if (!out || degree === undefined) continue;
    out.push(target);
    inDegree.set(target, degree + 1);
  }

  const sorted = nodeIds.filter((id) => inDegree.get(id) === 0);
  for (let i = 0; i < sorted.length; i++) {
    for (const target of targets.get(sorted[i]!)!) {
      const degree = inDegree.get(target)! - 1;
      inDegree.set(target, degree);
      if (degree === 0) sorted.push(target);
    }
  }
  return sorted;
}

export function hasCycle(nodeIds: readonly string[], edges: readonly Link[]): boolean {
  return topologicalSort(nodeIds, edges).length < new Set(nodeIds).size;
}
