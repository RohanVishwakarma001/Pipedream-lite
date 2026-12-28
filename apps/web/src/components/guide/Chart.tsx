'use client';

import { useEffect, useId, useMemo, useRef, useState } from 'react';
import dagre from '@dagrejs/dagre';
import { Maximize2, Minus, Plus } from 'lucide-react';
import { cn } from '@/lib/utils';
import { Button, CopyButton } from '@/components/motion-primitives';

export type Shape = 'box' | 'pill' | 'decision' | 'store' | 'dashed';

export interface ChartNode {
  id: string;
  label: string;
  /** A second, quieter line. */
  sub?: string;
  shape: Shape;
  /** Where to start reading. */
  strong?: boolean;
  mono?: boolean;
}
export interface ChartEdge {
  from: string;
  to: string;
  label?: string;
  /** 1 is a normal line. */
  weight?: number;
}

const NODE_WIDTH = 188;
const PADDING = 24;

const heightOf = (n: ChartNode) => {
  const perLine = n.shape === 'decision' ? 18 : n.mono ? 21 : 24;
  const lines = Math.min(3, Math.max(1, Math.ceil(n.label.length / perLine)));
  return 24 + lines * 18 + (n.sub ? 16 : 0) + (n.shape === 'store' || n.shape === 'decision' ? 14 : 0);
};

function layout(nodes: ChartNode[], edges: ChartEdge[], direction: 'TB' | 'LR') {
  const g = new dagre.graphlib.Graph();
  g.setGraph({ rankdir: direction, nodesep: 28, ranksep: direction === 'LR' ? 72 : 48, marginx: PADDING, marginy: PADDING });
  g.setDefaultEdgeLabel(() => ({}));
  for (const n of nodes) g.setNode(n.id, { width: NODE_WIDTH, height: heightOf(n) });
  for (const e of edges) {
    const text = e.label ? { width: Math.min(150, e.label.length * 6.2 + 12), height: 20, labelpos: 'c' } : {};
    g.setEdge(e.from, e.to, text);
  }
  dagre.layout(g);
  const size = g.graph() as { width?: number; height?: number };
  return {
    width: size.width ?? 0,
    height: size.height ?? 0,
    boxes: new Map(nodes.map((n) => [n.id, g.node(n.id) as { x: number; y: number; width: number; height: number }])),
    lines: edges.map((e) => g.edge(e.from, e.to) as { points: Array<{ x: number; y: number }>; x?: number; y?: number }),
  };
}

/** A smooth line through the layout's bend points. */
function curve(points: Array<{ x: number; y: number }>) {
  const [first, ...rest] = points;
  let d = `M${first.x},${first.y}`;
  for (let i = 0; i < rest.length - 1; i++) {
    d += ` Q${rest[i].x},${rest[i].y} ${(rest[i].x + rest[i + 1].x) / 2},${(rest[i].y + rest[i + 1].y) / 2}`;
  }
  const last = rest[rest.length - 1];
  return `${d} L${last.x},${last.y}`;
}

function outline(shape: Shape, w: number, h: number) {
  if (shape === 'decision') return `M16,0 H${w - 16} L${w},${h / 2} L${w - 16},${h} H16 L0,${h / 2} Z`;
  if (shape === 'store') {
    return `M0,8 A${w / 2},8 0 0 1 ${w},8 V${h - 8} A${w / 2},8 0 0 1 0,${h - 8} Z M0,8 A${w / 2},8 0 0 0 ${w},8`;
  }
  const r = shape === 'pill' ? h / 2 : 8;
  return `M${r},0 H${w - r} A${r},${r} 0 0 1 ${w},${r} V${h - r} A${r},${r} 0 0 1 ${w - r},${h} H${r} A${r},${r} 0 0 1 0,${h - r} V${r} A${r},${r} 0 0 1 ${r},0 Z`;
}

/** The chart as Mermaid, which GitHub draws inside Markdown. */
function toMermaid(nodes: ChartNode[], edges: ChartEdge[], direction: string) {
  const text = (s: string) => `"${s.replace(/[&<>"#]/g, (c) => `#${c.charCodeAt(0)};`)}"`;
  const wrap: Record<Shape, [string, string]> = {
    box: ['[', ']'], pill: ['([', '])'], decision: ['{', '}'], store: ['[(', ')]'], dashed: ['[[', ']]'],
  };
  const ids = new Map(nodes.map((n, i) => [n.id, `n${i}`]));
  return [
    `flowchart ${direction}`,
    ...nodes.map((n) => `  ${ids.get(n.id)}${wrap[n.shape][0]}${text(n.label)}${wrap[n.shape][1]}`),
    ...edges.map((e) => `  ${ids.get(e.from)} -->${e.label ? `|${text(e.label)}|` : ''} ${ids.get(e.to)}`),
  ].join('\n');
}

