'use client';

import {
  useCallback,
  useRef,
  useState,
  useEffect,
  useMemo,
} from 'react';
import ReactFlow, {
  Background,
  Controls,
  MiniMap,
  addEdge,
  useNodesState,
  useEdgesState,
  type Connection,
  type Edge,
  type EdgeChange,
  type Node,
  type NodeChange,
  MarkerType,
  BackgroundVariant,
} from 'reactflow';
import 'reactflow/dist/style.css';
const uuidv4 = () => crypto.randomUUID();
import { nodeTypes } from './nodes';
import { NodePalette, NODE_DEFINITIONS } from './NodePalette';
import { NodeConfigPanel } from './NodeConfigPanel';
import type { PipelineNode, PipelineEdge } from '@/types';
import { cn } from '@/lib/utils';
import { Plus, X } from 'lucide-react';
import { Button } from '@/components/motion-primitives';
import { edgeTypes, type PacketState } from './PacketEdge';

interface NodeLive {
  status: string;
  data?: unknown;
  durationMs?: number;
}

const EDGE_STYLE = {
  type: 'packet',
  animated: false,
  markerEnd: { type: MarkerType.ArrowClosed, color: '#52525B', width: 16, height: 16 },
  style: { stroke: '#3F3F46', strokeWidth: 1.5 },
};

function packetState(edge: Edge, live?: Record<string, NodeLive>): PacketState {
  const source = live?.[edge.source]?.status;
  const target = live?.[edge.target]?.status;
  if (!source) return 'idle';
  if (target === 'RUNNING') return 'active';
  if (target === 'SUCCESS' || target === 'FAILED') return 'done';
  return 'quiet';
}

interface Props {
  initialNodes: PipelineNode[];
  initialEdges: PipelineEdge[];
  liveStatuses?: Record<string, NodeLive>;
  onChange?: (nodes: PipelineNode[], edges: PipelineEdge[]) => void;
  readOnly?: boolean;
}

function toFlowNode(n: PipelineNode, exec?: NodeLive): Node {
  return {
    id: n.id,
    type: n.type,
    position: n.position,
    data: {
      label: n.name,
      config: n.config,
      execStatus: exec?.status,
      exec,
    },
    draggable: true,
    selectable: true,
  };
}

function toFlowEdge(e: PipelineEdge): Edge {
  return {
    id: e.id,
    source: e.source,
    target: e.target,
    sourceHandle: e.sourceHandle ?? undefined,
    targetHandle: e.targetHandle ?? undefined,
    label: e.label,
    ...EDGE_STYLE,
  };
}

function fromFlowNode(n: Node): PipelineNode {
  return {
    id: n.id,
    type: n.type as PipelineNode['type'],
    name: n.data.label,
    config: n.data.config || {},
    position: n.position,
  };
}

function fromFlowEdge(e: Edge): PipelineEdge {
  return {
    id: e.id,
    source: e.source,
    target: e.target,
    sourceHandle: e.sourceHandle ?? null,
    targetHandle: e.targetHandle ?? null,
    label: typeof e.label === 'string' ? e.label : undefined,
  };
}

