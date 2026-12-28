'use client';

import { memo } from 'react';
import { Handle, Position } from 'reactflow';
import { cn } from '@/lib/utils';
import { NODE_META } from '@/lib/node-meta';
import { NodeGlyph } from '@/components/ui/Monogram';
import { StatusBadge } from '@/components/ui/StatusBadge';

export type ExecStatus = 'RUNNING' | 'SUCCESS' | 'FAILED' | 'SKIPPED' | 'PENDING';

export interface NodeData {
  label: string;
  config: Record<string, unknown>;
  execStatus?: ExecStatus;
  exec?: { status: string; data?: unknown; durationMs?: number };
}

const statusBorder: Record<string, string> = {
  RUNNING: 'border-live',
  SUCCESS: 'border-live/45',
  FAILED: 'border-failed/70',
  SKIPPED: 'border-dashed border-line-strong opacity-60',
};

const HTTP_TEXT: Record<number, string> = {
  200: 'OK',
  201: 'Created',
  202: 'Accepted',
  204: 'No Content',
  400: 'Bad Request',
  401: 'Unauthorized',
  403: 'Forbidden',
  404: 'Not Found',
  422: 'Unprocessable',
  429: 'Too Many Requests',
  500: 'Server Error',
  502: 'Bad Gateway',
  503: 'Unavailable',
};

/** The vendor's HTTP status, for steps whose output carries one. */
function httpStatus(data: unknown): number | null {
  const status = (data as { output?: { status?: unknown } } | undefined)?.output?.status;
  return typeof status === 'number' ? status : null;
}

function latency(ms: number) {
  if (ms < 1) return '<1ms';
  return ms < 1000 ? `${ms}ms` : `${(ms / 1000).toFixed(1)}s`;
}

interface Props {
  nodeType: string;
  data: NodeData;
  selected?: boolean;
  showTargetHandle?: boolean;
  extraSourceHandles?: Array<{ id: string; label: string }>;
  children?: React.ReactNode;
}

function BaseNodeComponent({
  nodeType,
  data,
  selected,
  showTargetHandle = true,
  extraSourceHandles,
  children,
}: Props) {
  const status = data.execStatus;
  const code = httpStatus(data.exec?.data);

  return (
    <div
      className={cn(
        'w-[232px] rounded-xl border bg-surface shadow-highlight transition-[border-color,box-shadow,opacity] duration-200 ease-swift',
        status ? statusBorder[status] : 'border-line hover:border-line-strong',
        selected && 'border-solid border-fg/80 shadow-[0_0_0_3px_rgba(250,250,250,0.1)]'
      )}
    >
      {showTargetHandle && <Handle type="target" position={Position.Top} />}

      <div className="flex items-center gap-2.5 p-3">
        <NodeGlyph type={nodeType} hints={[data.label, data.config.url]} className="h-8 w-8" />
        <div className="min-w-0 flex-1">
          <div className="truncate text-sm font-medium leading-tight">{data.label}</div>
          <div className="mt-0.5 truncate font-mono text-2xs text-faint">
            {children || (NODE_META[nodeType]?.kind ?? nodeType)}
          </div>
        </div>
      </div>

      {status && (
        <div className="flex items-center gap-2 border-t border-line px-3 py-2">
          <StatusBadge status={status} />
          {code !== null && (
            <span
              className={cn(
                'data truncate text-2xs',
                code >= 400 ? 'text-failed-soft' : 'text-live-soft'
              )}
            >
              {code} {HTTP_TEXT[code]}
            </span>
          )}
          {data.exec?.durationMs !== undefined && (
            <span className="data ml-auto text-2xs text-muted">{latency(data.exec.durationMs)}</span>
          )}
        </div>
      )}

      {!extraSourceHandles && <Handle type="source" position={Position.Bottom} />}

      {extraSourceHandles?.map((h) => (
        <Handle
          key={h.id}
          type="source"
          position={Position.Bottom}
          id={h.id}
          style={{ left: h.id === 'true' ? '30%' : '70%' }}
          className={h.id === 'true' ? 'handle-true' : 'handle-false'}
        >
          <span
            className={cn(
              'pointer-events-none absolute top-1/2 -translate-y-1/2 whitespace-nowrap pt-5 font-mono text-2xs',
              h.id === 'true' ? 'right-3 text-live-soft' : 'left-3 text-failed-soft'
            )}
          >
            {h.label}
          </span>
        </Handle>
      ))}
    </div>
  );
}

export const BaseNode = memo(BaseNodeComponent);