export function Chart({
  label,
  nodes,
  edges,
  direction,
  selected,
  onSelect,
  legend,
}: {
  label: string;
  nodes: ChartNode[];
  edges: ChartEdge[];
  direction: 'TB' | 'LR';
  selected: string | null;
  onSelect: (id: string | null) => void;
  legend: Array<[Shape, string]>;
}) {
  const marker = useId().replace(/:/g, '');
  const frame = useRef<HTMLElement>(null);
  const view = useRef<HTMLDivElement>(null);
  const [zoom, setZoom] = useState<number | null>(null);
  const [fit, setFit] = useState(1);
  const chart = useMemo(() => layout(nodes, edges, direction), [nodes, edges, direction]);
  const scale = zoom ?? fit;

  // Shrinks to the space there is, but never so far that the text can't be read.
  useEffect(() => {
    const el = view.current;
    if (!el) return;
    const observer = new ResizeObserver(() => setFit(Math.min(1, Math.max(0.7, el.clientWidth / chart.width))));
    observer.observe(el);
    return () => observer.disconnect();
  }, [chart.width]);

  // When the chart is wider than its frame, open it on the box to start from.
  const start = nodes.find((n) => n.strong)?.id;
  useEffect(() => {
    const el = view.current;
    const box = start === undefined ? undefined : chart.boxes.get(start);
    if (!el || !box) return;
    el.scrollTo(box.x * fit - el.clientWidth / 2, box.y * fit - el.clientHeight / 2);
  }, [chart, fit, start]);

  // Drag to pan with a mouse. Touch already scrolls.
  const drag = useRef<{ x: number; y: number; left: number; top: number } | null>(null);
  const onPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.pointerType !== 'mouse' || e.button !== 0 || (e.target as Element).closest('button')) return;
    const el = e.currentTarget;
    drag.current = { x: e.clientX, y: e.clientY, left: el.scrollLeft, top: el.scrollTop };
    el.setPointerCapture(e.pointerId);
  };
  const onPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!drag.current) return;
    e.currentTarget.scrollLeft = drag.current.left - (e.clientX - drag.current.x);
    e.currentTarget.scrollTop = drag.current.top - (e.clientY - drag.current.y);
  };
  const endDrag = () => {
    drag.current = null;
  };

  const step = (by: number) => setZoom(Math.min(1.6, Math.max(0.4, Math.round((scale + by) * 10) / 10)));
  const near = new Set(selected ? edges.flatMap((e) => (e.from === selected ? [e.to] : e.to === selected ? [e.from] : [])) : []);
  const isDim = (id: string) => selected !== null && id !== selected && !near.has(id);

  return (
    <figure ref={frame} aria-label={label} className="panel flex flex-col overflow-hidden bg-canvas">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-1 border-b border-line py-1.5 pl-4 pr-2">
        <ul className="flex flex-1 flex-wrap gap-x-4 gap-y-1 text-xs text-muted">
          {legend.map(([shape, text]) => (
            <li key={text} className="flex items-center gap-1.5">
              <svg aria-hidden width="19" height="13" viewBox="-1 -1 58 38" className="flex-shrink-0">
                <path
                  d={outline(shape, 56, 36)}
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="3.5"
                  strokeDasharray={shape === 'dashed' ? '9 6' : undefined}
                />
              </svg>
              {text}
            </li>
          ))}
        </ul>
        <div className="flex items-center">
          <Button variant="ghost" size="icon" className="h-7 w-7" aria-label="Zoom out" onClick={() => step(-0.1)}>
            <Minus className="h-3.5 w-3.5" />
          </Button>
          <button
            type="button"
            onClick={() => setZoom(null)}
            aria-label={`Zoom is ${Math.round(scale * 100)}%. Reset`}
            className="data w-11 rounded text-center text-xs text-muted hover:text-fg"
          >
            {Math.round(scale * 100)}%
          </button>
          <Button variant="ghost" size="icon" className="h-7 w-7" aria-label="Zoom in" onClick={() => step(0.1)}>
            <Plus className="h-3.5 w-3.5" />
          </Button>
          <CopyButton text={toMermaid(nodes, edges, direction)} label="Copy as Mermaid" />
          <Button
            variant="ghost"
            size="icon"
            className="h-7 w-7"
            aria-label="Full screen"
            title="Full screen"
            onClick={() => {
              if (document.fullscreenElement) void document.exitFullscreen();
              else void frame.current?.requestFullscreen?.().catch(() => {});
            }}
          >
            <Maximize2 className="h-3.5 w-3.5" />
          </Button>
        </div>
      </div>

      <div
        ref={view}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={endDrag}
        onPointerCancel={endDrag}
        className="max-h-[640px] flex-1 cursor-grab overflow-auto active:cursor-grabbing [:fullscreen_&]:max-h-none"
      >
        <div className="relative mx-auto" style={{ width: chart.width * scale, height: chart.height * scale }}>
          <div
            className="absolute left-0 top-0 origin-top-left"
            style={{ width: chart.width, height: chart.height, transform: `scale(${scale})` }}
          >
            <svg aria-hidden width={chart.width} height={chart.height} className="absolute inset-0">
              <defs>
                <marker id={marker} viewBox="0 0 8 8" refX="7" refY="4" markerWidth="7" markerHeight="7" markerUnits="userSpaceOnUse" orient="auto">
                  <path d="M0,0.5 L7.5,4 L0,7.5 Z" fill="#A1A1AA" />
                </marker>
              </defs>
              {edges.map((e, i) => {
                const on = selected === e.from || selected === e.to;
                return (
                  <path
                    key={i}
                    d={curve(chart.lines[i].points)}
                    fill="none"
                    stroke={on ? '#FAFAFA' : '#71717A'}
                    strokeWidth={e.weight ?? 1.25}
                    opacity={selected && !on ? 0.2 : 1}
                    markerEnd={`url(#${marker})`}
                  />
                );
              })}
              {nodes.map((n) => {
                const b = chart.boxes.get(n.id)!;
                return (
                  <path
                    key={n.id}
                    transform={`translate(${b.x - b.width / 2},${b.y - b.height / 2})`}
                    d={outline(n.shape, b.width, b.height)}
                    fill={n.strong ? '#27272A' : '#111113'}
                    stroke={selected === n.id ? '#FAFAFA' : n.strong ? '#A1A1AA' : '#3F3F46'}
                    strokeWidth={selected === n.id ? 2 : 1.25}
                    strokeDasharray={n.shape === 'dashed' ? '5 4' : undefined}
                    opacity={isDim(n.id) ? 0.35 : 1}
                  />
                );
              })}
            </svg>
            {edges.map((e, i) => {
              const { x, y } = chart.lines[i];
              if (!e.label || x === undefined || y === undefined) return null;
              return (
                <span
                  key={i}
                  title={e.label}
                  style={{ left: x, top: y }}
                  className={cn(
                    'absolute max-w-[150px] -translate-x-1/2 -translate-y-1/2 truncate rounded bg-canvas px-1.5 text-2xs text-muted',
                    selected && selected !== e.from && selected !== e.to && 'opacity-20'
                  )}
                >
                  {e.label}
                </span>
              );
            })}
            {nodes.map((n) => {
              const b = chart.boxes.get(n.id)!;
              return (
                <button
                  key={n.id}
                  type="button"
                  aria-pressed={selected === n.id}
                  title={n.label}
                  onClick={() => onSelect(selected === n.id ? null : n.id)}
                  style={{ left: b.x - b.width / 2, top: b.y - b.height / 2, width: b.width, height: b.height }}
                  className={cn(
                    'absolute flex flex-col items-center justify-center rounded-lg px-3 text-center',
                    n.shape === 'decision' && 'px-6',
                    n.shape === 'store' && 'pt-3',
                    isDim(n.id) && 'opacity-40'
                  )}
                >
                  <span className={cn('line-clamp-3 text-sm leading-[18px] text-fg', n.mono ? 'break-all font-mono text-xs leading-[18px]' : 'font-medium')}>
                    {n.label}
                  </span>
                  {n.sub && <span className="text-2xs text-faint">{n.sub}</span>}
                </button>
              );
            })}
          </div>
        </div>
      </div>
    </figure>
  );
}