export function PipelineCanvas({
  initialNodes,
  initialEdges,
  liveStatuses,
  onChange,
  readOnly = false,
}: Props) {
  const reactFlowWrapper = useRef<HTMLDivElement>(null);
  const [reactFlowInstance, setReactFlowInstance] = useState<any>(null);
  const [selectedNodeId, setSelectedNodeId] = useState<string | null>(null);
  const [pipelineNodes, setPipelineNodes] = useState<PipelineNode[]>(initialNodes);

  const flowNodes = useMemo(
    () =>
      pipelineNodes.map((n) =>
        toFlowNode(n, liveStatuses?.[n.id])
      ),
    [pipelineNodes, liveStatuses]
  );
  const flowEdges = useMemo(
    () => (initialEdges || []).map(toFlowEdge),
    [initialEdges]
  );

  const [nodes, setNodes, onNodesChange] = useNodesState(flowNodes);
  const [edges, setEdges, onEdgesChange] = useEdgesState(flowEdges);

  // Packets follow the run. Derived here, so it never reaches the saved edges.
  const packetEdges = useMemo(
    () => edges.map((e) => ({ ...e, data: { state: packetState(e, liveStatuses) } })),
    [edges, liveStatuses]
  );

  // Below `md` the step library is a sheet over the canvas.
  const [libraryOpen, setLibraryOpen] = useState(false);

  // When a side panel opens or closes, keep whatever was centred in view centred.
  useEffect(() => {
    const el = reactFlowWrapper.current;
    if (!el || !reactFlowInstance) return;
    let { width, height } = el.getBoundingClientRect();
    const observer = new ResizeObserver(([entry]) => {
      const next = entry.contentRect;
      const { x, y, zoom } = reactFlowInstance.getViewport();
      reactFlowInstance.setViewport({
        x: x + (next.width - width) / 2,
        y: y + (next.height - height) / 2,
        zoom,
      });
      ({ width, height } = next);
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, [reactFlowInstance]);

  // Sync live statuses to nodes
  useEffect(() => {
    if (!liveStatuses) return;
    setNodes((nds) =>
      nds.map((n) => ({
        ...n,
        data: {
          ...n.data,
          execStatus: liveStatuses[n.id]?.status,
          exec: liveStatuses[n.id],
        },
      }))
    );
  }, [liveStatuses, setNodes]);

  // Reset when initialNodes/edges change (e.g. loading a different version)
  useEffect(() => {
    // Merge into the existing nodes, so an edit doesn't drop the selection or measured size.
    setNodes((prev) => {
      const byId = new Map(prev.map((n) => [n.id, n]));
      return initialNodes.map((n) => ({
        ...byId.get(n.id),
        ...toFlowNode(n, liveStatuses?.[n.id]),
      }));
    });
    setPipelineNodes(initialNodes);
  }, [initialNodes]);

  useEffect(() => {
    setEdges((initialEdges || []).map(toFlowEdge));
  }, [initialEdges]);

  const notifyChange = useCallback(
    (ns: Node[], es: Edge[]) => {
      if (!onChange) return;
      onChange(ns.map(fromFlowNode), es.map(fromFlowEdge));
    },
    [onChange]
  );

  // Moves and keyboard deletes happen inside React Flow. Flag them here, then report
  // them once nodes and edges have both settled.
  const canvasEdited = useRef(false);

  const handleNodesChange = useCallback(
    (changes: NodeChange[]) => {
      if (changes.some((c) => c.type === 'remove' || (c.type === 'position' && !c.dragging))) {
        canvasEdited.current = true;
      }
      onNodesChange(changes);
    },
    [onNodesChange]
  );

  const handleEdgesChange = useCallback(
    (changes: EdgeChange[]) => {
      if (changes.some((c) => c.type === 'remove')) canvasEdited.current = true;
      onEdgesChange(changes);
    },
    [onEdgesChange]
  );

  useEffect(() => {
    if (!canvasEdited.current) return;
    canvasEdited.current = false;
    // A plain click also ends a "drag", so check that something really changed.
    const saved = new Map(initialNodes.map((n) => [n.id, n.position]));
    const unchanged =
      nodes.length === initialNodes.length &&
      edges.length === initialEdges.length &&
      nodes.every((n) => {
        const p = saved.get(n.id);
        return p && p.x === n.position.x && p.y === n.position.y;
      });
    if (!unchanged) notifyChange(nodes, edges);
  }, [nodes, edges, initialNodes, initialEdges, notifyChange]);

  const onConnect = useCallback(
    (params: Connection) => {
      const newEdge: Edge = {
        ...params,
        id: `edge-${uuidv4()}`,
        ...EDGE_STYLE,
      } as Edge;
      setEdges((eds) => {
        const next = addEdge(newEdge, eds);
        notifyChange(nodes, next);
        return next;
      });
    },
    [nodes, notifyChange, setEdges]
  );

  const onNodeClick = useCallback((_: React.MouseEvent, node: Node) => {
    setSelectedNodeId(node.id);
  }, []);

  const onPaneClick = useCallback(() => {
    setSelectedNodeId(null);
  }, []);

  const onDrop = useCallback(
    (e: React.DragEvent) => {
      e.preventDefault();
      if (readOnly || !reactFlowInstance || !reactFlowWrapper.current) return;

      const nodeType = e.dataTransfer.getData('application/reactflow');
      if (!nodeType) return;

      const bounds = reactFlowWrapper.current.getBoundingClientRect();
      const position = reactFlowInstance.project({
        x: e.clientX - bounds.left,
        y: e.clientY - bounds.top,
      });

      const def = NODE_DEFINITIONS.find((d) => d.type === nodeType);
      if (!def) return;

      addNewNode(nodeType, def.label, { ...def.defaultConfig }, position);
    },
    [reactFlowInstance, readOnly]
  );

  const onDragOver = useCallback((e: React.DragEvent) => {
    e.preventDefault();
    e.dataTransfer.dropEffect = 'move';
  }, []);

  const addNewNode = useCallback(
    (
      type: string,
      label: string,
      config: Record<string, unknown>,
      position?: { x: number; y: number }
    ) => {
      if (readOnly) return;
      const id = `node-${uuidv4()}`;
      const pos = position || {
        x: 200 + nodes.length * 30,
        y: 200 + nodes.length * 30,
      };

      const pipelineNode: PipelineNode = {
        id,
        type: type as PipelineNode['type'],
        name: label,
        config,
        position: pos,
      };

      const flowNode = toFlowNode(pipelineNode);
      setPipelineNodes((prev) => {
        const next = [...prev, pipelineNode];
        setNodes((nds) => {
          const nextNds = [...nds, flowNode];
          notifyChange(nextNds, edges);
          return nextNds;
        });
        return next;
      });
    },
    [nodes, edges, readOnly, notifyChange, setNodes]
  );

  const onNodeUpdate = useCallback(
    (nodeId: string, updates: Partial<PipelineNode>) => {
      setPipelineNodes((prev) =>
        prev.map((n) => (n.id === nodeId ? { ...n, ...updates } : n))
      );
      setNodes((nds) => {
        const next = nds.map((n) => {
          if (n.id !== nodeId) return n;
          return {
            ...n,
            data: {
              ...n.data,
              label: updates.name ?? n.data.label,
              config: updates.config ?? n.data.config,
            },
          };
        });
        notifyChange(next, edges);
        return next;
      });
    },
    [edges, notifyChange, setNodes]
  );

  const onNodeDelete = useCallback(
    (nodeId: string) => {
      setPipelineNodes((prev) => prev.filter((n) => n.id !== nodeId));
      setNodes((nds) => {
        const next = nds.filter((n) => n.id !== nodeId);
        setEdges((eds) => {
          const nextEdges = eds.filter(
            (e) => e.source !== nodeId && e.target !== nodeId
          );
          notifyChange(next, nextEdges);
          return nextEdges;
        });
        return next;
      });
    },
    [notifyChange, setNodes, setEdges]
  );

  const onNodesDelete = useCallback(
    (deleted: Node[]) => {
      for (const n of deleted) {
        setPipelineNodes((prev) => prev.filter((p) => p.id !== n.id));
      }
    },
    []
  );

  const selectedNode = selectedNodeId
    ? pipelineNodes.find((n) => n.id === selectedNodeId) ?? null
    : null;

  const addTrigger = () => {
    const def = NODE_DEFINITIONS[0];
    addNewNode(def.type, def.label, { ...def.defaultConfig });
  };

  return (
    <div className="relative flex h-full w-full min-w-0 overflow-hidden">
      {/* Step library */}
      {!readOnly && (
        <div
          className={cn(
            'absolute inset-y-0 left-0 z-20 w-60 flex-shrink-0 md:relative md:block',
            !libraryOpen && 'hidden'
          )}
        >
          <NodePalette
            onAddNode={(...args) => {
              addNewNode(...args);
              setLibraryOpen(false);
            }}
          />
        </div>
      )}

      {/* Canvas */}
      <div ref={reactFlowWrapper} className="relative min-w-0 flex-1">
        <ReactFlow
          nodes={nodes}
          edges={packetEdges}
          nodeTypes={nodeTypes}
          edgeTypes={edgeTypes}
          onNodesChange={!readOnly ? handleNodesChange : undefined}
          onEdgesChange={!readOnly ? handleEdgesChange : undefined}
          onConnect={!readOnly ? onConnect : undefined}
          onNodeClick={onNodeClick}
          onPaneClick={onPaneClick}
          onDrop={!readOnly ? onDrop : undefined}
          onDragOver={!readOnly ? onDragOver : undefined}
          onInit={setReactFlowInstance}
          onNodesDelete={!readOnly ? onNodesDelete : undefined}
          fitView
          fitViewOptions={{ padding: 0.2, maxZoom: 1.1 }}
          deleteKeyCode={['Backspace', 'Delete']}
          className="bg-canvas"
          proOptions={{ hideAttribution: true }}
        >
          <Background
            variant={BackgroundVariant.Dots}
            gap={24}
            size={1.25}
            color="rgba(255,255,255,0.11)"
          />
          <Controls showInteractive={false} />
          <MiniMap
            className="!hidden xl:!block"
            style={{ width: 148, height: 96 }}
            nodeBorderRadius={12}
            nodeColor={(n) => {
              const status = n.data?.execStatus;
              if (status === 'SUCCESS' || status === 'RUNNING') return '#10b981';
              if (status === 'FAILED') return '#ef4444';
              return '#3F3F46';
            }}
            maskColor="rgba(9,9,11,0.7)"
          />
        </ReactFlow>

        {!readOnly && (
          <Button
            onClick={() => setLibraryOpen((o) => !o)}
            aria-expanded={libraryOpen}
            className={cn('absolute top-3 z-20 md:hidden', libraryOpen ? 'left-[252px]' : 'left-3')}
          >
            {libraryOpen ? <X className="h-3.5 w-3.5" /> : <Plus className="h-3.5 w-3.5" />}
            {libraryOpen ? 'Close' : 'Add step'}
          </Button>
        )}

        {/* Empty state */}
        {nodes.length === 0 && (
          <div className="pointer-events-none absolute inset-0 flex items-center justify-center p-6">
            <div className="text-center">
              <h2 className="text-lg font-semibold">Start with a webhook</h2>
              <p className="mx-auto mt-1.5 max-w-[34ch] text-sm text-muted">
                It gives this pipeline a URL. Paste that into Razorpay, Shopify or your own app.
              </p>
              {!readOnly && (
                <Button
                  variant="primary"
                  size="md"
                  onClick={addTrigger}
                  className="pointer-events-auto mt-5"
                >
                  <Plus className="h-4 w-4" />
                  Add webhook trigger
                </Button>
              )}
            </div>
          </div>
        )}
      </div>

      {/* Step settings */}
      {!readOnly && (
        <NodeConfigPanel
          node={selectedNode}
          onClose={() => setSelectedNodeId(null)}
          onUpdate={onNodeUpdate}
          onDelete={onNodeDelete}
        />
      )}
    </div>
  );
}
