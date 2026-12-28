'use client';

import { memo } from 'react';
import { BaseEdge, getBezierPath, type EdgeProps } from 'reactflow';

/**
 * idle: nothing has run, so a faint packet only shows direction.
 * active: data is moving into the target now. done: it ran. quiet: this branch wasn't taken (yet).
 */
export type PacketState = 'idle' | 'active' | 'done' | 'quiet';

const STROKE: Partial<Record<PacketState, string>> = {
  active: 'rgba(16,185,129,0.45)',
  done: 'rgba(16,185,129,0.65)',
};

function PacketEdgeComponent({
  sourceX,
  sourceY,
  targetX,
  targetY,
  sourcePosition,
  targetPosition,
  markerEnd,
  style,
  data,
}: EdgeProps<{ state?: PacketState }>) {
  const [path] = getBezierPath({
    sourceX,
    sourceY,
    targetX,
    targetY,
    sourcePosition,
    targetPosition,
  });
  const state = data?.state ?? 'idle';

  return (
    <>
      <BaseEdge
        path={path}
        markerEnd={markerEnd}
        interactionWidth={24}
        style={{ ...style, stroke: STROKE[state] ?? style?.stroke }}
      />
      {state === 'idle' && (
        <path d={path} pathLength={1} className="packet packet-core edge-packet-idle" />
      )}
      {state === 'active' && (
        <>
          <path d={path} pathLength={1} className="packet packet-glow edge-packet" />
          <path d={path} pathLength={1} className="packet packet-core edge-packet" />
        </>
      )}
    </>
  );
}

export const PacketEdge = memo(PacketEdgeComponent);

// Module scope: React Flow remounts every edge if this object changes identity.
export const edgeTypes = { packet: PacketEdge };
